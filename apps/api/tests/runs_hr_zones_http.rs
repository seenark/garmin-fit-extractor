use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use garmin_fit_extractor_api::{
    app::{AppState, router},
    auth::{AuthState, hash_token},
    db,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{io::Write, path::PathBuf, sync::Arc};
use tower::ServiceExt;
use uuid::Uuid;

async fn app() -> (axum::Router, PgPool, Uuid, String) {
    let url = std::env::var("TEST_DATABASE_URL").expect("dedicated disposable TEST_DATABASE_URL");
    let expected =
        std::env::var("PGDATA").expect("disposable PGDATA for database identity verification");
    let verification = PgPool::connect(&url).await.unwrap();
    let directory: String = sqlx::query_scalar("SHOW data_directory")
        .fetch_one(&verification)
        .await
        .unwrap();
    assert_eq!(
        directory, expected,
        "verify disposable database before migrations"
    );
    let version: String = sqlx::query_scalar("SHOW server_version_num")
        .fetch_one(&verification)
        .await
        .unwrap();
    assert!((180000..190000).contains(&version.parse::<i32>().unwrap()));
    verification.close().await;
    let pool = db::connect(&url).await.unwrap();
    let owner = Uuid::new_v4();
    let token = Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,$2,$3,$4,$4,'Approved')",
    )
    .bind(owner.to_string())
    .bind(format!("runs-http:{owner}"))
    .bind(format!("{owner}@example.test"))
    .bind(db::created_at_now())
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&token)).bind(owner.to_string()).bind(db::created_at_now()).execute(&pool).await.unwrap();
    let app = router(
        AppState {
            db: pool.clone(),
            auth: Arc::new(AuthState::new(None)),
            app_origin: None,
        },
        PathBuf::from("nonexistent-test-static"),
    );
    (app, pool, owner, token)
}

async fn send(
    app: &axum::Router,
    method: &str,
    path: &str,
    token: Option<&str>,
    payload: Option<Value>,
) -> (StatusCode, Value) {
    let mut request = Request::builder().method(method).uri(path);
    if let Some(token) = token {
        request = request.header(header::COOKIE, format!("garmin_fit_session={token}"));
    }
    if payload.is_some() {
        request = request.header(header::CONTENT_TYPE, "application/json");
    }
    let response = app
        .clone()
        .oneshot(
            request
                .body(Body::from(
                    payload.map(|p| p.to_string()).unwrap_or_default(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 10 * 1024 * 1024)
        .await
        .unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

const BOUNDARY: &str = "----hr-zones-test";

async fn upload(app: &axum::Router, pool: &PgPool, token: &str, fixture: &str) -> String {
    let fit = std::fs::read(format!("tests/fixtures/runs/{fixture}")).unwrap();
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    writer
        .start_file("activity.fit", zip::write::SimpleFileOptions::default())
        .unwrap();
    writer.write_all(&fit).unwrap();
    let archive = writer.finish().unwrap().into_inner();
    let mut body = format!(
        "--{BOUNDARY}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"a.zip\"\r\n\r\n"
    )
    .into_bytes();
    body.extend_from_slice(&archive);
    body.extend_from_slice(format!("\r\n--{BOUNDARY}--\r\n").as_bytes());
    let response = app
        .clone()
        .oneshot(
            Request::post("/api/v2/runs/imports")
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={BOUNDARY}"),
                )
                .header(header::COOKIE, format!("garmin_fit_session={token}"))
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::CREATED);
    let report: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 1 << 20).await.unwrap()).unwrap();
    assert_eq!(report["items"][0]["status"], "imported", "{report}");
    for _ in 0..64 {
        if !garmin_fit_extractor_api::runs::jobs::run_once(pool)
            .await
            .unwrap()
        {
            break;
        }
    }
    report["items"][0]["activityId"]
        .as_str()
        .unwrap()
        .to_owned()
}

async fn detail_zones(app: &axum::Router, token: &str, id: &str) -> Value {
    let response = app
        .clone()
        .oneshot(
            Request::get(format!("/api/v2/runs/{id}"))
                .header(header::COOKIE, format!("garmin_fit_session={token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let detail: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 10 << 20).await.unwrap()).unwrap();
    assert_eq!(detail["processing"]["status"], "ready");
    detail["hrZones"].clone()
}

fn seconds(zones: &Value, key: &str) -> Vec<f64> {
    zones["buckets"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b[key].as_f64().unwrap())
        .collect()
}

#[tokio::test]
async fn device_zones_user_override_and_unknown() {
    let (app, pool, _, token) = app().await;
    let plain = upload(&app, &pool, &token, "garmin_run.fit").await;
    let zoned = upload(&app, &pool, &token, "garmin_run_zones.fit").await;

    // Device zones: computed seconds honor the 120-180 s timer pause and equal the device totals.
    let zones = detail_zones(&app, &token, &zoned).await;
    assert_eq!(zones["source"], "device");
    assert_eq!(
        zones["boundariesBpm"],
        json!([120, 136, 151, 166, 181, 202])
    );
    assert_eq!(
        seconds(&zones, "seconds"),
        vec![60.0, 60.0, 60.0, 60.0, 60.0, 0.0, 0.0]
    );
    assert_eq!(seconds(&zones, "deviceSeconds"), seconds(&zones, "seconds"));

    // No time_in_zone message: unknown, never invented (hr_zone messages and LT estimates are not used).
    let unknown = detail_zones(&app, &token, &plain).await;
    assert_eq!(
        unknown,
        json!({"source":"unknown","boundariesBpm":null,"buckets":null})
    );

    // Validation, then the user override wins on both runs.
    for bad in [
        json!({"boundariesBpm":[100]}),
        json!({"boundariesBpm":[150,140]}),
        json!({"boundariesBpm":[10,100]}),
        json!({"nope":1}),
    ] {
        let (status, _) = send(
            &app,
            "PUT",
            "/api/v2/settings/hr-zones",
            Some(&token),
            Some(bad),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
    let edges = json!({"boundariesBpm":[100,120,140,160,180]});
    let (status, saved) = send(
        &app,
        "PUT",
        "/api/v2/settings/hr-zones",
        Some(&token),
        Some(edges.clone()),
    )
    .await;
    assert_eq!((status, saved), (StatusCode::OK, edges.clone()));
    let (_, read) = send(&app, "GET", "/api/v2/settings/hr-zones", Some(&token), None).await;
    assert_eq!(read, edges);
    let zones = detail_zones(&app, &token, &zoned).await;
    assert_eq!(zones["source"], "user");
    assert_eq!(
        seconds(&zones, "seconds"),
        vec![0.0, 60.0, 60.0, 60.0, 120.0, 0.0]
    );
    assert!(zones["buckets"][0]["deviceSeconds"].is_null());
    // The plain fixture has no contiguous 1 Hz records, so every bucket stays 0 s.
    let zones = detail_zones(&app, &token, &plain).await;
    assert_eq!(zones["source"], "user");
    assert_eq!(seconds(&zones, "seconds"), vec![0.0; 6]);

    // Clearing restores the device/unknown state; settings are owner-scoped.
    let (_, other) = send(&app, "GET", "/api/v2/settings/hr-zones", None, None).await;
    assert_ne!(other, edges);
    send(
        &app,
        "PUT",
        "/api/v2/settings/hr-zones",
        Some(&token),
        Some(json!({"boundariesBpm":null})),
    )
    .await;
    assert_eq!(detail_zones(&app, &token, &zoned).await["source"], "device");
    assert_eq!(
        detail_zones(&app, &token, &plain).await["source"],
        "unknown"
    );
}
