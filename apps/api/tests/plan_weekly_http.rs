use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use garmin_fit_extractor_api::{
    app::{AppState, router},
    auth::{AuthState, hash_token},
    db,
    runs::{jobs, store},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{path::PathBuf, sync::Arc};
use tower::ServiceExt;
use uuid::Uuid;

struct Runner {
    id: Uuid,
    token: String,
}

async fn app() -> (axum::Router, PgPool) {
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
    verification.close().await;
    let pool = db::connect(&url).await.unwrap();
    let app = router(
        AppState {
            db: pool.clone(),
            auth: Arc::new(AuthState::new(None)),
            app_origin: None,
        },
        PathBuf::from("nonexistent-test-static"),
    );
    (app, pool)
}

async fn runner(pool: &PgPool) -> Runner {
    let id = Uuid::new_v4();
    let token = Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,$2,$3,$4,$4,'Approved')",
    )
    .bind(id.to_string())
    .bind(format!("plan-weekly:{id}"))
    .bind(format!("{id}@example.test"))
    .bind(db::created_at_now())
    .execute(pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&token)).bind(id.to_string()).bind(db::created_at_now()).execute(pool).await.unwrap();
    Runner { id, token }
}

async fn send(
    app: &axum::Router,
    method: &str,
    path: &str,
    who: &Runner,
    payload: Option<Value>,
) -> (StatusCode, Value) {
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::COOKIE, format!("garmin_fit_session={}", who.token));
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

/// Imports the synthetic Garmin run through the real import + worker path; returns (activity id, local date).
async fn import(pool: &PgPool, who: &Runner) -> (String, String) {
    // The import staging slot is global, so tests in this file import one at a time.
    static IMPORTING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _slot = IMPORTING.lock().await;
    let bytes = include_bytes!("fixtures/runs/garmin_run.fit");
    let mut admission = None;
    for _ in 0..60 {
        match jobs::import_admission(pool).await {
            Ok(held) => {
                admission = Some(held);
                break;
            }
            // A decoder from an earlier test binary may still hold the global import slot.
            Err(error) if error.code() == "IMPORT_BUSY" => {
                tokio::time::sleep(std::time::Duration::from_secs(1)).await
            }
            Err(error) => panic!("{error:?}"),
        }
    }
    let admission = admission.expect("import slot stayed busy");
    let mut document = jobs::decode_import(
        pool,
        bytes,
        std::future::pending(),
        Some(admission.decoder_hold().unwrap()),
    )
    .await
    .unwrap();
    document.protect_cpu(&admission);
    let accepted = store::accept_spool(pool, who.id, bytes, document, admission.holder())
        .await
        .unwrap();
    drop(admission);
    let id = accepted.activity_id.to_string();
    for _ in 0..64 {
        let published: bool = sqlx::query_scalar(
            "SELECT current_manifest_id IS NOT NULL FROM runs_activities WHERE id=$1",
        )
        .bind(&id)
        .fetch_one(pool)
        .await
        .unwrap();
        if published {
            break;
        }
        assert!(jobs::run_once(pool).await.unwrap());
    }
    let date: String =
        sqlx::query_scalar("SELECT local_date::text FROM runs_activities WHERE id=$1")
            .bind(&id)
            .fetch_one(pool)
            .await
            .unwrap();
    (id, date)
}

