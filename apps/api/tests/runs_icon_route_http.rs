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
use sha2::{Digest, Sha256};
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
    .bind(format!("runs-icon:{id}"))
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

/// Imports a fixture through the real import + worker path; returns the activity id.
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

/// Seeds a published run whose decoded archive holds `route` (latitude, longitude) degrees, with
/// the versions of a build that predates the icon route.
async fn seed_published(pool: &PgPool, who: &Runner, route: &[(f64, f64)]) -> String {
    let activity = Uuid::new_v4().to_string();
    let source = Uuid::new_v4().to_string();
    let owner = who.id.to_string();
    let digest = Sha256::digest(activity.as_bytes()).to_vec();
    let mut old_versions = store::versions();
    old_versions.as_object_mut().unwrap().remove("iconRoute");
    sqlx::query("INSERT INTO runs_sources(id,owner_id,sha256,size_bytes,bytes,integrity) VALUES($1,$2,$3,1,'\\x00','verified')")
        .bind(&source).bind(&owner).bind(&digest).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO runs_activities(id,owner_id,source_id,session_index,start_time,end_time,start_order,end_order,summary,observation_group_id,observation_fingerprint,desired_versions,processing_status) VALUES($1,$2,$3,0,'2026-01-01T00:00:00Z','2026-01-01T00:30:00Z','2026-01-01T00:00:00Z','2026-01-01T00:30:00Z','{}'::jsonb,$1,$4,$5::jsonb,'ready')")
        .bind(&activity).bind(&owner).bind(&source).bind(&digest).bind(old_versions.to_string()).execute(pool).await.unwrap();
    let semicircles = |degrees: f64| (degrees * 2_147_483_648.0 / 180.0).round() as i64;
    let position = |number: u64, degrees: f64| json!({"fieldNumber":number,"rawValue":semicircles(degrees),"validity":"valid","role":"native","developerIdentity":null});
    let decoded = json!({"messages":route.iter().map(|(lat, lon)| {
        json!({"globalMessageNumber":20,"fields":[position(0,*lat),position(1,*lon)]})
    }).collect::<Vec<_>>()})
    .to_string();
    // Placeholder stored documents for the normalized and analysis revisions: the icon job reads
    // only the decoded one.
    let mut revisions = Vec::new();
    for stage in ["decoded", "normalized", "analysis"] {
        let revision = Uuid::new_v4().to_string();
        let payload = if stage == "decoded" {
            json!({"schemaVersion":"2.0.0","documents":{"archive":{"byteLength":decoded.len(),"sha256":format!("{:x}",Sha256::digest(decoded.as_bytes())),"chunkCount":decoded.len().div_ceil(65536)}}})
        } else {
            json!({"schemaVersion":"2.0.0"})
        };
        sqlx::query("INSERT INTO runs_revisions(id,owner_id,activity_id,stage,generation,versions,input_revision_ids,payload,legacy_projection,validation) VALUES($1,$2,$3,$4,1,'{}','[]',$5::jsonb,$6::jsonb,'{}')")
            .bind(&revision).bind(&owner).bind(&activity).bind(stage)
            .bind(payload.to_string()).bind((stage == "normalized").then_some("{}")).execute(pool).await.unwrap();
        if stage == "decoded" {
            for (position, chunk) in decoded.as_bytes().chunks(65536).enumerate() {
                sqlx::query("INSERT INTO runs_revision_chunks(revision_id,owner_id,document,position,payload) VALUES($1,$2,'archive',$3,$4)")
                    .bind(&revision).bind(&owner).bind(position as i64).bind(chunk).execute(pool).await.unwrap();
            }
        }
        revisions.push(revision);
    }
    let manifest = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO runs_manifests(id,owner_id,activity_id,decoded_revision_id,normalized_revision_id,analysis_revision_id,generation,versions) VALUES($1,$2,$3,$4,$5,$6,1,$7::jsonb)")
        .bind(&manifest).bind(&owner).bind(&activity)
        .bind(&revisions[0]).bind(&revisions[1]).bind(&revisions[2])
        .bind(json!({"observationRule":"exact-stream-v2"}).to_string()).execute(pool).await.unwrap();
    sqlx::query("UPDATE runs_activities SET current_manifest_id=$1 WHERE id=$2")
        .bind(&manifest)
        .bind(&activity)
        .execute(pool)
        .await
        .unwrap();
    activity
}

/// Queues the backfill for this runner's runs and drains the worker.
async fn backfill(pool: &PgPool, who: &Runner) {
    // Only this runner's runs are scanned in this file's assertions, but the scan is global.
    jobs::scan_versions(pool).await.unwrap();
    for _ in 0..200 {
        let pending: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM runs_jobs WHERE owner_id=$1 AND status IN ('queued','processing')")
            .bind(who.id.to_string()).fetch_one(pool).await.unwrap();
        if pending == 0 {
            return;
        }
        jobs::run_once(pool).await.unwrap();
    }
    panic!("jobs did not drain");
}

