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
async fn forgotten_lap_2_uses_the_last_20_minutes_of_the_30_minute_lap() {
    let (app, pool, _, token) = app().await;
    let t = Some(token.as_str());
    let run = upload(&app, &pool, &token, "garmin_lt_forgot_lap2.fit").await;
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
        json!({"method":"manual-lap-30-last-20","startSeconds":1500.0,"endSeconds":2700.0})
    );
    assert_eq!(preview["lthrBpm"], 165.0);
    assert_eq!(preview["ltPaceSecondsPerKm"], 312.5);
}

#[tokio::test]
async fn forgotten_lap_2_is_found_even_with_auto_laps_inside_the_effort() {
    let (app, pool, _, token) = app().await;
    let run = upload(&app, &pool, &token, "garmin_lt_forgot_lap2_auto.fit").await;
    let (status, body) = send(
        &app,
        "POST",
        "/api/v2/lt/preview",
        Some(token.as_str()),
        Some(json!({"activityId": run})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let preview = &body["preview"];
    assert_eq!(preview["status"], "ok", "{body}");
    assert_eq!(
        preview["window"],
        json!({"method":"manual-lap-30-last-20","startSeconds":1500.0,"endSeconds":2700.0})
    );
    assert_eq!(preview["lthrBpm"], 165.0);
    assert_eq!(preview["ltPaceSecondsPerKm"], 312.5);
}

#[tokio::test]
async fn no_manual_lap_needs_the_start_minute_and_saves_a_note() {
    let (app, pool, owner, token) = app().await;
    let t = Some(token.as_str());
    // Auto Laps only: they are never test boundaries.
    let run = upload(&app, &pool, &token, "garmin_lt_no_manual.fit").await;
    let (_, body) = send(
        &app,
        "POST",
        "/api/v2/lt/preview",
        t,
        Some(json!({"activityId": run})),
    )
    .await;
    assert_eq!(body["preview"]["status"], "unusable", "{body}");
    assert_eq!(body["preview"]["checks"], json!(["no-window"]));
    let (status, _) = send(
        &app,
        "POST",
        "/api/v2/lt/tests",
        t,
        Some(json!({"activityId": run})),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let (status, _) = send(
        &app,
        "POST",
        "/api/v2/lt/preview",
        t,
        Some(json!({"activityId": run, "windowStartMinute": -1})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let request = json!({"activityId": run, "windowStartMinute": 25});
    let (_, body) = send(&app, "POST", "/api/v2/lt/preview", t, Some(request.clone())).await;
    assert_eq!(
        body["preview"]["window"],
        json!({"method":"user-start","startSeconds":1500.0,"endSeconds":2700.0}),
        "{body}"
    );
    assert_eq!(body["preview"]["status"], "ok");
    assert_eq!(body["preview"]["lthrBpm"], 165.0);
    let (status, saved) = send(&app, "POST", "/api/v2/lt/tests", t, Some(request)).await;
    assert_eq!(status, StatusCode::CREATED, "{saved}");
    assert_eq!(saved["test"]["window"]["method"], "user-start");
    assert!(
        saved["test"]["note"].as_str().unwrap().contains("นาทีที่ 25"),
        "{saved}"
    );
    assert_eq!(count(&pool, owner).await, 1);
}

#[tokio::test]
async fn pause_in_window_needs_confirmation_and_is_excluded() {
    let (app, pool, owner, token) = app().await;
    let t = Some(token.as_str());
    let run = upload(&app, &pool, &token, "garmin_lt_pause.fit").await;
    let (_, body) = send(
        &app,
        "POST",
        "/api/v2/lt/preview",
        t,
        Some(json!({"activityId": run})),
    )
    .await;
    let preview = &body["preview"];
    assert_eq!(preview["status"], "needs-confirmation", "{body}");
    assert_eq!(
        preview["checks"],
        json!([{"pause-in-window":{"offsetSeconds":500.0,"lengthSeconds":100.0}}])
    );
    assert_eq!(preview["movingSeconds"], 1100.0);

    let (status, body) = send(
        &app,
        "POST",
        "/api/v2/lt/tests",
        t,
        Some(json!({"activityId": run})),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(count(&pool, owner).await, 0);

    let (status, saved) = send(
        &app,
        "POST",
        "/api/v2/lt/tests",
        t,
        Some(json!({"activityId": run, "confirm": true})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{saved}");
    assert_eq!(saved["test"]["confirmed"], true);
    assert!(
        saved["test"]["note"].as_str().unwrap().contains("ยืนยัน"),
        "{saved}"
    );
    assert_eq!(saved["current"]["note"], saved["test"]["note"]);
}

#[tokio::test]
async fn run_without_heart_rate_needs_confirmation_and_then_gives_pace_only() {
    let (app, pool, _, token) = app().await;
    let t = Some(token.as_str());
    let run = upload(&app, &pool, &token, "garmin_lt_no_hr.fit").await;
    let (_, body) = send(
        &app,
        "POST",
        "/api/v2/lt/preview",
        t,
        Some(json!({"activityId": run})),
    )
    .await;
    let preview = &body["preview"];
    assert_eq!(preview["status"], "needs-confirmation", "{body}");
    assert_eq!(preview["checks"], json!(["no-heart-rate"]));
    assert_eq!(preview["lthrBpm"], Value::Null);
    assert_eq!(preview["ltPaceSecondsPerKm"], 312.5);
    let (status, _) = send(
        &app,
        "POST",
        "/api/v2/lt/tests",
        t,
        Some(json!({"activityId": run})),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, saved) = send(
        &app,
        "POST",
        "/api/v2/lt/tests",
        t,
        Some(json!({"activityId": run, "confirm": true})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{saved}");
    assert_eq!(saved["current"]["lthrBpm"], Value::Null);
    assert_eq!(saved["current"]["ltPaceSecondsPerKm"], 312.5);
}

#[tokio::test]
async fn slower_second_half_warns_but_keeps_the_value() {
    let (app, pool, _, token) = app().await;
    let t = Some(token.as_str());
    let run = upload(&app, &pool, &token, "garmin_lt_drift.fit").await;
    let (_, body) = send(
        &app,
        "POST",
        "/api/v2/lt/preview",
        t,
        Some(json!({"activityId": run})),
    )
    .await;
    let preview = &body["preview"];
    assert_eq!(preview["status"], "ok-with-warnings", "{body}");
    assert_eq!(preview["checks"], json!(["pace-slows-down"]));
    assert_eq!(preview["lthrBpm"], 165.0);
    assert_eq!(preview["ltPaceSecondsPerKm"], 312.5);
    let (status, _) = send(
        &app,
        "POST",
        "/api/v2/lt/tests",
        t,
        Some(json!({"activityId": run})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
}
