use axum::{
    Router,
    body::{Body, to_bytes},
    extract::{Path, Query, State},
    http::{Request, StatusCode, header},
    response::IntoResponse,
    routing::{get, post},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{Duration, Utc};
use garmin_fit_extractor_api::{
    app::{AppState, router},
    auth::{AuthState, hash_token},
    config::GarminConfig,
    db,
    runs::{jobs, store},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{
    collections::HashMap,
    io::Write,
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
};
use tower::ServiceExt;
use uuid::Uuid;

const KEY: &str = "sync-test-personal-api-key-1234567890";
const RUN: &[u8] = include_bytes!("fixtures/runs/garmin_run.fit");

fn day(offset: i64) -> String {
    (Utc::now().date_naive() + Duration::days(offset)).to_string()
}

fn zipped(name: &str, fit: &[u8]) -> Vec<u8> {
    let mut out = std::io::Cursor::new(Vec::new());
    let mut zip = zip::ZipWriter::new(&mut out);
    zip.start_file(name, zip::write::SimpleFileOptions::default())
        .unwrap();
    zip.write_all(fit).unwrap();
    zip.finish().unwrap();
    out.into_inner()
}

#[derive(Default)]
struct Shared {
    zip: Vec<u8>,
    token_calls: AtomicUsize,
}

/// Fake Garmin upstream serving one running activity (id 1001, listed on yesterday's date).
async fn stub() -> String {
    let shared = Arc::new(Shared {
        zip: zipped("1001_ACTIVITY.fit", RUN),
        ..Default::default()
    });
    async fn token(State(s): State<Arc<Shared>>) -> String {
        let n = s.token_calls.fetch_add(1, Ordering::SeqCst);
        let exp = (Utc::now() + Duration::hours(24)).timestamp();
        let payload = URL_SAFE_NO_PAD.encode(json!({ "exp": exp, "n": n }).to_string());
        format!("eyJhbGciOiJub25lIn0.{payload}.sig{n}")
    }
    async fn types() -> axum::Json<Value> {
        axum::Json(json!([{"key":"running","parent":null}]))
    }
    async fn search(Query(q): Query<HashMap<String, String>>) -> axum::response::Response {
        let listed = day(-1);
        let page: Vec<Value> =
            if listed >= q["startDate"] && listed <= q["endDate"] && q["start"] == "0" {
                vec![json!({"activityId": 1001, "activityType": {"typeKey": "running"}})]
            } else {
                vec![]
            };
        axum::Json(page).into_response()
    }
    async fn download(State(s): State<Arc<Shared>>, Path(_id): Path<i64>) -> Vec<u8> {
        s.zip.clone()
    }
    let app = Router::new()
        .route(
            "/personalapitoken-service/personal-api/personal-api-key/token",
            post(token),
        )
        .route(
            "/activity-service/activity/activityTypes/simple",
            get(types),
        )
        .route(
            "/activitylist-service/activities/search/activities",
            get(search),
        )
        .route("/download-service/files/activity/{id}", get(download))
        .with_state(shared);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    base
}

struct Runner {
    id: String,
    token: String,
}

async fn setup(base_url: &str) -> (Router, PgPool, Runner) {
    let url = std::env::var("TEST_DATABASE_URL").expect("dedicated disposable TEST_DATABASE_URL");
    let pool = db::connect(&url).await.unwrap();
    let garmin = GarminConfig {
        encryption_key: Some([7u8; 32]),
        base_url: base_url.to_owned(),
        ..GarminConfig::default()
    };
    let state = AppState {
        db: pool.clone(),
        auth: Arc::new(AuthState::new(None).with_garmin(garmin)),
        app_origin: None,
    };
    let app = router(state, PathBuf::from("nonexistent-test-static"));
    let id = Uuid::new_v4().to_string();
    let token = Uuid::new_v4().to_string();
    let now = db::created_at_now();
    sqlx::query("INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,$1,$2,$3,$3,'Approved')")
        .bind(&id).bind(format!("{id}@example.test")).bind(&now).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&token)).bind(&id).bind(&now).execute(&pool).await.unwrap();
    let runner = Runner { id, token };
    let (status, body) = send(
        &app,
        "PUT",
        "/api/v2/garmin/connection",
        &runner,
        Some(json!({"apiKey": KEY, "keyExpiresOn": day(90)})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    (app, pool, runner)
}

async fn send(
    app: &Router,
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

/// Runs one sync job to the end; it must import the one activity.
async fn sync(app: &Router, pool: &PgPool, who: &Runner, payload: Value) {
    // A rangeless incremental opens a shared 5-minute window; reopen it.
    sqlx::query("UPDATE garmin_connections SET last_mcp_sync_at=now()-interval '6 minutes' WHERE owner_id=$1")
        .bind(&who.id).execute(pool).await.unwrap();
    let (status, job) = send(app, "POST", "/api/v2/garmin/sync", who, Some(payload)).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{job}");
    for _ in 0..200 {
        let (_, job) = send(
            app,
            "GET",
            &format!("/api/v2/garmin/sync/{}", job["id"].as_str().unwrap()),
            who,
            None,
        )
        .await;
        if !matches!(job["state"].as_str(), Some("queued" | "running")) {
            assert_eq!(job["counts"]["imported"], 1, "{job}");
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    panic!("sync job did not finish");
}

fn incremental() -> Value {
    json!({"kind":"incremental"})
}
fn backfill() -> Value {
    json!({"kind":"backfill","from":day(-5),"to":day(0)})
}

/// Imports the fixture as a file upload.
async fn upload(pool: &PgPool, who: &Runner) {
    let mut admission = None;
    for _ in 0..60 {
        match jobs::import_admission(pool).await {
            Ok(held) => {
                admission = Some(held);
                break;
            }
            // The import slot is global; another test may hold it.
            Err(error) if error.code() == "IMPORT_BUSY" => {
                tokio::time::sleep(std::time::Duration::from_secs(1)).await
            }
            Err(error) => panic!("{error:?}"),
        }
    }
    let admission = admission.expect("import slot stayed busy");
    let mut document = jobs::decode_import(
        pool,
        RUN,
        std::future::pending(),
        Some(admission.decoder_hold().unwrap()),
    )
    .await
    .unwrap();
    document.protect_cpu(&admission);
    let accepted = store::accept_spool(
        pool,
        Uuid::parse_str(&who.id).unwrap(),
        RUN,
        document,
        admission.holder(),
    )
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
}

/// The fixture's local date, learned from a throwaway runner's backfill.
async fn fixture_date(base: &str) -> String {
    let (app, pool, who) = setup(base).await;
    sync(&app, &pool, &who, backfill()).await;
    sqlx::query_scalar("SELECT local_date::text FROM runs_activities WHERE owner_id=$1")
        .bind(&who.id)
        .fetch_one(&pool)
        .await
        .unwrap()
}

async fn shoe(app: &Router, who: &Runner, name: &str) -> String {
    let (status, body) = send(
        app,
        "POST",
        "/api/v2/shoes",
        who,
        Some(json!({"brand": name, "model": "M"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body["id"].as_str().unwrap().to_owned()
}

async fn run_type(app: &Router, who: &Runner, name: &str) -> String {
    let (_, body) = send(app, "GET", "/api/v2/run-types", who, None).await;
    body["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == name)
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned()
}

async fn set_default(
    app: &Router,
    who: &Runner,
    run_type: Option<&str>,
    shoe: Option<&str>,
) -> StatusCode {
    send(
        app,
        "PUT",
        "/api/v2/shoe-defaults",
        who,
        Some(json!({"runTypeId": run_type, "shoeId": shoe})),
    )
    .await
    .0
}

async fn workout(app: &Router, who: &Runner, date: &str, run_type: &str) -> String {
    let (status, body) = send(
        app,
        "POST",
        "/api/v2/plan/workouts",
        who,
        Some(json!({"date": date, "kind": "Run", "title": "W", "runTypeId": run_type})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body["id"].as_str().unwrap().to_owned()
}

/// (shoe id, source) of every usage of the owner's activities.
async fn usages(pool: &PgPool, who: &Runner) -> Vec<(String, String)> {
    sqlx::query_as("SELECT shoe_id, source FROM shoe_usages WHERE owner_id=$1")
        .bind(&who.id)
        .fetch_all(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn sync_import_gets_type_default_then_general_then_nothing() {
    let base = stub().await;
    let date = fixture_date(&base).await;

    // The Run Type default wins over general.
    let (app, pool, who) = setup(&base).await;
    let (typed, general) = (
        shoe(&app, &who, "Typed").await,
        shoe(&app, &who, "General").await,
    );
    let easy = run_type(&app, &who, "Easy").await;
    assert_eq!(
        set_default(&app, &who, Some(&easy), Some(&typed)).await,
        StatusCode::OK
    );
    assert_eq!(
        set_default(&app, &who, None, Some(&general)).await,
        StatusCode::OK
    );
    workout(&app, &who, &date, &easy).await;
    sync(&app, &pool, &who, incremental()).await;
    assert_eq!(usages(&pool, &who).await, vec![(typed, "Auto".to_owned())]);

    // A Run Type without a default falls back to general.
    let (app, pool, who) = setup(&base).await;
    let general = shoe(&app, &who, "General").await;
    let tempo = run_type(&app, &who, "Tempo").await;
    set_default(&app, &who, None, Some(&general)).await;
    workout(&app, &who, &date, &tempo).await;
    sync(&app, &pool, &who, incremental()).await;
    assert_eq!(
        usages(&pool, &who).await,
        vec![(general, "Auto".to_owned())]
    );

    // No default at all: no usage.
    let (app, pool, who) = setup(&base).await;
    sync(&app, &pool, &who, incremental()).await;
    assert!(usages(&pool, &who).await.is_empty());
}

#[tokio::test]
async fn backfill_and_file_upload_get_no_auto_usage() {
    let base = stub().await;
    let (app, pool, who) = setup(&base).await;
    let general = shoe(&app, &who, "General").await;
    set_default(&app, &who, None, Some(&general)).await;
    sync(&app, &pool, &who, backfill()).await;
    assert!(usages(&pool, &who).await.is_empty());

    let (app, pool, who) = setup(&base).await;
    let general = shoe(&app, &who, "General").await;
    set_default(&app, &who, None, Some(&general)).await;
    upload(&pool, &who).await;
    assert!(usages(&pool, &who).await.is_empty());
}

#[tokio::test]
async fn match_change_recomputes_auto_only_and_never_touches_manual() {
    let base = stub().await;
    let date = fixture_date(&base).await;
    let (app, pool, who) = setup(&base).await;
    let (easy_shoe, tempo_shoe, mine) = (
        shoe(&app, &who, "Easy").await,
        shoe(&app, &who, "Tempo").await,
        shoe(&app, &who, "Mine").await,
    );
    let (easy, tempo) = (
        run_type(&app, &who, "Easy").await,
        run_type(&app, &who, "Tempo").await,
    );
    set_default(&app, &who, Some(&easy), Some(&easy_shoe)).await;
    set_default(&app, &who, Some(&tempo), Some(&tempo_shoe)).await;
    let planned = workout(&app, &who, &date, &easy).await;
    sync(&app, &pool, &who, incremental()).await;
    assert_eq!(
        usages(&pool, &who).await,
        vec![(easy_shoe, "Auto".to_owned())]
    );

    let retype = |run_type: String| {
        let (app, who, date, planned) = (app.clone(), &who, date.clone(), planned.clone());
        async move {
            let (status, body) = send(
                &app,
                "PUT",
                &format!("/api/v2/plan/workouts/{planned}"),
                who,
                Some(json!({"date": date, "kind": "Run", "title": "W", "runTypeId": run_type})),
            )
            .await;
            assert_eq!(status, StatusCode::OK, "{body}");
        }
    };
    retype(tempo).await;
    assert_eq!(
        usages(&pool, &who).await,
        vec![(tempo_shoe, "Auto".to_owned())]
    );

    // The runner picks a shoe: Manual, and later match changes leave it alone.
    let activity: String = sqlx::query_scalar("SELECT id FROM runs_activities WHERE owner_id=$1")
        .bind(&who.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    let (status, body) = send(
        &app,
        "PUT",
        &format!("/api/v2/runs/{activity}/shoes"),
        &who,
        Some(json!({"usages":[{"shoeId": mine}]})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    retype(easy).await;
    assert_eq!(usages(&pool, &who).await, vec![(mine, "Manual".to_owned())]);
}

#[tokio::test]
async fn retired_shoe_is_never_default_and_deleting_a_run_type_drops_its_default() {
    let base = stub().await;
    let (app, pool, who) = setup(&base).await;
    let (old, other) = (
        shoe(&app, &who, "Old").await,
        shoe(&app, &who, "Other").await,
    );
    let hill = run_type(&app, &who, "Hill").await;
    set_default(&app, &who, None, Some(&old)).await;
    set_default(&app, &who, Some(&hill), Some(&other)).await;

    let (status, body) = send(
        &app,
        "PUT",
        &format!("/api/v2/shoes/{old}"),
        &who,
        Some(json!({"brand":"Old","model":"M","retired":true})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (_, defaults) = send(&app, "GET", "/api/v2/shoe-defaults", &who, None).await;
    assert_eq!(
        defaults,
        json!({"general": null, "runTypes": {hill.clone(): other}})
    );
    assert_eq!(
        set_default(&app, &who, None, Some(&old)).await,
        StatusCode::CONFLICT
    );
    sync(&app, &pool, &who, incremental()).await;
    assert!(usages(&pool, &who).await.is_empty());

    let (status, _) = send(
        &app,
        "DELETE",
        &format!("/api/v2/run-types/{hill}"),
        &who,
        None,
    )
    .await;
    assert!(status.is_success());
    let (_, defaults) = send(&app, "GET", "/api/v2/shoe-defaults", &who, None).await;
    assert_eq!(defaults, json!({"general": null, "runTypes": {}}));
}

#[tokio::test]
async fn deleting_a_run_type_drops_auto_usage_to_the_general_default() {
    let base = stub().await;
    let date = fixture_date(&base).await;
    let (app, pool, who) = setup(&base).await;
    let (typed, general) = (
        shoe(&app, &who, "Typed").await,
        shoe(&app, &who, "General").await,
    );
    let easy = run_type(&app, &who, "Easy").await;
    set_default(&app, &who, Some(&easy), Some(&typed)).await;
    set_default(&app, &who, None, Some(&general)).await;
    workout(&app, &who, &date, &easy).await;
    sync(&app, &pool, &who, incremental()).await;
    assert_eq!(usages(&pool, &who).await, vec![(typed, "Auto".to_owned())]);

    let (status, _) = send(
        &app,
        "DELETE",
        &format!("/api/v2/run-types/{easy}"),
        &who,
        None,
    )
    .await;
    assert!(status.is_success());
    assert_eq!(
        usages(&pool, &who).await,
        vec![(general, "Auto".to_owned())]
    );
}

#[tokio::test]
async fn cleared_usages_stay_empty_after_match_change() {
    let base = stub().await;
    let date = fixture_date(&base).await;
    let (app, pool, who) = setup(&base).await;
    let (easy_shoe, tempo_shoe) = (
        shoe(&app, &who, "Easy").await,
        shoe(&app, &who, "Tempo").await,
    );
    let (easy, tempo) = (
        run_type(&app, &who, "Easy").await,
        run_type(&app, &who, "Tempo").await,
    );
    set_default(&app, &who, Some(&easy), Some(&easy_shoe)).await;
    set_default(&app, &who, Some(&tempo), Some(&tempo_shoe)).await;
    let planned = workout(&app, &who, &date, &easy).await;
    sync(&app, &pool, &who, incremental()).await;
    let activity: String = sqlx::query_scalar("SELECT id FROM runs_activities WHERE owner_id=$1")
        .bind(&who.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    let (status, body) = send(
        &app,
        "PUT",
        &format!("/api/v2/runs/{activity}/shoes"),
        &who,
        Some(json!({"usages":[]})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = send(
        &app,
        "PUT",
        &format!("/api/v2/plan/workouts/{planned}"),
        &who,
        Some(json!({"date": date, "kind": "Run", "title": "W", "runTypeId": tempo})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(usages(&pool, &who).await.is_empty());
}

#[tokio::test]
async fn own_run_type_drives_auto_usage_and_never_touches_manual() {
    let base = stub().await;
    let (app, pool, who) = setup(&base).await;
    let (easy_shoe, tempo_shoe, mine) = (
        shoe(&app, &who, "Easy").await,
        shoe(&app, &who, "Tempo").await,
        shoe(&app, &who, "Mine").await,
    );
    let (easy, tempo) = (
        run_type(&app, &who, "Easy").await,
        run_type(&app, &who, "Tempo").await,
    );
    set_default(&app, &who, Some(&easy), Some(&easy_shoe)).await;
    set_default(&app, &who, Some(&tempo), Some(&tempo_shoe)).await;
    sync(&app, &pool, &who, incremental()).await;
    assert_eq!(usages(&pool, &who).await, vec![]);
    let activity: String = sqlx::query_scalar("SELECT id FROM runs_activities WHERE owner_id=$1")
        .bind(&who.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    let choose = |run_type: Option<String>| {
        let (app, who, activity) = (app.clone(), &who, activity.clone());
        async move {
            let (status, body) = send(
                &app,
                "PUT",
                &format!("/api/v2/runs/{activity}/run-type"),
                who,
                Some(json!({"runTypeId": run_type})),
            )
            .await;
            assert_eq!(status, StatusCode::OK, "{body}");
        }
    };
    choose(Some(easy)).await;
    assert_eq!(
        usages(&pool, &who).await,
        vec![(easy_shoe, "Auto".to_owned())]
    );
    choose(Some(tempo)).await;
    assert_eq!(
        usages(&pool, &who).await,
        vec![(tempo_shoe, "Auto".to_owned())]
    );
    choose(None).await;
    assert_eq!(usages(&pool, &who).await, vec![]);

    let (status, body) = send(
        &app,
        "PUT",
        &format!("/api/v2/runs/{activity}/shoes"),
        &who,
        Some(json!({"usages":[{"shoeId": mine}]})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    choose(Some(run_type(&app, &who, "Easy").await)).await;
    assert_eq!(usages(&pool, &who).await, vec![(mine, "Manual".to_owned())]);
}