async fn icon_of(app: &axum::Router, who: &Runner, id: &str) -> Value {
    let (status, page) = send(app, "GET", "/api/v2/runs?limit=50", who, None).await;
    assert_eq!(status, StatusCode::OK, "{page}");
    let item = page["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["id"] == id)
        .unwrap_or_else(|| panic!("{id} missing from {page}"));
    assert!(
        item.get("iconRoute").is_some(),
        "iconRoute key present: {item}"
    );
    item["iconRoute"].clone()
}

fn loop_route() -> Vec<(f64, f64)> {
    (0..2000)
        .map(|i| {
            let t = i as f64 / 1999.0 * std::f64::consts::TAU;
            (
                13.7 + 0.004 * t.sin() + 0.0003 * (40.0 * t).sin(),
                100.5 + 0.01 * t.cos(),
            )
        })
        .collect()
}

#[tokio::test]
async fn backfill_gives_old_runs_a_stable_coordinate_free_icon_route_and_reruns_change_nothing() {
    let (app, pool) = app().await;
    let (alice, bob) = (runner(&pool).await, runner(&pool).await);
    let with_gps = seed_published(&pool, &alice, &loop_route()).await;
    let without_gps = seed_published(&pool, &alice, &[]).await;
    let bobs = seed_published(&pool, &bob, &loop_route()).await;
    assert!(
        icon_of(&app, &alice, &with_gps).await.is_null(),
        "before backfill"
    );

    backfill(&pool, &alice).await;
    backfill(&pool, &bob).await;

    let icon = icon_of(&app, &alice, &with_gps).await;
    let points = icon.as_array().unwrap();
    assert_eq!(points.len(), 32);
    let axis = |i: usize| {
        points
            .iter()
            .map(|p| p[i].as_f64().unwrap())
            .collect::<Vec<_>>()
    };
    let (xs, ys) = (axis(0), axis(1));
    assert!(xs.iter().chain(&ys).all(|v| (0.0..=1.0).contains(v)));
    let span = |v: &[f64]| {
        v.iter().cloned().fold(f64::MIN, f64::max) - v.iter().cloned().fold(f64::MAX, f64::min)
    };
    // The loop is wider than tall: x fills the square, y keeps the aspect ratio.
    assert_eq!(span(&xs), 1.0);
    assert!(span(&ys) < 0.6);
    assert!(
        icon_of(&app, &alice, &without_gps).await.is_null(),
        "no GPS stays null"
    );

    let (_, page) = send(&app, "GET", "/api/v2/runs?limit=50", &alice, None).await;
    let body = page.to_string().to_lowercase();
    assert!(!body.contains("latitude") && !body.contains("longitude"));

    // Idempotent: a second pass queues nothing and keeps every value.
    let jobs_before: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM runs_jobs WHERE owner_id=$1 AND stage='icon'")
            .bind(alice.id.to_string())
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(jobs_before, 2);
    backfill(&pool, &alice).await;
    let jobs_after: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM runs_jobs WHERE owner_id=$1 AND stage='icon'")
            .bind(alice.id.to_string())
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(jobs_after, jobs_before);
    assert_eq!(icon_of(&app, &alice, &with_gps).await, icon);
    let status: String =
        sqlx::query_scalar("SELECT processing_status FROM runs_activities WHERE id=$1")
            .bind(&with_gps)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(status, "ready");

    // Owner scoping: the other runner sees only their own run and cannot read Alice's.
    let (_, page) = send(&app, "GET", "/api/v2/runs?limit=50", &bob, None).await;
    let ids: Vec<&str> = page["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, [bobs.as_str()]);
    assert!(!page.to_string().contains(&with_gps));
    assert_eq!(
        icon_of(&app, &bob, &bobs).await.as_array().unwrap().len(),
        32
    );
}

#[tokio::test]
async fn processed_treadmill_run_has_a_null_icon_route_and_is_current() {
    let (app, pool) = app().await;
    let who = runner(&pool).await;
    let id = import(
        &pool,
        &who,
        include_bytes!("fixtures/runs/garmin_treadmill.fit"),
    )
    .await;
    assert!(icon_of(&app, &who, &id).await.is_null());
    let versions: Value =
        sqlx::query_scalar("SELECT desired_versions FROM runs_activities WHERE id=$1")
            .bind(&id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        versions,
        store::versions(),
        "processing publishes under the current versions, so no backfill job follows"
    );
    let (queued,): (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM runs_jobs WHERE activity_id=$1 AND stage='icon'")
            .bind(&id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(queued, 0);
}
