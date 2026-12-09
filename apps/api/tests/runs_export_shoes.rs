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
    .bind(format!("export-shoes:{id}"))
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
    // Drain the queue: the export also needs the historical threshold snapshot.
    for _ in 0..64 {
        if !jobs::run_once(pool).await.unwrap() {
            break;
        }
    }
    let date: String =
        sqlx::query_scalar("SELECT local_date::text FROM runs_activities WHERE id=$1")
            .bind(&id)
            .fetch_one(pool)
            .await
            .unwrap();
    (id, date)
}

async fn export(app: &axum::Router, who: &Runner, activity: &str, mode: &str) -> Value {
    let (status, created) = send(
        app,
        "POST",
        "/api/v2/runs/exports",
        who,
        Some(json!({"activityIds":[activity],"mode":mode})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let (status, body) = send(
        app,
        "GET",
        created["downloadUrl"].as_str().unwrap(),
        who,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    body
}

#[tokio::test]
async fn exports_list_shoes_with_resolved_distance_in_both_modes() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (activity, _) = import(&pool, &me).await;
    let metres: f64 = sqlx::query_scalar(
        "SELECT (summary->>'distanceMeters')::float8 FROM runs_activities WHERE id=$1",
    )
    .bind(&activity)
    .fetch_one(&pool)
    .await
    .unwrap();
    let (status, a) = send(
        &app,
        "POST",
        "/api/v2/shoes",
        &me,
        Some(json!({"brand":"A","model":"One","nickname":"Fast"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{a}");
    let (_, b) = send(
        &app,
        "POST",
        "/api/v2/shoes",
        &me,
        Some(json!({"brand":"B","model":"Two"})),
    )
    .await;
    let path = format!("/api/v2/runs/{activity}/shoes");

    // No shoes: empty array in both modes.
    for mode in ["coach", "full"] {
        let doc = export(&app, &me, &activity, mode).await;
        assert_eq!(doc["activities"][0]["shoes"], json!([]), "{mode}");
    }

    // Whole activity resolves to the activity distance.
    let (status, _) = send(
        &app,
        "PUT",
        &path,
        &me,
        Some(json!({"usages":[{"shoeId":a["id"]}]})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    for mode in ["coach", "full"] {
        let doc = export(&app, &me, &activity, mode).await;
        assert_eq!(
            doc["activities"][0]["shoes"],
            json!([{"brand":"A","model":"One","nickname":"Fast","distanceMeters":metres}]),
            "{mode}"
        );
    }

    // Split: distance desc; no ids, photos or lifetime totals.
    let (small, large) = ((metres * 0.25).floor(), (metres * 0.5).floor());
    let (status, body) = send(
        &app,
        "PUT",
        &path,
        &me,
        Some(json!({"usages":[
        {"shoeId":a["id"],"distanceMeters":small},{"shoeId":b["id"],"distanceMeters":large}]})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    for mode in ["coach", "full"] {
        let doc = export(&app, &me, &activity, mode).await;
        assert_eq!(
            doc["activities"][0]["shoes"],
            json!([
                {"brand":"B","model":"Two","nickname":null,"distanceMeters":large},
                {"brand":"A","model":"One","nickname":"Fast","distanceMeters":small}
            ]),
            "{mode}"
        );
        let text = doc["activities"][0]["shoes"].to_string();
        assert!(!text.contains("photo") && !text.contains("total"), "{text}");
    }
    assert_eq!(
        export(&app, &me, &activity, "coach").await["schemaVersion"],
        "2.2.0"
    );
}
