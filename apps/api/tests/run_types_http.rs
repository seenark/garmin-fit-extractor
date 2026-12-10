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
    .bind(format!("run-types:{id}"))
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

async fn types(app: &axum::Router, who: &Runner) -> Vec<Value> {
    let (status, body) = send(app, "GET", "/api/v2/run-types", who, None).await;
    assert_eq!(status, StatusCode::OK);
    body["items"].as_array().unwrap().clone()
}

fn names(items: &[Value]) -> Vec<&str> {
    items.iter().map(|t| t["name"].as_str().unwrap()).collect()
}

#[tokio::test]
async fn new_user_is_seeded_and_names_are_unique_case_insensitively() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let other = runner(&pool).await;
    assert_eq!(
        names(&types(&app, &me).await),
        [
            "Easy", "Recovery", "Long Run", "Tempo", "Interval", "Hill", "Race"
        ]
    );

    let (status, created) = send(
        &app,
        "POST",
        "/api/v2/run-types",
        &me,
        Some(json!({"name": "  Fartlek "})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(created["name"], "Fartlek");
    for dup in ["fartlek", "EASY"] {
        let (status, body) = send(
            &app,
            "POST",
            "/api/v2/run-types",
            &me,
            Some(json!({"name": dup})),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "RUN_TYPE_NAME_TAKEN");
    }
    // Another account may reuse any name.
    let (status, _) = send(
        &app,
        "POST",
        "/api/v2/run-types",
        &other,
        Some(json!({"name": "Fartlek"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    // Rename onto another name conflicts; renaming to its own name in other case is allowed.
    let id = created["id"].as_str().unwrap();
    let (status, _) = send(
        &app,
        "PUT",
        &format!("/api/v2/run-types/{id}"),
        &me,
        Some(json!({"name": "tempo"})),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, renamed) = send(
        &app,
        "PUT",
        &format!("/api/v2/run-types/{id}"),
        &me,
        Some(json!({"name": "FARTLEK"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(renamed["name"], "FARTLEK");
    // Not visible or writable across owners.
    let (status, _) = send(
        &app,
        "DELETE",
        &format!("/api/v2/run-types/{id}"),
        &other,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn name_length_is_one_to_fifty() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    for bad in ["".to_owned(), "   ".to_owned(), "x".repeat(51)] {
        let (status, body) = send(
            &app,
            "POST",
            "/api/v2/run-types",
            &me,
            Some(json!({"name": bad})),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    }
    let (status, _) = send(
        &app,
        "POST",
        "/api/v2/run-types",
        &me,
        Some(json!({"name": "x".repeat(50)})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
}

#[tokio::test]
async fn deleting_a_type_clears_it_from_workouts() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let other = runner(&pool).await;
    let easy = types(&app, &me).await[0]["id"].as_str().unwrap().to_owned();
    let theirs = types(&app, &other).await[0]["id"]
        .as_str()
        .unwrap()
        .to_owned();

    let (status, body) = send(
        &app,
        "POST",
        "/api/v2/plan/workouts",
        &me,
        Some(json!({"date": "2031-03-03", "kind": "Run", "title": "A", "runTypeId": theirs})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

    let (status, made) = send(
        &app,
        "POST",
        "/api/v2/plan/workouts",
        &me,
        Some(json!({"date": "2031-03-03", "kind": "Run", "title": "A", "runTypeId": easy})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{made}");
    assert_eq!(made["runTypeId"], easy);
    assert_eq!(made["runTypeName"], "Easy");

    let (status, _) = send(
        &app,
        "DELETE",
        &format!("/api/v2/run-types/{easy}"),
        &me,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, plan) = send(
        &app,
        "GET",
        "/api/v2/plan?from=2031-03-03&to=2031-03-03",
        &me,
        None,
    )
    .await;
    assert_eq!(plan["workouts"][0]["runTypeId"], Value::Null);
    assert_eq!(plan["workouts"][0]["runTypeName"], Value::Null);
}

#[tokio::test]
async fn matched_activity_shows_the_run_type_name() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (activity, date) = import(&pool, &me).await;
    let tempo = types(&app, &me).await[3]["id"].as_str().unwrap().to_owned();
    let (status, body) = send(
        &app,
        "POST",
        "/api/v2/plan/workouts",
        &me,
        Some(json!({"date": date, "kind": "Run", "title": "T", "runTypeId": tempo})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["matchedRunActivityId"], activity);

    let (_, detail) = send(&app, "GET", &format!("/api/v2/runs/{activity}"), &me, None).await;
    assert_eq!(detail["runType"], "Tempo");
    let (_, list) = send(&app, "GET", "/api/v2/runs", &me, None).await;
    let row = list["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["id"] == activity.as_str())
        .unwrap();
    assert_eq!(row["runType"], "Tempo");
}

#[tokio::test]
async fn starter_types_have_name_defaults_and_new_types_get_the_first_unused_pair() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let items = types(&app, &me).await;
    let style: Vec<(&str, &str)> = items
        .iter()
        .map(|t| (t["pattern"].as_str().unwrap(), t["color"].as_str().unwrap()))
        .collect();
    assert_eq!(
        style,
        [
            ("hills", "sage"),
            ("waves", "plum"),
            ("peaks", "sky"),
            ("dunes", "sand"),
            ("zigzag", "clay"),
            ("peaks", "moss"),
            ("steps", "sun"),
        ]
    );

    // hills/sage and peaks/sky are taken, so the first free pair of the sequence is waves/sand.
    let (status, created) = send(
        &app,
        "POST",
        "/api/v2/run-types",
        &me,
        Some(json!({"name": "A"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    assert_eq!(
        (created["pattern"].as_str(), created["color"].as_str()),
        (Some("waves"), Some("sand"))
    );
    let (_, second) = send(
        &app,
        "POST",
        "/api/v2/run-types",
        &me,
        Some(json!({"name": "B"})),
    )
    .await;
    assert_ne!(
        (&second["pattern"], &second["color"]),
        (&created["pattern"], &created["color"])
    );

    // An explicit style is kept; a half style is completed by the server.
    let (_, styled) = send(
        &app,
        "POST",
        "/api/v2/run-types",
        &me,
        Some(json!({"name": "C", "pattern": "track", "color": "ink"})),
    )
    .await;
    assert_eq!(
        (styled["pattern"].as_str(), styled["color"].as_str()),
        (Some("track"), Some("ink"))
    );
    let (_, half) = send(
        &app,
        "POST",
        "/api/v2/run-types",
        &me,
        Some(json!({"name": "D", "color": "rose"})),
    )
    .await;
    assert_eq!(half["color"], "rose");
    assert!(half["pattern"].is_string());
}

#[tokio::test]
async fn styles_outside_the_sets_are_rejected_and_updates_change_only_what_is_sent() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    for bad in [
        json!({"name": "X", "pattern": "spiral"}),
        json!({"name": "X", "color": "neon"}),
    ] {
        let (status, body) = send(&app, "POST", "/api/v2/run-types", &me, Some(bad)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(body["error"]["code"], "INVALID_RUN_TYPE");
    }
    let easy = types(&app, &me).await[0].clone();
    let path = format!("/api/v2/run-types/{}", easy["id"].as_str().unwrap());
    for bad in [
        json!({"pattern": "spiral"}),
        json!({"color": "neon"}),
        json!({}),
    ] {
        let (status, body) = send(&app, "PUT", &path, &me, Some(bad)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    }
    let (status, updated) = send(&app, "PUT", &path, &me, Some(json!({"pattern": "cloud"}))).await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    assert_eq!(
        (
            updated["name"].as_str(),
            updated["pattern"].as_str(),
            updated["color"].as_str()
        ),
        (Some("Easy"), Some("cloud"), Some("sage"))
    );
    let (_, renamed) = send(
        &app,
        "PUT",
        &path,
        &me,
        Some(json!({"name": "Jog", "color": "sun"})),
    )
    .await;
    assert_eq!(
        (
            renamed["name"].as_str(),
            renamed["pattern"].as_str(),
            renamed["color"].as_str()
        ),
        (Some("Jog"), Some("cloud"), Some("sun"))
    );
}
