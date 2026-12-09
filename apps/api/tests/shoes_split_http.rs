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
    .bind(format!("shoes-split:{id}"))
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

async fn distance(pool: &PgPool, activity: &str) -> f64 {
    sqlx::query_scalar(
        "SELECT (summary->>'distanceMeters')::float8 FROM runs_activities WHERE id=$1",
    )
    .bind(activity)
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn add(app: &axum::Router, who: &Runner, payload: Value) -> Value {
    let (status, body) = send(app, "POST", "/api/v2/shoes", who, Some(payload)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body
}

async fn total(app: &axum::Router, who: &Runner, id: &str) -> Value {
    let (status, body) = send(app, "GET", "/api/v2/shoes", who, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["shoes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["id"] == id)
        .unwrap()
        .clone()
}

#[tokio::test]
async fn split_usages_totals_limits_and_exclusivity() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (activity, _) = import(&pool, &me).await;
    let full = distance(&pool, &activity).await;
    let a = add(&app, &me, json!({"brand":"A","model":"One"})).await;
    let b = add(&app, &me, json!({"brand":"B","model":"Two"})).await;
    let (a, b) = (a["id"].as_str().unwrap(), b["id"].as_str().unwrap());
    let path = format!("/api/v2/runs/{activity}/shoes");

    // Partial split is allowed; each shoe's total is its fixed metres.
    let (status, body) = send(
        &app,
        "PUT",
        &path,
        &me,
        Some(json!({"usages":[
        {"shoeId":a,"distanceMeters":full * 0.25},{"shoeId":b,"distanceMeters":full * 0.5}]})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["shoeUsages"].as_array().unwrap().len(), 2);
    assert!(
        (total(&app, &me, a).await["totalDistanceMeters"]
            .as_f64()
            .unwrap()
            - full * 0.25)
            .abs()
            < 0.01
    );
    assert!(
        (total(&app, &me, b).await["totalDistanceMeters"]
            .as_f64()
            .unwrap()
            - full * 0.5)
            .abs()
            < 0.01
    );

    // Over the activity distance is rejected and leaves the old split in place.
    let (status, body) = send(
        &app,
        "PUT",
        &path,
        &me,
        Some(json!({"usages":[
        {"shoeId":a,"distanceMeters":full * 0.6},{"shoeId":b,"distanceMeters":full * 0.6}]})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(body["error"]["code"], "INVALID_SHOE_REQUEST");
    assert!(
        (total(&app, &me, a).await["totalDistanceMeters"]
            .as_f64()
            .unwrap()
            - full * 0.25)
            .abs()
            < 0.01
    );

    // One shoe at most once; a whole-activity usage must be alone.
    let (status, _) = send(
        &app,
        "PUT",
        &path,
        &me,
        Some(json!({"usages":[
        {"shoeId":a,"distanceMeters":100.0},{"shoeId":a,"distanceMeters":200.0}]})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = send(
        &app,
        "PUT",
        &path,
        &me,
        Some(json!({"usages":[
        {"shoeId":a},{"shoeId":b,"distanceMeters":100.0}]})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Whole follows the activity distance, replacing the split.
    let (status, _) = send(
        &app,
        "PUT",
        &path,
        &me,
        Some(json!({"usages":[{"shoeId":a}]})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        (total(&app, &me, a).await["totalDistanceMeters"]
            .as_f64()
            .unwrap()
            - full)
            .abs()
            < 0.01
    );
    assert_eq!(total(&app, &me, b).await["totalDistanceMeters"], 0.0);
}
