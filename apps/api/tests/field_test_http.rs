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
    .bind(format!("lt-http:{owner}"))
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

const BOUNDARY: &str = "----lt-test";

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

async fn count(pool: &PgPool, owner: Uuid) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM lt_field_tests WHERE owner_id=$1")
        .bind(owner.to_string())
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn preview_save_current_and_delete() {
    let (_, _, _, other_token) = app().await;
    let (app, pool, owner, token) = app().await;
    let t = Some(token.as_str());
    let run = upload(&app, &pool, &token, "garmin_lt_test.fit").await;

    // Preview writes nothing; Auto Laps at 300/600 s are not counted as manual laps.
    let (status, body) = send(
        &app,
        "POST",
        "/api/v2/lt/preview",
        t,
        Some(json!({"activityId": run})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let preview = &body["preview"];
    assert_eq!(preview["status"], "ok", "{body}");
    assert_eq!(
        preview["window"],
        json!({"method":"manual-lap-20","startSeconds":1500.0,"endSeconds":2700.0})
    );
    assert_eq!(preview["lthrBpm"], 165.0);
    assert_eq!(preview["ltPaceSecondsPerKm"], 312.5);
    assert_eq!(preview["movingSeconds"], 1200.0);
    assert_eq!(count(&pool, owner).await, 0);
    let (_, current) = send(&app, "GET", "/api/v2/lt/current", t, None).await;
    assert_eq!(current["current"], Value::Null);

    // Save: the latest test is the current value.
    let (status, saved) = send(
        &app,
        "POST",
        "/api/v2/lt/tests",
        t,
        Some(json!({"activityId": run})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{saved}");
    assert_eq!(saved["test"]["lthrBpm"], 165.0);
    let (_, current) = send(&app, "GET", "/api/v2/lt/current", t, None).await;
    assert_eq!(current["current"]["source"], "latest-test");
    assert_eq!(current["current"]["activityIds"], json!([run]));
    assert_eq!(current["current"]["ltPaceSecondsPerKm"], 312.5);
    let (_, list) = send(&app, "GET", "/api/v2/lt/tests", t, None).await;
    assert_eq!(list["items"].as_array().unwrap().len(), 1);

    // Another owner cannot preview this run.
    let (status, _) = send(
        &app,
        "POST",
        "/api/v2/lt/preview",
        Some(&other_token),
        Some(json!({"activityId": run})),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Deleting the Run Activity deletes its test record.
    let (status, _) = send(&app, "DELETE", &format!("/api/v2/runs/{run}"), t, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(count(&pool, owner).await, 0);
    let (_, current) = send(&app, "GET", "/api/v2/lt/current", t, None).await;
    assert_eq!(current["current"], Value::Null);
}

#[tokio::test]
async fn run_without_a_20_minute_manual_window_is_not_saved() {
    let (app, pool, owner, token) = app().await;
    let t = Some(token.as_str());
    // Manual laps exist but the span between the 2nd and 3rd lasts 60 s.
    let run = upload(&app, &pool, &token, "garmin_lap_triggers.fit").await;
    let (status, body) = send(
        &app,
        "POST",
        "/api/v2/lt/preview",
        t,
        Some(json!({"activityId": run})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["preview"]["status"], "unusable");
    assert_eq!(body["preview"]["checks"], json!(["no-window"]));
    assert_eq!(body["preview"]["window"], Value::Null);
    let (status, body) = send(
        &app,
        "POST",
        "/api/v2/lt/tests",
        t,
        Some(json!({"activityId": run})),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(count(&pool, owner).await, 0);
}
