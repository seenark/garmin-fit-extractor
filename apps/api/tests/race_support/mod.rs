//! Shared setup of the race HTTP tests: the real router, signed-in runners and seeded runs.
#![allow(dead_code)] // Each test binary uses its own part of this.

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use garmin_fit_extractor_api::{
    app::{AppState, Services, router, router_with},
    auth::{AuthState, TEST_ACCOUNT_ID, hash_token},
    db,
    races::files::{Limits, RaceFiles},
    runs::{route_shape, store},
};
use object_store::memory::InMemory;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use std::{path::PathBuf, sync::Arc};
use tower::ServiceExt;
use uuid::Uuid;

pub struct Runner {
    pub id: Uuid,
    pub token: String,
}
impl Runner {
    pub fn email(&self) -> String {
        format!("{}@example.test", self.id)
    }
}

async fn database() -> (AppState, PgPool) {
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
    let state = AppState {
        db: pool.clone(),
        auth: Arc::new(AuthState::new(None)),
        app_origin: None,
    };
    (state, pool)
}

fn no_static() -> PathBuf {
    PathBuf::from("nonexistent-test-static")
}

/// The app without a file store.
pub async fn app() -> (Router, PgPool) {
    let (state, pool) = database().await;
    (router(state, no_static()), pool)
}

/// The app keeping race files in memory.
pub async fn app_with_store() -> (Router, PgPool, Arc<InMemory>) {
    let (state, pool) = database().await;
    let memory = Arc::new(InMemory::new());
    let services = Services {
        race_files: RaceFiles::new(memory.clone(), Limits::default()),
        ..Default::default()
    };
    (router_with(state, no_static(), services), pool, memory)
}

/// The app serving map tiles from `tiles`.
pub async fn app_with_tiles(tiles: PathBuf) -> (Router, PgPool) {
    let (state, pool) = database().await;
    let services = Services {
        map_tiles: Some(tiles),
        ..Default::default()
    };
    (router_with(state, no_static(), services), pool)
}

/// An Approved runner on the current Privacy Policy, signed in.
pub async fn runner(pool: &PgPool) -> Runner {
    let id = Uuid::new_v4();
    let token = Uuid::new_v4().to_string();
    let who = Runner { id, token };
    sqlx::query(
        "INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,$2,$3,$4,$4,'Approved')",
    )
    .bind(id.to_string())
    .bind(format!("race:{id}"))
    .bind(who.email())
    .bind(db::created_at_now())
    .execute(pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&who.token))
        .bind(id.to_string())
        .bind(db::created_at_now())
        .execute(pool)
        .await
        .unwrap();
    who
}

