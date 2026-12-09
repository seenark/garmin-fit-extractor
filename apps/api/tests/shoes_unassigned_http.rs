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
    .bind(format!("shoes-http:{id}"))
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

async fn import(pool: &PgPool, who: &Runner, bytes: &[u8]) -> String {
    // The import staging slot is global, so tests in this file import one at a time.
    static IMPORTING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _slot = IMPORTING.lock().await;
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
    id
}

fn ids(page: &Value) -> Vec<String> {
    page["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["id"].as_str().unwrap().to_owned())
        .collect()
}

#[tokio::test]
async fn unassigned_filter_excludes_partial_pages_and_isolates_owners() {
    let (app, pool) = app().await;
    let (me, other) = (runner(&pool).await, runner(&pool).await);
    let run = import(&pool, &me, include_bytes!("fixtures/runs/garmin_run.fit")).await;
    let trail = import(&pool, &me, include_bytes!("fixtures/runs/garmin_trail.fit")).await;
    let theirs = import(
        &pool,
        &other,
        include_bytes!("fixtures/runs/garmin_run.fit"),
    )
    .await;

    let (status, page) = send(&app, "GET", "/api/v2/shoes/unassigned", &me, None).await;
    assert_eq!(status, StatusCode::OK, "{page}");
    assert_eq!(page["total"], 2);
    let newest_first: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM runs_activities WHERE owner_id=$1 ORDER BY start_order DESC NULLS LAST, id DESC",
    )
    .bind(me.id.to_string())
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(ids(&page), newest_first);
    assert!(!ids(&page).contains(&theirs));

    // Paging: one item per page, same order, offset past the end is empty.
    let (_, first) = send(
        &app,
        "GET",
        "/api/v2/shoes/unassigned?limit=1&offset=0",
        &me,
        None,
    )
    .await;
    let (_, second) = send(
        &app,
        "GET",
        "/api/v2/shoes/unassigned?limit=1&offset=1",
        &me,
        None,
    )
    .await;
    let (_, past) = send(
        &app,
        "GET",
        "/api/v2/shoes/unassigned?limit=1&offset=2",
        &me,
        None,
    )
    .await;
    assert_eq!([ids(&first), ids(&second)].concat(), newest_first);
    assert_eq!(first["total"], 2);
    assert!(ids(&past).is_empty());
    let (status, _) = send(&app, "GET", "/api/v2/shoes/unassigned?limit=0", &me, None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // A partial (split) usage takes the run out of the filter; a whole usage does the same for the trail.
    let shoe = send(
        &app,
        "POST",
        "/api/v2/shoes",
        &me,
        Some(json!({"brand":"A","model":"B"})),
    )
    .await
    .1;
    let shoe = shoe["id"].as_str().unwrap();
    let (status, body) = send(
        &app,
        "PUT",
        &format!("/api/v2/runs/{run}/shoes"),
        &me,
        Some(json!({"usages":[{"shoeId":shoe,"distanceMeters":1.0}]})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (_, page) = send(&app, "GET", "/api/v2/shoes/unassigned", &me, None).await;
    assert_eq!(ids(&page), vec![trail.clone()]);
    send(
        &app,
        "PUT",
        &format!("/api/v2/runs/{trail}/shoes"),
        &me,
        Some(json!({"usages":[{"shoeId":shoe}]})),
    )
    .await;
    let (_, page) = send(&app, "GET", "/api/v2/shoes/unassigned", &me, None).await;
    assert_eq!(page["total"], 0);
    // The other runner's activity is untouched by my assignments.
    let (_, page) = send(&app, "GET", "/api/v2/shoes/unassigned", &other, None).await;
    assert_eq!(ids(&page), vec![theirs]);

    // Runs list items carry their usages: partial, whole, none.
    let (_, list) = send(&app, "GET", "/api/v2/runs", &me, None).await;
    for item in list["items"].as_array().unwrap() {
        let usages = item["shoeUsages"].as_array().unwrap();
        assert_eq!(usages.len(), 1, "{item}");
        assert_eq!(usages[0]["shoeId"], shoe);
        assert_eq!(usages[0]["displayName"], "A B");
        assert_eq!(usages[0]["source"], "Manual");
        let split = item["id"] == run.as_str();
        assert_eq!(usages[0]["distanceMeters"].is_null(), !split);
    }
    let (_, list) = send(&app, "GET", "/api/v2/runs", &other, None).await;
    assert_eq!(list["items"][0]["shoeUsages"], json!([]));
}
