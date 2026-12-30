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
    .bind(format!("runs-share:{id}"))
    .bind(format!("{id}@example.test"))
    .bind(db::created_at_now())
    .execute(pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&token)).bind(id.to_string()).bind(db::created_at_now()).execute(pool).await.unwrap();
    Runner { id, token }
}

async fn raw(
    app: &axum::Router,
    method: &str,
    path: &str,
    who: &Runner,
    payload: Option<Value>,
) -> (StatusCode, Vec<u8>) {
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
    let bytes = to_bytes(response.into_body(), 64 * 1024 * 1024)
        .await
        .unwrap();
    (status, bytes.to_vec())
}

async fn send(
    app: &axum::Router,
    method: &str,
    path: &str,
    who: &Runner,
    payload: Option<Value>,
) -> (StatusCode, Value) {
    let (status, bytes) = raw(app, method, path, who, payload).await;
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

/// Imports the synthetic Garmin run (no GPS) through the real import + worker path; returns
/// (activity id, local date).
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

async fn detail(app: &axum::Router, who: &Runner, id: &str) -> Value {
    let (status, body) = send(app, "GET", &format!("/api/v2/runs/{id}"), who, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

#[tokio::test]
async fn detail_reports_local_date_and_follows_the_matched_workout() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (id, date) = import(&pool, &me).await;

    let unmatched = detail(&app, &me, &id).await;
    assert_eq!(unmatched["localDate"], date);
    assert!(unmatched["matchedWorkout"].is_null());
    // The synthetic Garmin run has no GPS, so there is no route to outline.
    assert!(unmatched["routeShape"].is_null());

    // A Run workout on the same local date matches automatically.
    let (status, workout) = send(
        &app,
        "POST",
        "/api/v2/plan/workouts",
        &me,
        Some(json!({"date": date, "kind": "Run", "title": "Tempo"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{workout}");
    assert_eq!(workout["matchSource"], "Auto");
    assert_eq!(
        detail(&app, &me, &id).await["matchedWorkout"],
        json!({"title": "Tempo", "kind": "Run"})
    );

    // Unmatching clears it, a manual pick brings it back.
    let path = format!(
        "/api/v2/plan/workouts/{}/match",
        workout["id"].as_str().unwrap()
    );
    let (status, _) = send(&app, "PUT", &path, &me, Some(json!({"activityId": null}))).await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        detail(&app, &me, &id).await["matchedWorkout"].is_null(),
        "unmatched workout must not show"
    );
    let (status, _) = send(&app, "PUT", &path, &me, Some(json!({"activityId": id}))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        detail(&app, &me, &id).await["matchedWorkout"],
        json!({"title": "Tempo", "kind": "Run"})
    );

    // Another runner's workout never shows on this run.
    let other = runner(&pool).await;
    let (other_status, _) = send(
        &app,
        "POST",
        "/api/v2/plan/workouts",
        &other,
        Some(json!({"date": date, "kind": "Run", "title": "Theirs"})),
    )
    .await;
    assert_eq!(other_status, StatusCode::CREATED);
    assert_eq!(
        detail(&app, &me, &id).await["matchedWorkout"]["title"],
        "Tempo"
    );
}

#[tokio::test]
async fn coach_and_full_exports_never_carry_share_fields() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (id, date) = import(&pool, &me).await;
    // Exports wait for the historical threshold snapshot, a later job than publication.
    while jobs::run_once(&pool).await.unwrap() {}
    let (status, _) = send(
        &app,
        "POST",
        "/api/v2/plan/workouts",
        &me,
        Some(json!({"date": date, "kind": "Run", "title": "Tempo"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(
        detail(&app, &me, &id).await["matchedWorkout"]["title"],
        "Tempo"
    );
    for mode in ["coach", "full"] {
        let (status, created) = send(
            &app,
            "POST",
            "/api/v2/runs/exports",
            &me,
            Some(json!({
                "activityIds": [id],
                "mode": mode,
                "includeLocation": true,
                "includeDeviceIdentifiers": false
            })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        let (status, bytes) = raw(
            &app,
            "GET",
            created["downloadUrl"].as_str().unwrap(),
            &me,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let text = String::from_utf8(bytes).unwrap();
        // The export does carry the planned workout (Coach), just never the share fields.
        if mode == "coach" {
            assert!(text.contains("Tempo"), "coach export lost its plan context");
        }
        for forbidden in ["routeShape", "matchedWorkout", "tilesUrl", "raceName"] {
            assert!(
                !text.contains(forbidden),
                "{mode} export carries {forbidden}"
            );
        }
    }
}