pub async fn send(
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

/// A published run on `date` of `meters` and `timer_seconds`, whose stored route starts at `start`
/// (none: no GPS), with no Run Type yet.
pub async fn seed_run(
    pool: &PgPool,
    who: &Runner,
    date: &str,
    start: Option<(f64, f64)>,
    meters: f64,
    timer_seconds: f64,
) -> String {
    let activity = Uuid::new_v4().to_string();
    let source = Uuid::new_v4().to_string();
    let owner = who.id.to_string();
    let digest = Sha256::digest(activity.as_bytes()).to_vec();
    let at = format!("{date}T00:00:00Z");
    let summary = json!({"distanceMeters": meters, "timerTimeSeconds": timer_seconds}).to_string();
    let projection = start.map(|(lat, lon)| {
        let (shape, frame) =
            route_shape::outline(&[(lat, lon), (lat + 0.003, lon + 0.003)]).unwrap();
        json!({"routeShape": shape, "frame": frame, "covered": true}).to_string()
    });
    sqlx::query("INSERT INTO runs_sources(id,owner_id,sha256,size_bytes,bytes,integrity) VALUES($1,$2,$3,1,'\\x00','verified')")
        .bind(&source).bind(&owner).bind(&digest).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO runs_activities(id,owner_id,source_id,session_index,start_time,end_time,start_order,end_order,summary,observation_group_id,observation_fingerprint,desired_versions,processing_status,summary_projection) VALUES($1,$2,$3,0,$5,$5,$5::timestamptz,$5::timestamptz,$8::jsonb,$1,$4,$6::jsonb,'ready',$7::jsonb)")
        .bind(&activity).bind(&owner).bind(&source).bind(&digest).bind(&at)
        .bind(store::versions().to_string()).bind(projection).bind(summary)
        .execute(pool).await.unwrap();
    // The smallest normalized archive the run detail can read.
    let archive = b"{}";
    let normalized = json!({"schemaVersion": "2.0.0", "documents": {"archive": {
        "byteLength": archive.len(), "chunkCount": 1, "sha256": format!("{:x}", Sha256::digest(archive))
    }}});
    let mut revisions = Vec::new();
    for stage in ["decoded", "normalized", "analysis"] {
        let revision = Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO runs_revisions(id,owner_id,activity_id,stage,generation,versions,input_revision_ids,payload,legacy_projection,validation) VALUES($1,$2,$3,$4,1,'{}','[]',$6::jsonb,$5::jsonb,'{}')")
            .bind(&revision).bind(&owner).bind(&activity).bind(stage)
            .bind((stage == "normalized").then_some("{}"))
            .bind(normalized.to_string())
            .execute(pool).await.unwrap();
        if stage == "normalized" {
            sqlx::query("INSERT INTO runs_revision_chunks(revision_id,owner_id,document,position,payload) VALUES($1,$2,'archive',0,$3)")
                .bind(&revision).bind(&owner).bind(&archive[..]).execute(pool).await.unwrap();
        }
        revisions.push(revision);
    }
    let manifest = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO runs_manifests(id,owner_id,activity_id,decoded_revision_id,normalized_revision_id,analysis_revision_id,generation,versions) VALUES($1,$2,$3,$4,$5,$6,1,'{}')")
        .bind(&manifest).bind(&owner).bind(&activity)
        .bind(&revisions[0]).bind(&revisions[1]).bind(&revisions[2])
        .execute(pool).await.unwrap();
    sqlx::query("UPDATE runs_activities SET current_manifest_id=$1 WHERE id=$2")
        .bind(&manifest)
        .bind(&activity)
        .execute(pool)
        .await
        .unwrap();
    activity
}

/// The Test Account as `test-account` creates it (the binary's tests share this database), with a session of its own.
pub async fn test_account(pool: &PgPool) -> Runner {
    let who = Runner {
        id: TEST_ACCOUNT_ID,
        token: Uuid::new_v4().to_string(),
    };
    sqlx::query("INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,'test-account','test-account@runners-garage.test',$2,$2,'Approved') ON CONFLICT DO NOTHING")
        .bind(who.id.to_string())
        .bind(db::created_at_now())
        .execute(pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&who.token))
        .bind(who.id.to_string())
        .bind(db::created_at_now())
        .execute(pool)
        .await
        .unwrap();
    who
}

/// Deletes a run. Its owner's other seeded runs have no archive a worker could read, so the recompute this queues
/// is dropped: a later test binary shares the queue and would fail on it.
pub async fn delete_run(app: &Router, pool: &PgPool, who: &Runner, run: &str) {
    let (status, _) = send(app, "DELETE", &format!("/api/v2/runs/{run}"), who, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    sqlx::query("DELETE FROM runs_jobs WHERE owner_id=$1 AND status='queued'")
        .bind(who.id.to_string())
        .execute(pool)
        .await
        .unwrap();
}

/// Gives the run its owner's default "Race" Run Type.
pub async fn make_race(app: &Router, who: &Runner, run: &str) {
    let (status, types) = send(app, "GET", "/api/v2/run-types", who, None).await;
    assert_eq!(status, StatusCode::OK, "{types}");
    let race = types["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|kind| kind["name"] == "Race")
        .expect("the default Race Run Type")["id"]
        .clone();
    let path = format!("/api/v2/runs/{run}/run-type");
    let (status, body) = send(app, "PUT", &path, who, Some(json!({"runTypeId": race}))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

/// A start point well inside Thailand that other tests are unlikely to be near.
pub fn spot() -> (f64, f64) {
    let random = Uuid::new_v4().as_u128();
    let share = |shift: u32| f64::from((random >> shift) as u32) / f64::from(u32::MAX);
    (14.8 + 2.0 * share(0), 100.0 + 2.8 * share(80))
}

/// A new event in Chon Buri (TH-20) without a pin, on one day.
pub fn event_body(name: &str, date: &str, meters: &[i32]) -> Value {
    json!({
        "name": name,
        "firstDate": date,
        "lastDate": date,
        "province": "TH-20",
        "distances": meters.iter().map(|m| json!({"meters": m})).collect::<Vec<_>>(),
    })
}

pub async fn add_event(app: &Router, who: &Runner, body: Value) -> Value {
    let (status, event) = send(app, "POST", "/api/v2/race-events", who, Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{event}");
    event
}

pub async fn make_editor(pool: &PgPool, who: &Runner) {
    sqlx::query("UPDATE users SET race_editor=true WHERE id=$1")
        .bind(who.id.to_string())
        .execute(pool)
        .await
        .unwrap();
}
