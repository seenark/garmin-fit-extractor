mod common;

use axum::{
    Router,
    body::{Body, to_bytes},
    extract::{Path, Query, State},
    http::{HeaderMap, Request, StatusCode, header},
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
};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{
    collections::HashMap,
    io::Write,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
};
use tower::ServiceExt;
use uuid::Uuid;

const KEY: &str = "sync-test-personal-api-key-1234567890";

struct Activity {
    id: i64,
    type_key: &'static str,
    date: String,
    zip: Vec<u8>,
}

#[derive(Default)]
struct Shared {
    activities: Mutex<Vec<Activity>>,
    searches: Mutex<Vec<(String, String)>>,
    downloads: Mutex<Vec<i64>>,
    token_calls: AtomicUsize,
    last_token: Mutex<String>,
    unauthorized_once: AtomicUsize,
    throttle_once: AtomicUsize,
    always_500: std::sync::atomic::AtomicBool,
    search_delay_ms: AtomicUsize,
    /// Download status overrides by activity id; absent means serve the zip.
    download_status: Mutex<HashMap<i64, u16>>,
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

fn day(offset: i64) -> String {
    (Utc::now().date_naive() + Duration::days(offset)).to_string()
}

fn run(id: i64, type_key: &'static str, fit: &[u8], offset: i64) -> Activity {
    Activity {
        id,
        type_key,
        date: day(offset),
        zip: zipped(&format!("{id}_ACTIVITY.fit"), fit),
    }
}

async fn stub(activities: Vec<Activity>) -> (String, Arc<Shared>) {
    let shared = Arc::new(Shared {
        activities: Mutex::new(activities),
        ..Default::default()
    });
    async fn token(State(s): State<Arc<Shared>>) -> String {
        let n = s.token_calls.fetch_add(1, Ordering::SeqCst);
        let exp = (Utc::now() + Duration::hours(24)).timestamp();
        let payload = URL_SAFE_NO_PAD.encode(json!({ "exp": exp, "n": n }).to_string());
        let jwt = format!("eyJhbGciOiJub25lIn0.{payload}.sig{n}");
        *s.last_token.lock().unwrap() = jwt.clone();
        jwt
    }
    async fn types() -> axum::Json<Value> {
        axum::Json(json!([
            {"key":"running","parent":null},
            {"key":"treadmill_running","parent":"running"},
            {"key":"cycling","parent":null},
            {"key":"road_biking","parent":"cycling"}
        ]))
    }
    async fn search(
        State(s): State<Arc<Shared>>,
        Query(q): Query<HashMap<String, String>>,
        headers: HeaderMap,
    ) -> axum::response::Response {
        assert!(
            headers[header::AUTHORIZATION]
                .to_str()
                .unwrap()
                .starts_with("Bearer ")
        );
        if s.unauthorized_once
            .try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1))
            .is_ok()
        {
            return StatusCode::UNAUTHORIZED.into_response();
        }
        if s.throttle_once
            .try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1))
            .is_ok()
        {
            return StatusCode::TOO_MANY_REQUESTS.into_response();
        }
        if s.always_500.load(Ordering::SeqCst) {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
        let (from, to) = (q["startDate"].clone(), q["endDate"].clone());
        s.searches.lock().unwrap().push((from.clone(), to.clone()));
        let delay = s.search_delay_ms.load(Ordering::SeqCst) as u64;
        tokio::time::sleep(std::time::Duration::from_millis(delay)).await;
        let (start, limit): (usize, usize) =
            (q["start"].parse().unwrap(), q["limit"].parse().unwrap());
        let page: Vec<Value> = s
            .activities
            .lock()
            .unwrap()
            .iter()
            .filter(|a| a.date >= from && a.date <= to)
            .skip(start)
            .take(limit)
            .map(|a| json!({"activityId": a.id, "activityType": {"typeKey": a.type_key}}))
            .collect();
        axum::Json(page).into_response()
    }
    async fn download(
        State(s): State<Arc<Shared>>,
        Path(id): Path<i64>,
    ) -> axum::response::Response {
        s.downloads.lock().unwrap().push(id);
        if let Some(code) = s.download_status.lock().unwrap().get(&id) {
            return StatusCode::from_u16(*code).unwrap().into_response();
        }
        match s.activities.lock().unwrap().iter().find(|a| a.id == id) {
            Some(a) => a.zip.clone().into_response(),
            None => StatusCode::NOT_FOUND.into_response(),
        }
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
        .with_state(shared.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (base, shared)
}

struct Runner {
    id: String,
    token: String,
}

async fn app(base_url: &str) -> (Router, PgPool, Runner) {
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
) -> (StatusCode, String) {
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
    let bytes = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    (status, String::from_utf8(bytes.to_vec()).unwrap())
}

fn json_of(body: &str) -> Value {
    serde_json::from_str(body).unwrap_or_else(|_| panic!("not json: {body}"))
}

async fn sync(app: &Router, who: &Runner, payload: Value) -> (StatusCode, Value) {
    let (status, body) = send(app, "POST", "/api/v2/garmin/sync", who, Some(payload)).await;
    (status, json_of(&body))
}

/// Polls until the job leaves queued/running; returns the raw body so callers can scan for secrets.
async fn finished(app: &Router, who: &Runner, id: &str) -> (Value, String) {
    for _ in 0..200 {
        let (status, body) =
            send(app, "GET", &format!("/api/v2/garmin/sync/{id}"), who, None).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let job = json_of(&body);
        if !matches!(job["state"].as_str(), Some("queued" | "running")) {
            return (job, body);
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    panic!("sync job did not finish");
}

async fn run_count(pool: &PgPool, who: &Runner) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM runs_activities WHERE owner_id=$1")
        .bind(&who.id)
        .fetch_one(pool)
        .await
        .unwrap()
}

fn range(from: i64) -> Value {
    json!({"kind":"backfill","from":day(from),"to":day(0)})
}

const RUN: &[u8] = include_bytes!("fixtures/runs/garmin_run.fit");
const TREADMILL: &[u8] = include_bytes!("fixtures/runs/garmin_treadmill.fit");
const CYCLING: &[u8] = include_bytes!("fixtures/runs/cycling.fit");

#[tokio::test]
async fn first_sync_imports_runs_skips_cycling_and_second_sync_adds_nothing() {
    let (base, garmin) = stub(vec![
        run(1001, "running", RUN, -3),
        run(1002, "treadmill_running", TREADMILL, -2),
        run(1003, "cycling", CYCLING, -2),
    ])
    .await;
    let (app, pool, who) = app(&base).await;

    // First incremental sync has no cursor: it covers the last 30 days, today included.
    let (status, job) = sync(&app, &who, json!({"kind":"incremental"})).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(
        (&job["from"], &job["to"]),
        (&json!(day(-29)), &json!(day(0)))
    );
    let (job, raw) = finished(&app, &who, job["id"].as_str().unwrap()).await;
    assert_eq!(job["state"], "succeeded", "{raw}");
    assert_eq!(
        job["counts"],
        json!({"imported":2,"duplicate":0,"unsupported":1,"failed":0})
    );
    assert_eq!(job["found"], 3);
    assert_eq!(
        *garmin.downloads.lock().unwrap(),
        vec![1001, 1002],
        "cycling is never downloaded"
    );
    assert_eq!(run_count(&pool, &who).await, 2);

    let (_, latest) = send(&app, "GET", "/api/v2/garmin/sync/latest", &who, None).await;
    let latest = json_of(&latest);
    assert_eq!(latest["job"]["id"], job["id"]);
    assert!(latest["lastSuccessSyncAt"].is_string());

    // No range: continues from the last success (minus one day of overlap), everything is already known.
    // The earlier rangeless request opened the shared 5-minute window; move past it.
    sqlx::query("UPDATE garmin_connections SET last_mcp_sync_at=now()-interval '6 minutes' WHERE owner_id=$1")
        .bind(&who.id)
        .execute(&pool)
        .await
        .unwrap();
    let (status, again) = sync(&app, &who, json!({"kind":"incremental"})).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(again["from"], day(-1));
    let (again, _) = finished(&app, &who, again["id"].as_str().unwrap()).await;
    assert_eq!(again["state"], "succeeded");
    assert_eq!(again["counts"]["imported"], 0);

    // A wider backfill sees the same activities again: duplicates, no new rows, no new downloads.
    let (_, wide) = sync(&app, &who, range(-10)).await;
    let (wide, _) = finished(&app, &who, wide["id"].as_str().unwrap()).await;
    assert_eq!(
        wide["counts"],
        json!({"imported":0,"duplicate":2,"unsupported":1,"failed":0})
    );
    assert_eq!(garmin.downloads.lock().unwrap().len(), 2);
    assert_eq!(run_count(&pool, &who).await, 2);

    let jwt = garmin.last_token.lock().unwrap().clone();
    for text in [&raw, &latest.to_string()] {
        assert!(
            !text.contains(KEY) && !text.contains(&jwt),
            "secret leaked: {text}"
        );
    }
    let receipt: String = sqlx::query_scalar("SELECT outcome FROM garmin_activity_receipts WHERE owner_id=$1 AND garmin_activity_id=1003")
        .bind(&who.id).fetch_one(&pool).await.unwrap();
    assert_eq!(receipt, "skipped_unsupported");
}

fn failures(job: &Value) -> Vec<(i64, String)> {
    job["failures"]
        .as_array()
        .expect("failures array")
        .iter()
        .map(|f| {
            let reason = f["reason"].as_str().unwrap();
            common::assert_listed_reason(reason);
            (f["garminActivityId"].as_i64().unwrap(), reason.to_owned())
        })
        .collect()
}

async fn sync_once(app: &Router, who: &Runner) -> (Value, String) {
    let (status, job) = sync(app, who, range(-5)).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    finished(app, who, job["id"].as_str().unwrap()).await
}

/// Garmin filters on the activity's local date. Ahead of UTC (Thailand is UTC+7) a morning run
/// already has tomorrow's UTC date, so a rangeless sync must reach one day past today in UTC.
#[tokio::test]
async fn incremental_sync_imports_a_run_whose_local_date_is_ahead_of_utc() {
    let (base, _garmin) = stub(vec![run(2001, "running", RUN, 1)]).await;
    let (app, pool, who) = app(&base).await;

    let (_, job) = sync(&app, &who, json!({"kind":"incremental"})).await;
    let (job, raw) = finished(&app, &who, job["id"].as_str().unwrap()).await;
    assert_eq!(job["counts"]["imported"], 1, "{raw}");
    assert_eq!(run_count(&pool, &who).await, 1);
}

#[tokio::test]
async fn failed_items_carry_a_reason_that_a_later_success_clears() {
    let truncated = &RUN[..RUN.len().min(40)];
    let (base, garmin) = stub(vec![
        run(4001, "running", RUN, -3),
        run(4002, "running", RUN, -3),
        Activity {
            zip: b"this is not a zip".to_vec(),
            ..run(4003, "running", RUN, -3)
        },
        run(4004, "running", truncated, -2),
    ])
    .await;
    garmin.download_status.lock().unwrap().insert(4002, 403);
    let (app, pool, who) = app(&base).await;

    let (job, raw) = sync_once(&app, &who).await;
    assert_eq!(job["state"], "partial", "{raw}");
    assert_eq!(job["counts"]["imported"], 1);
    assert_eq!(job["counts"]["failed"], 3);
    let found = failures(&job);
    assert_eq!(found.len(), 3, "{raw}");
    assert!(
        found.contains(&(4002, "DOWNLOAD_HTTP_403".to_owned())),
        "{raw}"
    );
    assert!(found.contains(&(4003, "INVALID_ZIP".to_owned())), "{raw}");
    assert!(found.contains(&(4004, "INVALID_FIT".to_owned())), "{raw}");
    let (_, latest) = send(&app, "GET", "/api/v2/garmin/sync/latest", &who, None).await;
    assert_eq!(failures(&json_of(&latest)["job"]).len(), 3);
    let jwt = garmin.last_token.lock().unwrap().clone();
    assert!(!raw.contains(KEY) && !raw.contains(&jwt));

    // Garmin recovers: the retry imports the item and its reason disappears.
    garmin.download_status.lock().unwrap().clear();
    let (job, raw) = sync_once(&app, &who).await;
    // 4002 serves the same file as 4001, so the recovered item counts as a duplicate.
    assert_eq!(job["counts"]["duplicate"], 2, "{raw}");
    let found = failures(&job);
    assert!(found.iter().all(|(id, _)| *id != 4002), "{raw}");
    let reason: Option<String> = sqlx::query_scalar(
        "SELECT reason FROM garmin_activity_receipts WHERE owner_id=$1 AND garmin_activity_id=4002",
    )
    .bind(&who.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(reason, None);
}

#[tokio::test]
async fn deleted_run_activity_is_not_imported_again() {
    let (base, garmin) = stub(vec![run(2001, "running", RUN, -1)]).await;
    let (app, pool, who) = app(&base).await;
    let (_, job) = sync(&app, &who, range(-5)).await;
    assert_eq!(
        finished(&app, &who, job["id"].as_str().unwrap()).await.0["counts"]["imported"],
        1
    );

    let run_id: String = sqlx::query_scalar("SELECT run_activity_id FROM garmin_activity_receipts WHERE owner_id=$1 AND garmin_activity_id=2001")
        .bind(&who.id).fetch_one(&pool).await.unwrap();
    let (status, body) = send(
        &app,
        "DELETE",
        &format!("/api/v2/runs/{run_id}"),
        &who,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(run_count(&pool, &who).await, 0);

    let (_, job) = sync(&app, &who, range(-5)).await;
    let (job, _) = finished(&app, &who, job["id"].as_str().unwrap()).await;
    assert_eq!(job["state"], "succeeded");
    assert_eq!(job["counts"]["imported"], 0);
    assert_eq!(run_count(&pool, &who).await, 0);
    assert_eq!(garmin.downloads.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn concurrent_requests_share_one_job() {
    let (base, garmin) = stub(vec![run(3001, "running", RUN, -1)]).await;
    garmin.search_delay_ms.store(400, Ordering::SeqCst);
    let (app, pool, who) = app(&base).await;
    let ((s1, a), (s2, b)) = tokio::join!(sync(&app, &who, range(-5)), sync(&app, &who, range(-5)));
    assert_eq!((s1, s2), (StatusCode::ACCEPTED, StatusCode::ACCEPTED));
    assert_eq!(a["id"], b["id"]);
    let jobs: i64 = sqlx::query_scalar("SELECT count(*) FROM garmin_sync_jobs WHERE owner_id=$1")
        .bind(&who.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(jobs, 1);
    assert_eq!(
        finished(&app, &who, a["id"].as_str().unwrap()).await.0["state"],
        "succeeded"
    );
    // Once finished, a new request starts a new job.
    let (_, c) = sync(&app, &who, range(-5)).await;
    assert_ne!(c["id"], a["id"]);
    finished(&app, &who, c["id"].as_str().unwrap()).await;
}

#[tokio::test]
async fn unauthorized_data_call_renews_token_once() {
    let (base, garmin) = stub(vec![run(4001, "running", RUN, -1)]).await;
    let (app, _pool, who) = app(&base).await;
    let before = garmin.token_calls.load(Ordering::SeqCst);
    garmin.unauthorized_once.store(1, Ordering::SeqCst);
    let (_, job) = sync(&app, &who, range(-5)).await;
    let (job, _) = finished(&app, &who, job["id"].as_str().unwrap()).await;
    assert_eq!(job["state"], "succeeded");
    assert_eq!(job["counts"]["imported"], 1);
    assert_eq!(garmin.token_calls.load(Ordering::SeqCst), before + 1);
}

#[tokio::test]
async fn long_backfill_is_split_into_windows_and_throttling_backs_off() {
    let (base, garmin) = stub(vec![run(5001, "running", RUN, -60)]).await;
    garmin.throttle_once.store(1, Ordering::SeqCst);
    let (app, _pool, who) = app(&base).await;
    let (_, job) = sync(&app, &who, range(-69)).await;
    let (job, _) = finished(&app, &who, job["id"].as_str().unwrap()).await;
    assert_eq!(job["state"], "succeeded");
    assert_eq!(job["counts"]["imported"], 1);
    let searches = garmin.searches.lock().unwrap().clone();
    assert!(searches.len() >= 3, "{searches:?}");
    for (from, to) in &searches {
        let span = (to.parse::<chrono::NaiveDate>().unwrap()
            - from.parse::<chrono::NaiveDate>().unwrap())
        .num_days();
        assert!(span < 28, "{from}..{to}");
    }
}

#[tokio::test]
async fn garmin_outage_fails_the_job_without_leaking_secrets() {
    let (base, garmin) = stub(vec![]).await;
    garmin.always_500.store(true, Ordering::SeqCst);
    let (app, _pool, who) = app(&base).await;
    let (_, job) = sync(&app, &who, range(-5)).await;
    let (job, raw) = finished(&app, &who, job["id"].as_str().unwrap()).await;
    assert_eq!(job["state"], "failed");
    assert_eq!(job["error"], "GARMIN_UNAVAILABLE");
    let jwt = garmin.last_token.lock().unwrap().clone();
    assert!(!raw.contains(KEY) && !raw.contains(&jwt));
}

#[tokio::test]
async fn crashed_job_recovers_to_failed_and_unblocks_the_owner() {
    let (base, _garmin) = stub(vec![]).await;
    let (app, pool, who) = app(&base).await;
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO garmin_sync_jobs(id,owner_id,kind,range_from,range_to,state,heartbeat_at) VALUES($1,$2,'backfill',current_date,current_date,'running',now() - interval '10 minutes')")
        .bind(id).bind(&who.id).execute(&pool).await.unwrap();
    let (job, _) = finished(&app, &who, &id.to_string()).await;
    assert_eq!(
        (job["state"].as_str(), job["error"].as_str()),
        (Some("failed"), Some("SYNC_INTERRUPTED"))
    );
    let (status, next) = sync(&app, &who, range(-1)).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_ne!(next["id"], id.to_string());
    finished(&app, &who, next["id"].as_str().unwrap()).await;
}

#[tokio::test]
async fn sync_requires_a_connection_and_is_owner_scoped() {
    let (base, _garmin) = stub(vec![]).await;
    let (app, pool, who) = app(&base).await;
    let (_, job) = sync(&app, &who, range(-1)).await;
    let id = job["id"].as_str().unwrap().to_owned();
    finished(&app, &who, &id).await;

    let stranger = Uuid::new_v4().to_string();
    let token = Uuid::new_v4().to_string();
    let now = db::created_at_now();
    sqlx::query("INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,$1,$2,$3,$3,'Approved')")
        .bind(&stranger).bind(format!("{stranger}@example.test")).bind(&now).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&token)).bind(&stranger).bind(&now).execute(&pool).await.unwrap();
    let stranger = Runner {
        id: stranger,
        token,
    };
    assert_eq!(
        send(
            &app,
            "GET",
            &format!("/api/v2/garmin/sync/{id}"),
            &stranger,
            None
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    let (status, refused) = sync(&app, &stranger, range(-1)).await;
    assert_eq!(status, StatusCode::CONFLICT, "no connection");
    assert_eq!(refused["error"]["code"], "GARMIN_NOT_CONNECTED");
    assert!(
        refused["error"]["message"]
            .as_str()
            .unwrap()
            .contains("ตั้งค่า")
    );
}

#[tokio::test]
async fn a_key_that_no_longer_decrypts_needs_reentry_and_cannot_sync() {
    let (base, _garmin) = stub(vec![]).await;
    let (app, pool, who) = app(&base).await;
    // The server secret changed: the stored ciphertext no longer opens.
    sqlx::query("UPDATE garmin_connections SET key_ciphertext=$2 WHERE owner_id=$1")
        .bind(&who.id)
        .bind(vec![0u8; 32])
        .execute(&pool)
        .await
        .unwrap();
    let (status, body) = send(&app, "GET", "/api/v2/garmin/connection", &who, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let connection = json_of(&body);
    assert_eq!(connection["status"], "needs_reentry");
    assert_eq!(connection["error"], "GARMIN_KEY_UNREADABLE");
    let (status, refused) = sync(&app, &who, range(-1)).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(refused["error"]["code"], "GARMIN_KEY_UNREADABLE");
    assert!(
        refused["error"]["message"]
            .as_str()
            .unwrap()
            .contains("key ใหม่")
    );
    // Entering the key again repairs the connection.
    let (status, body) = send(
        &app,
        "PUT",
        "/api/v2/garmin/connection",
        &who,
        Some(json!({"apiKey": KEY, "keyExpiresOn": day(90)})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(json_of(&body)["status"], "connected");
}

fn multipart(name: &str, zip: &[u8]) -> (String, Vec<u8>) {
    let boundary = "XBOUNDARYX";
    let mut body = format!("--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"{name}\"\r\nContent-Type: application/zip\r\n\r\n").into_bytes();
    body.extend_from_slice(zip);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    (format!("multipart/form-data; boundary={boundary}"), body)
}

async fn upload(app: &Router, who: &Runner, zip: &[u8]) -> Value {
    // The staging slot is global, so parallel tests can make it busy.
    for _ in 0..50 {
        let (content_type, body) = multipart("3001.zip", zip);
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v2/runs/imports")
                    .header(header::COOKIE, format!("garmin_fit_session={}", who.token))
                    .header(header::CONTENT_TYPE, content_type)
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), 1 << 20).await.unwrap();
        let text = String::from_utf8(bytes.to_vec()).unwrap();
        if status == StatusCode::SERVICE_UNAVAILABLE {
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            continue;
        }
        assert_eq!(status, StatusCode::CREATED, "{text}");
        return json_of(&text);
    }
    panic!("import stayed busy");
}

#[tokio::test]
async fn manually_uploaded_then_deleted_run_is_not_pulled_by_sync_but_can_be_reuploaded() {
    let zip = zipped("3001_ACTIVITY.fit", RUN);
    let (base, garmin) = stub(vec![run(3001, "running", RUN, -1)]).await;
    let (app, pool, who) = app(&base).await;

    let report = upload(&app, &who, &zip).await;
    assert_eq!(report["counts"]["imported"], 1, "{report}");
    let run_id = report["items"][0]["activityId"]
        .as_str()
        .unwrap()
        .to_owned();
    let (status, body) = send(
        &app,
        "DELETE",
        &format!("/api/v2/runs/{run_id}"),
        &who,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");

    let (_, job) = sync(&app, &who, range(-5)).await;
    let (job, _) = finished(&app, &who, job["id"].as_str().unwrap()).await;
    assert_eq!(
        job["counts"],
        json!({"imported":0,"duplicate":1,"unsupported":0,"failed":0})
    );
    assert_eq!(run_count(&pool, &who).await, 0);
    assert_eq!(garmin.downloads.lock().unwrap().len(), 1);

    let report = upload(&app, &who, &zip).await;
    assert_eq!(report["counts"]["imported"], 1, "{report}");
    assert_eq!(run_count(&pool, &who).await, 1);
}

fn skipped(job: &Value) -> Vec<(i64, String)> {
    job["skipped"]
        .as_array()
        .expect("skipped array")
        .iter()
        .map(|f| {
            let reason = f["reason"].as_str().unwrap();
            common::assert_listed_reason(reason);
            (f["garminActivityId"].as_i64().unwrap(), reason.to_owned())
        })
        .collect()
}

async fn receipt_row(pool: &PgPool, who: &Runner, id: i64) -> (String, Option<String>) {
    sqlx::query_as("SELECT outcome, reason FROM garmin_activity_receipts WHERE owner_id=$1 AND garmin_activity_id=$2")
        .bind(&who.id)
        .bind(id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn skips_record_why_and_only_content_skips_are_retried() {
    // 5001 is typed running but its FIT is a cycling file the import rejects as unsupported.
    let (base, garmin) = stub(vec![
        run(5001, "running", CYCLING, -3),
        run(5002, "cycling", CYCLING, -3),
    ])
    .await;
    let (app, pool, who) = app(&base).await;

    let (job, raw) = sync_once(&app, &who).await;
    assert_eq!(job["state"], "succeeded", "{raw}");
    assert_eq!(job["counts"]["unsupported"], 2, "{raw}");
    let found = skipped(&job);
    assert!(
        found.contains(&(5002, "NOT_RUNNING_TYPE:cycling".to_owned())),
        "{raw}"
    );
    let content = found.iter().find(|(id, _)| *id == 5001).expect(&raw);
    assert!(content.1.starts_with("UNSUPPORTED_"), "{raw}");
    assert!(failures(&job).is_empty(), "{raw}");
    assert_eq!(
        receipt_row(&pool, &who, 5001).await,
        ("skipped_unsupported".into(), Some(content.1.clone()))
    );
    assert_eq!(
        receipt_row(&pool, &who, 5002).await,
        (
            "skipped_unsupported".into(),
            Some("NOT_RUNNING_TYPE:cycling".into())
        )
    );
    let (_, latest) = send(&app, "GET", "/api/v2/garmin/sync/latest", &who, None).await;
    assert_eq!(skipped(&json_of(&latest)["job"]).len(), 2);
    assert_eq!(*garmin.downloads.lock().unwrap(), vec![5001]);

    // Garmin now serves a good FIT for 5001: the content skip is retried and imports.
    garmin.activities.lock().unwrap()[0].zip = zipped("5001_ACTIVITY.fit", RUN);
    let (job, raw) = sync_once(&app, &who).await;
    assert_eq!(job["counts"]["imported"], 1, "{raw}");
    assert_eq!(job["counts"]["unsupported"], 1, "{raw}");
    // The final classification skip was reported by the first job and is not listed again.
    assert!(skipped(&job).is_empty(), "{raw}");
    assert_eq!(*garmin.downloads.lock().unwrap(), vec![5001, 5001]);
    assert_eq!(run_count(&pool, &who).await, 1);
    assert_eq!(
        receipt_row(&pool, &who, 5001).await,
        ("imported".into(), None)
    );
}

#[tokio::test]
async fn legacy_skipped_receipt_without_reason_is_retried() {
    let (base, garmin) = stub(vec![
        run(5101, "running", RUN, -3),
        run(5102, "cycling", CYCLING, -3),
    ])
    .await;
    let (app, pool, who) = app(&base).await;
    for id in [5101, 5102] {
        sqlx::query("INSERT INTO garmin_activity_receipts(owner_id,garmin_activity_id,outcome) VALUES($1,$2,'skipped_unsupported')")
            .bind(&who.id)
            .bind(id)
            .execute(&pool)
            .await
            .unwrap();
    }
    let (job, raw) = sync_once(&app, &who).await;
    assert_eq!(job["counts"]["imported"], 1, "{raw}");
    assert_eq!(*garmin.downloads.lock().unwrap(), vec![5101]);
    // The legacy non-running row is reclassified without a download and now says why.
    assert_eq!(
        receipt_row(&pool, &who, 5102).await,
        (
            "skipped_unsupported".into(),
            Some("NOT_RUNNING_TYPE:cycling".into())
        )
    );
}

async fn job_count(pool: &PgPool, who: &Runner) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM garmin_sync_jobs WHERE owner_id=$1")
        .bind(&who.id)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn next_incremental_at(app: &Router, who: &Runner) -> Value {
    let (status, body) = send(app, "GET", "/api/v2/garmin/sync/latest", who, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    json_of(&body)["nextIncrementalAt"].clone()
}

#[tokio::test]
async fn latest_sync_reports_when_the_next_incremental_sync_is_allowed() {
    let (base, _garmin) = stub(vec![run(5101, "running", RUN, -1)]).await;
    let (app, pool, who) = app(&base).await;
    assert_eq!(next_incremental_at(&app, &who).await, Value::Null);

    let (status, job) = sync(&app, &who, json!({"kind":"incremental"})).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    finished(&app, &who, job["id"].as_str().unwrap()).await;
    let next = next_incremental_at(&app, &who).await;
    let next = chrono::DateTime::parse_from_rfc3339(next.as_str().expect("a timestamp")).unwrap();
    let ahead = (next.with_timezone(&Utc) - Utc::now()).num_seconds();
    assert!((290..=300).contains(&ahead), "{ahead}");

    sqlx::query("UPDATE garmin_connections SET last_mcp_sync_at=now()-interval '6 minutes' WHERE owner_id=$1")
        .bind(&who.id)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(next_incremental_at(&app, &who).await, Value::Null);
}

#[tokio::test]
async fn web_incremental_sync_is_limited_per_account_but_backfill_is_not() {
    let (base, _garmin) = stub(vec![run(5001, "running", RUN, -1)]).await;
    let (app, pool, who) = app(&base).await;
    sync_once(&app, &who).await; // first pull with a range: not limited, gives the account a last success
    let incremental = json!({"kind":"incremental"});

    let (status, first) = sync(&app, &who, incremental.clone()).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    finished(&app, &who, first["id"].as_str().unwrap()).await;
    assert_eq!(job_count(&pool, &who).await, 2);

    // Inside the window: the latest job comes back, no new job, no error.
    let (status, again) = sync(&app, &who, incremental.clone()).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(again["id"], first["id"]);
    assert_eq!(job_count(&pool, &who).await, 2);

    // Backfill ignores the limit.
    let (_, filled) = sync(&app, &who, range(-5)).await;
    assert_ne!(filled["id"], first["id"]);
    finished(&app, &who, filled["id"].as_str().unwrap()).await;
    assert_eq!(job_count(&pool, &who).await, 3);

    // After the window a new incremental job starts.
    sqlx::query("UPDATE garmin_connections SET last_mcp_sync_at=now()-interval '6 minutes' WHERE owner_id=$1")
        .bind(&who.id)
        .execute(&pool)
        .await
        .unwrap();
    let (_, later) = sync(&app, &who, incremental).await;
    assert_ne!(later["id"], filled["id"]);
    finished(&app, &who, later["id"].as_str().unwrap()).await;
    assert_eq!(job_count(&pool, &who).await, 4);
}