async fn workout(app: &axum::Router, who: &Runner, body: Value) {
    let (status, body) = send(app, "POST", "/api/v2/plan/workouts", who, Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
}

async fn weeks(app: &axum::Router, who: &Runner, from: &str, to: &str) -> Vec<Value> {
    let (status, body) = send(
        app,
        "GET",
        &format!("/api/v2/plan?from={from}&to={to}"),
        who,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["weeks"].as_array().unwrap().clone()
}

#[tokio::test]
async fn weekly_sums_equal_week_rows_and_unplanned_weeks_show_actual_only() {
    let (app, pool) = app().await;
    let (me, other) = (runner(&pool).await, runner(&pool).await);
    let (activity, date) = import(&pool, &me).await;
    let (other_activity, _) = import(&pool, &other).await;
    let (distance, duration): (f64, f64) = sqlx::query_as("SELECT (summary->>'distanceMeters')::float8, (summary->>'timerTimeSeconds')::float8 FROM runs_activities WHERE id=$1")
        .bind(&activity).fetch_one(&pool).await.unwrap();
    let monday: String = sqlx::query_scalar("SELECT date_trunc('week', $1::date)::date::text")
        .bind(&date)
        .fetch_one(&pool)
        .await
        .unwrap();
    let day = |offset: i32| -> String {
        (chrono::NaiveDate::parse_from_str(&monday, "%Y-%m-%d").unwrap()
            + chrono::Duration::days(offset.into()))
        .to_string()
    };

    // Only-distance, only-duration, both; Strength and out-of-week rows must not leak in.
    workout(
        &app,
        &me,
        json!({"date": day(0), "kind": "Run", "title": "d", "targetDistanceMeters": 5000}),
    )
    .await;
    workout(
        &app,
        &me,
        json!({"date": day(2), "kind": "Run", "title": "t", "targetDurationSeconds": 1800}),
    )
    .await;
    workout(&app, &me, json!({"date": day(6), "kind": "Run", "title": "b", "targetDistanceMeters": 10000, "targetDurationSeconds": 3600})).await;
    workout(
        &app,
        &me,
        json!({"date": day(1), "kind": "Strength", "title": "s", "targetDurationSeconds": 999}),
    )
    .await;
    workout(
        &app,
        &me,
        json!({"date": day(7), "kind": "Run", "title": "next", "targetDistanceMeters": 2000}),
    )
    .await;

    let rows = weeks(&app, &me, &day(-7), &day(13)).await;
    assert_eq!(
        rows.iter()
            .map(|w| w["weekStart"].as_str().unwrap().to_owned())
            .collect::<Vec<_>>(),
        [day(-7), day(0), day(7)]
    );
    let [before, this, next] = &rows[..] else {
        panic!("{rows:?}")
    };
    assert_eq!(
        (
            before["plannedRuns"].as_i64(),
            before["actualRuns"].as_i64(),
            before["actualDistanceMeters"].as_f64()
        ),
        (Some(0), Some(0), Some(0.0))
    );
    assert_eq!(this["plannedRuns"], 3);
    assert_eq!(this["plannedDistanceMeters"], 15000.0);
    assert_eq!(this["plannedDurationSeconds"], 5400.0);
    assert_eq!(this["actualRuns"], 1);
    assert_eq!(this["actualDistanceMeters"], distance);
    assert_eq!(this["actualTimerTimeSeconds"], duration);
    assert_eq!(
        (
            next["plannedDistanceMeters"].as_f64(),
            next["plannedDurationSeconds"].as_f64(),
            next["actualRuns"].as_i64()
        ),
        (Some(2000.0), Some(0.0), Some(0))
    );

    // A week without any plan reports actual only; plans and activities are owner-scoped.
    let rows = weeks(&app, &other, &day(0), &day(6)).await;
    assert_eq!(rows.len(), 1);
    assert_eq!(
        (
            rows[0]["plannedRuns"].as_i64(),
            rows[0]["plannedDistanceMeters"].as_f64()
        ),
        (Some(0), Some(0.0))
    );
    assert_eq!(
        (
            rows[0]["actualRuns"].as_i64(),
            rows[0]["actualDistanceMeters"].as_f64()
        ),
        (Some(1), Some(distance))
    );

    // The calendar lists the owner's Run Activities by local date, unmatched ones included.
    let (status, body) = send(
        &app,
        "GET",
        &format!("/api/v2/plan?from={date}&to={date}"),
        &other,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let runs = body["runs"].as_array().unwrap();
    assert_eq!(runs.len(), 1, "{body}");
    assert_eq!(
        (
            runs[0]["id"].as_str(),
            runs[0]["localDate"].as_str(),
            runs[0]["distanceMeters"].as_f64(),
            runs[0]["timerTimeSeconds"].as_f64()
        ),
        (
            Some(other_activity.as_str()),
            Some(date.as_str()),
            Some(distance),
            Some(duration)
        )
    );
    assert!(runs[0]["matchedWorkoutId"].is_null());
    let (status, body) = send(
        &app,
        "GET",
        &format!("/api/v2/plan?from={}&to={}", day(7), day(13)),
        &other,
        None,
    )
    .await;
    assert_eq!(
        (status, body["runs"].as_array().unwrap().len()),
        (StatusCode::OK, 0)
    );

    // No Timer Time means null / 0, never Elapsed Time.
    sqlx::query("UPDATE runs_activities SET summary = summary - 'timerTimeSeconds' WHERE id=$1")
        .bind(&other_activity)
        .execute(&pool)
        .await
        .unwrap();
    let (_, body) = send(
        &app,
        "GET",
        &format!("/api/v2/plan?from={date}&to={date}"),
        &other,
        None,
    )
    .await;
    assert!(body["runs"][0]["timerTimeSeconds"].is_null(), "{body}");
    assert_eq!(body["weeks"][0]["actualTimerTimeSeconds"], 0.0);

    // Deleting the activity drops it from the sums.
    let (status, _) = send(
        &app,
        "DELETE",
        &format!("/api/v2/runs/{activity}"),
        &me,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(weeks(&app, &me, &day(0), &day(6)).await[0]["actualRuns"], 0);
}
