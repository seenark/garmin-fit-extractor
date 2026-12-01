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

async fn current(app: &axum::Router, token: &str) -> Value {
    send(app, "GET", "/api/v2/lt/current", Some(token), None)
        .await
        .1
}

async fn choose(app: &axum::Router, token: &str, body: Value) -> (StatusCode, Value) {
    send(app, "PUT", "/api/v2/lt/current", Some(token), Some(body)).await
}

/// A second test (LTHR 155, 5:30/km) on another run, `days_before` the first run.
async fn second_test(pool: &PgPool, owner: Uuid, run: &str, days_before: i32) {
    sqlx::query("UPDATE runs_activities SET start_order=start_order-($3||' days')::interval WHERE id=$1 AND owner_id=$2")
        .bind(run).bind(owner.to_string()).bind(days_before.to_string()).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO lt_field_tests(id,owner_id,activity_id,window_method,window_start_seconds,window_end_seconds,lthr_bpm,lt_pace_seconds_per_km,moving_seconds,status,checks,confirmed) VALUES($1,$2,$3,'manual-lap-20',0,1200,155,330,1200,'ok','[]'::jsonb,false) ON CONFLICT(owner_id,activity_id) DO NOTHING")
        .bind(Uuid::new_v4().to_string()).bind(owner.to_string()).bind(run).execute(pool).await.unwrap();
}

#[tokio::test]
async fn average_manual_latest_delete_and_fallback() {
    let (_, _, _, other) = app().await;
    let (app, pool, owner, token) = app().await;
    let t = Some(token.as_str());
    let newer = upload(&app, &pool, &token, "garmin_lt_test.fit").await;
    let older = upload(&app, &pool, &token, "garmin_run.fit").await;
    let (status, _) = send(
        &app,
        "POST",
        "/api/v2/lt/tests",
        t,
        Some(json!({"activityId": newer})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(
        current(&app, &token).await["average"],
        Value::Null,
        "one test cannot be averaged"
    );
    second_test(&pool, owner, &older, 5).await;

    // Two tests 5 days apart: the average is offered, not applied.
    let body = current(&app, &token).await;
    assert_eq!(body["current"]["source"], "latest-test");
    assert_eq!(body["current"]["activityIds"], json!([newer]));
    assert_eq!(body["average"]["lthrBpm"], 160.0);
    assert_eq!(body["average"]["ltPaceSecondsPerKm"], 321.25);

    // Choosing the average is recorded; a new test would reset to latest.
    let (status, body) = choose(&app, &token, json!({"source": "average"})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["current"]["source"], "average-of-two");
    assert_eq!(body["current"]["lthrBpm"], 160.0);
    assert_eq!(body["current"]["activityIds"], json!([newer, older]));

    // Manual entry (LTHR only) keeps its label and reason; out-of-range values are rejected.
    let (_, body) = choose(
        &app,
        &token,
        json!({"source": "manual", "lthrBpm": 170, "reason": "ตามที่โค้ชบอก"}),
    )
    .await;
    assert_eq!(body["current"]["source"], "manual");
    assert_eq!(body["current"]["lthrBpm"], 170.0);
    assert_eq!(body["current"]["ltPaceSecondsPerKm"], Value::Null);
    assert_eq!(body["current"]["reason"], "ตามที่โค้ชบอก");
    assert_eq!(
        choose(&app, &token, json!({"source": "manual", "lthrBpm": 20}))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        choose(&app, &token, json!({"source": "manual"})).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        choose(
            &app,
            &token,
            json!({"source": "ai", "lthrBpm": 170, "reason": "x"})
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );

    // Back to the latest test.
    let (_, body) = choose(&app, &token, json!({"source": "latest"})).await;
    assert_eq!(body["current"]["source"], "latest-test");
    assert_eq!(body["current"]["lthrBpm"], 165.0);

    // More than 14 days apart: no average.
    second_test(&pool, owner, &older, 15).await;
    assert_eq!(current(&app, &token).await["average"], Value::Null);
    assert_eq!(
        choose(&app, &token, json!({"source": "average"})).await.0,
        StatusCode::CONFLICT
    );
    second_test(&pool, owner, &older, -15).await;

    // Deleting a test removes it and the average built from it falls back to the latest test.
    choose(&app, &token, json!({"source": "average"})).await;
    let (status, _) = send(
        &app,
        "DELETE",
        &format!("/api/v2/lt/tests/{older}"),
        t,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = send(
        &app,
        "DELETE",
        &format!("/api/v2/lt/tests/{older}"),
        t,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let body = current(&app, &token).await;
    assert_eq!(body["current"]["source"], "latest-test");
    assert_eq!(body["current"]["activityIds"], json!([newer]));

    // Deleting a run the average references does the same.
    second_test(&pool, owner, &older, 0).await;
    choose(&app, &token, json!({"source": "average"})).await;
    assert_eq!(
        current(&app, &token).await["current"]["source"],
        "average-of-two"
    );
    let (status, _) = send(&app, "DELETE", &format!("/api/v2/runs/{older}"), t, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let body = current(&app, &token).await;
    assert_eq!(body["current"]["source"], "latest-test");
    assert_eq!(body["current"]["activityIds"], json!([newer]));

    // Another owner's tests are out of reach.
    let (status, _) = send(
        &app,
        "DELETE",
        &format!("/api/v2/lt/tests/{newer}"),
        Some(&other),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
