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
    let stored = json!({"boundariesBpm":[100,120,140,160,180],"setBy":"user","reason":null});
    assert_eq!((status, saved), (StatusCode::OK, stored.clone()));
    let (_, read) = send(&app, "GET", "/api/v2/settings/hr-zones", Some(&token), None).await;
    assert_eq!(read, stored);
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

#[tokio::test]
async fn lthr_source_percent_edges_and_four_week_totals() {
    let (app, pool, owner, token) = app().await;
    let zoned = upload(&app, &pool, &token, "garmin_run_zones.fit").await;
    let source = |body: Value| {
        send(
            &app,
            "PUT",
            "/api/v2/settings/hr-zone-source",
            Some(&token),
            Some(body),
        )
    };

    // No LTHR: the choice is unavailable and totals have nothing to sum.
    let (status, error) = source(json!({"source":"lthr"})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["error"]["code"], "LTHR_UNAVAILABLE");
    let (status, _) = send(&app, "GET", "/api/v2/lt/zone-time", Some(&token), None).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, _) = source(json!({"source":"custom"})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, _) = source(json!({"source":"nope"})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // A saved test with LTHR 160 and a run dated today.
    sqlx::query("UPDATE runs_activities SET start_order=now() WHERE id=$1")
        .bind(&zoned)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO lt_field_tests(id,owner_id,activity_id,window_method,window_start_seconds,window_end_seconds,lthr_bpm,moving_seconds,status,checks,confirmed) VALUES('t1',$1,$2,'manual-lap-20',0,1200,160,1200,'ok','[]'::jsonb,false)")
        .bind(owner.to_string()).bind(&zoned).execute(&pool).await.unwrap();
    let (_, view) = send(
        &app,
        "GET",
        "/api/v2/settings/hr-zone-source",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(view, json!({"source":"device","lthrBpm":160.0}));
    let (status, view) = source(json!({"source":"lthr"})).await;
    assert_eq!(
        (status, view),
        (StatusCode::OK, json!({"source":"lthr","lthrBpm":160.0}))
    );

    // Z1 <85%, Z2 85–89%, Z3 90–94%, Z4 95–99%, Z5 >=100% of 160 bpm; HR 110/130/145/160/175 for 60 s each.
    let zones = detail_zones(&app, &token, &zoned).await;
    assert_eq!(zones["source"], "lthr");
    assert_eq!(zones["boundariesBpm"], json!([136, 144, 152, 160]));
    assert_eq!(
        seconds(&zones, "seconds"),
        vec![120.0, 0.0, 60.0, 0.0, 120.0]
    );
    assert_eq!(zones["buckets"][4]["label"], "Z5");

    let (status, totals) = send(&app, "GET", "/api/v2/lt/zone-time", Some(&token), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        (totals["lthrBpm"].clone(), totals["runCount"].clone()),
        (json!(160.0), json!(1))
    );
    let sums: Vec<f64> = totals["zones"]
        .as_array()
        .unwrap()
        .iter()
        .map(|z| z["seconds"].as_f64().unwrap())
        .collect();
    assert_eq!(sums, vec![120.0, 0.0, 60.0, 0.0, 120.0]);
    assert_eq!(totals["zones"][0]["upperBpmExclusive"], 136);
    assert!(totals["zones"][4]["upperBpmExclusive"].is_null());

    // Runs older than 28 days drop out of the totals.
    sqlx::query("UPDATE runs_activities SET start_order=now()-interval '29 days' WHERE id=$1")
        .bind(&zoned)
        .execute(&pool)
        .await
        .unwrap();
    let (_, totals) = send(&app, "GET", "/api/v2/lt/zone-time", Some(&token), None).await;
    assert_eq!(totals["runCount"], 0);

    // Choosing the device again restores the watch edges.
    source(json!({"source":"device"})).await;
    assert_eq!(detail_zones(&app, &token, &zoned).await["source"], "device");
}

#[tokio::test]
async fn plan_range_carries_the_device_edges_of_the_newest_run() {
    let (app, pool, _, token) = app().await;
    let range = "/api/v2/plan?from=2026-12-01&to=2026-12-07";
    let (_, before) = send(&app, "GET", range, Some(&token), None).await;
    assert_eq!(
        before["hrZones"],
        json!({"source":"unknown","boundariesBpm":null})
    );
    upload(&app, &pool, &token, "garmin_run_zones.fit").await;
    let (status, after) = send(&app, "GET", range, Some(&token), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        after["hrZones"],
        json!({"source":"device","boundariesBpm":[120, 136, 151, 166, 181, 202]})
    );
}

#[tokio::test]
async fn custom_zones_remember_who_set_them_until_cleared_or_replaced() {
    let (app, pool, owner, token) = app().await;
    let url = "/api/v2/settings/hr-zones";
    let none = json!({"boundariesBpm":null,"setBy":null,"reason":null});
    let (_, read) = send(&app, "GET", url, Some(&token), None).await;
    assert_eq!(read, none);

    // A row written before provenance existed reads as set by the runner.
    sqlx::query(
        "INSERT INTO user_hr_zones(owner_id,boundaries_bpm) VALUES($1,'{110,130,150,170}')",
    )
    .bind(owner.to_string())
    .execute(&pool)
    .await
    .unwrap();
    let (_, read) = send(&app, "GET", url, Some(&token), None).await;
    assert_eq!(
        read,
        json!({"boundariesBpm":[110,130,150,170],"setBy":"user","reason":null})
    );

    // The database refuses an assistant without a reason, or a reason over 500 characters.
    for (set_by, reason) in [("ai", None), ("ai", Some("x".repeat(501))), ("bot", None)] {
        let refused = sqlx::query("UPDATE user_hr_zones SET set_by=$2,reason=$3 WHERE owner_id=$1")
            .bind(owner.to_string())
            .bind(set_by)
            .bind(reason)
            .execute(&pool)
            .await;
        assert!(refused.is_err(), "{set_by}");
    }
    sqlx::query("UPDATE user_hr_zones SET set_by='ai',reason='Runner asked for five zones' WHERE owner_id=$1")
        .bind(owner.to_string())
        .execute(&pool)
        .await
        .unwrap();
    let by_ai = json!({"boundariesBpm":[110,130,150,170],"setBy":"ai","reason":"Runner asked for five zones"});
    let (_, read) = send(&app, "GET", url, Some(&token), None).await;
    assert_eq!(read, by_ai);

    // Switching the source never touches who set the zones.
    let source = |name: &'static str| {
        send(
            &app,
            "PUT",
            "/api/v2/settings/hr-zone-source",
            Some(&token),
            Some(json!({"source":name})),
        )
    };
    assert_eq!(source("device").await.0, StatusCode::OK);
    assert_eq!(source("custom").await.0, StatusCode::OK);
    let (_, read) = send(&app, "GET", url, Some(&token), None).await;
    assert_eq!(read, by_ai);

    // A web save is the runner's own: setBy user, no reason.
    let edges = json!({"boundariesBpm":[100,120,140,160,180]});
    let (status, saved) = send(&app, "PUT", url, Some(&token), Some(edges)).await;
    let by_user = json!({"boundariesBpm":[100,120,140,160,180],"setBy":"user","reason":null});
    assert_eq!((status, saved), (StatusCode::OK, by_user.clone()));
    let (_, read) = send(&app, "GET", url, Some(&token), None).await;
    assert_eq!(read, by_user);

    // Clearing drops the provenance with the edges.
    let (status, cleared) = send(
        &app,
        "PUT",
        url,
        Some(&token),
        Some(json!({"boundariesBpm":null})),
    )
    .await;
    assert_eq!((status, cleared), (StatusCode::OK, none.clone()));
    let (_, read) = send(&app, "GET", url, Some(&token), None).await;
    assert_eq!(read, none);
}
