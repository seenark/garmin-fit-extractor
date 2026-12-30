use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use garmin_fit_extractor_api::{
    app::{AppState, Services, router_with},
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

async fn app(map_tiles: Option<PathBuf>) -> (axum::Router, PgPool) {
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
    let app = router_with(
        AppState {
            db: pool.clone(),
            auth: Arc::new(AuthState::new(None)),
            app_origin: None,
        },
        PathBuf::from("nonexistent-test-static"),
        Services {
            map_tiles,
            ..Default::default()
        },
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
    .bind(format!("runs-summary:{id}"))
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

/// Seeds a published run on `start` (RFC 3339 UTC) with the versions of a build that predates the
/// projection, so the icon backfill computes it. The decoded archive holds `route` (latitude,
/// longitude) degrees; the normalized one holds 1 Hz samples with the given altitudes.
async fn seed(
    pool: &PgPool,
    who: &Runner,
    start: &str,
    route: &[(f64, f64)],
    altitudes: &[Option<f64>],
) -> String {
    let activity = Uuid::new_v4().to_string();
    let source = Uuid::new_v4().to_string();
    let owner = who.id.to_string();
    let digest = Sha256::digest(activity.as_bytes()).to_vec();
    let mut old_versions = store::versions();
    old_versions.as_object_mut().unwrap().remove("iconRoute");
    sqlx::query("INSERT INTO runs_sources(id,owner_id,sha256,size_bytes,bytes,integrity) VALUES($1,$2,$3,1,'\\x00','verified')")
        .bind(&source).bind(&owner).bind(&digest).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO runs_activities(id,owner_id,source_id,session_index,start_time,end_time,start_order,end_order,summary,observation_group_id,observation_fingerprint,desired_versions,processing_status) VALUES($1,$2,$3,0,$6,$6,$6::timestamptz,$6::timestamptz,$7::jsonb,$1,$4,$5::jsonb,'ready')")
        .bind(&activity).bind(&owner).bind(&source).bind(&digest).bind(old_versions.to_string()).bind(start)
        .bind(json!({"distanceMeters":5400.0,"timerTimeSeconds":1800.0}).to_string())
        .execute(pool).await.unwrap();
    let semicircles = |degrees: f64| (degrees * 2_147_483_648.0 / 180.0).round() as i64;
    let position = |number: u64, degrees: f64| json!({"fieldNumber":number,"rawValue":semicircles(degrees),"validity":"valid","role":"native","developerIdentity":null});
    let decoded = json!({"messages":route.iter().map(|(lat, lon)| {
        json!({"globalMessageNumber":20,"fields":[position(0,*lat),position(1,*lon)]})
    }).collect::<Vec<_>>()})
    .to_string();
    let normalized = json!({"schemaVersion":"2.0.0","samples":altitudes.iter().enumerate().map(|(t, altitude)| {
        json!({"index":t,"elapsedSeconds":t as f64,"altitudeMeters":altitude,"distanceMeters":t as f64*3.0})
    }).collect::<Vec<_>>(),"laps":[],"timerEvents":[],"warnings":[],"deviceReportedThresholds":null})
    .to_string();
    let document = |text: &str| json!({"byteLength":text.len(),"sha256":format!("{:x}",Sha256::digest(text.as_bytes())),"chunkCount":text.len().div_ceil(65536)});
    let mut revisions = Vec::new();
    for stage in ["decoded", "normalized", "analysis"] {
        let revision = Uuid::new_v4().to_string();
        let stored = match stage {
            "decoded" => Some(&decoded),
            "normalized" => Some(&normalized),
            _ => None,
        };
        let payload = match stored {
            Some(text) => json!({"schemaVersion":"2.0.0","documents":{"archive":document(text)}}),
            None => json!({"schemaVersion":"2.0.0"}),
        };
        sqlx::query("INSERT INTO runs_revisions(id,owner_id,activity_id,stage,generation,versions,input_revision_ids,payload,legacy_projection,validation) VALUES($1,$2,$3,$4,1,'{}','[]',$5::jsonb,$6::jsonb,'{}')")
            .bind(&revision).bind(&owner).bind(&activity).bind(stage)
            .bind(payload.to_string()).bind((stage == "normalized").then_some("{}")).execute(pool).await.unwrap();
        if let Some(text) = stored {
            for (position, chunk) in text.as_bytes().chunks(65536).enumerate() {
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

/// Runs the projection backfill for every queued job of this runner.
async fn backfill(pool: &PgPool, who: &Runner) {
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

fn loop_route() -> Vec<(f64, f64)> {
    (0..400)
        .map(|i| {
            let t = i as f64 / 399.0 * std::f64::consts::TAU;
            (13.7 + 0.004 * t.sin(), 100.5 + 0.01 * t.cos())
        })
        .collect()
}

fn altitudes() -> Vec<Option<f64>> {
    // Climbs 3 + 4 + 2.5, a missing reading in the middle, and a descent.
    [100.0, 103.0, 101.0, 105.0, 0.0, 107.5, 90.0]
        .iter()
        .enumerate()
        .map(|(i, v)| (i != 4).then_some(*v))
        .collect()
}

async fn summary(app: &axum::Router, who: &Runner, query: &str) -> (StatusCode, Value) {
    send(
        app,
        "GET",
        &format!("/api/v2/runs/summary{query}"),
        who,
        None,
    )
    .await
}

fn ids(body: &Value) -> Vec<&str> {
    body["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["id"].as_str().unwrap())
        .collect()
}

#[tokio::test]
async fn summary_range_is_validated() {
    let (app, pool) = app(None).await;
    let who = runner(&pool).await;
    for query in [
        "",
        "?from=2026-01-01",
        "?to=2026-01-01",
        "?from=2026-13-01&to=2026-01-01",
        "?from=nope&to=2026-01-01",
        "?from=2026-01-02&to=2026-01-01",
        "?from=2026-01-01&to=2027-01-02",
    ] {
        let (status, body) = summary(&app, &who, query).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{query}: {body}");
        assert_eq!(body["error"]["code"], "INVALID_SUMMARY_RANGE", "{query}");
    }
    let (status, body) = summary(&app, &who, "?from=2026-01-01&to=2027-01-01").await;
    assert_eq!(status, StatusCode::OK, "366 days inclusive: {body}");
    let (status, body) = summary(&app, &who, "?from=2026-01-01&to=2026-01-01").await;
    assert_eq!((status, body["items"].clone()), (StatusCode::OK, json!([])));
    let anonymous = Runner {
        id: who.id,
        token: "nope".into(),
    };
    assert_eq!(
        summary(&app, &anonymous, "?from=2026-01-01&to=2026-01-01")
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn summary_rows_follow_the_range_owner_and_readiness_rules() {
    let (app, pool) = app(None).await;
    let (alice, bob) = (runner(&pool).await, runner(&pool).await);
    let route = loop_route();
    let before = seed(&pool, &alice, "2026-03-09T23:00:00Z", &route, &altitudes()).await;
    let first = seed(&pool, &alice, "2026-03-10T00:00:00Z", &route, &altitudes()).await;
    let later = seed(&pool, &alice, "2026-03-10T06:00:00Z", &[], &[]).await;
    let edge = seed(&pool, &alice, "2026-03-12T23:59:00Z", &route, &altitudes()).await;
    let shifted = seed(&pool, &alice, "2026-03-12T23:59:30Z", &route, &altitudes()).await;
    let after = seed(&pool, &alice, "2026-03-13T00:00:00Z", &route, &altitudes()).await;
    let tombstoned = seed(&pool, &alice, "2026-03-11T00:00:00Z", &route, &altitudes()).await;
    let unready = seed(&pool, &alice, "2026-03-11T01:00:00Z", &route, &altitudes()).await;
    let bobs = seed(&pool, &bob, "2026-03-11T00:00:00Z", &route, &altitudes()).await;
    // A shifted local clock moves a run across a date boundary: 23:59 UTC on the 12th is the 13th at UTC+7.
    sqlx::query("UPDATE runs_activities SET local_utc_offset_seconds=7*3600 WHERE id=$1")
        .bind(&shifted)
        .execute(&pool)
        .await
        .unwrap();
    let legacy = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO extractions(id,user_id,file_name,file_size_bytes,status,error_code,error_message,created_at) VALUES($1,$2,'old.fit',1,'failed','INVALID_FIT','Unsupported fixture','2026-01-01T00:00:00Z')")
        .bind(&legacy).bind(alice.id.to_string()).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO runs_legacy_summaries(id,owner_id,start_time,end_time,start_order,summary,processing_status) VALUES($1,$2,'2026-03-10T12:00:00Z','2026-03-10T12:30:00Z','2026-03-10T12:00:00Z',$3::jsonb,'ready')")
        .bind(&legacy).bind(alice.id.to_string()).bind(json!({"distanceMeters":8000.0,"timerTimeSeconds":2400.0}).to_string())
        .execute(&pool).await.unwrap();
    backfill(&pool, &alice).await;
    backfill(&pool, &bob).await;
    sqlx::query("INSERT INTO runs_tombstones(activity_id,owner_id) VALUES($1,$2)")
        .bind(&tombstoned)
        .bind(alice.id.to_string())
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE runs_activities SET processing_status='queued' WHERE id=$1")
        .bind(&unready)
        .execute(&pool)
        .await
        .unwrap();

    let (status, body) = summary(&app, &alice, "?from=2026-03-10&to=2026-03-12").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        (body["from"].as_str(), body["to"].as_str()),
        (Some("2026-03-10"), Some("2026-03-12"))
    );
    // `edge` sits on the inclusive upper bound; `shifted` is the 13th on its local clock; `before` and `after` are outside.
    assert_eq!(
        ids(&body),
        [
            first.as_str(),
            later.as_str(),
            legacy.as_str(),
            edge.as_str()
        ]
    );
    let text = body.to_string();
    for hidden in [&before, &after, &tombstoned, &unready, &bobs, &shifted] {
        assert!(
            !text.contains(hidden.as_str()),
            "{hidden} must not be listed"
        );
    }
    let lowered = text.to_lowercase();
    assert!(!lowered.contains("latitude") && !lowered.contains("longitude"));
    let items = body["items"].as_array().unwrap();
    assert_eq!(items[0]["localDate"], "2026-03-10");
    assert_eq!(items[0]["legacy"], false);
    assert_eq!(items[0]["distanceMeters"], 5400.0);
    assert_eq!(items[0]["timerTimeSeconds"], 1800.0);
    assert_eq!(items[0]["elevationGainMeters"], 9.5);
    assert!(items[0]["routeShape"]["points"].as_array().unwrap().len() >= 2);
    assert!(items[0]["runType"].is_null());
    // Tiles are not configured in this app, so GPS inside coverage is still unavailable.
    assert_eq!(
        items[0]["mapFrame"],
        json!({"status":"unavailable","reason":"tiles_unavailable"})
    );
    // A run without GPS or altitude.
    assert_eq!(items[1]["elevationGainMeters"], Value::Null);
    assert_eq!(items[1]["routeShape"], Value::Null);
    assert_eq!(
        items[1]["mapFrame"],
        json!({"status":"unavailable","reason":"no_gps"})
    );
    // Legacy summary: dated by UTC start, no derived fields.
    assert_eq!(items[2]["legacy"], true);
    assert_eq!(items[2]["localDate"], "2026-03-10");
    assert_eq!(items[2]["distanceMeters"], 8000.0);
    assert_eq!(items[2]["elevationGainMeters"], Value::Null);
    assert_eq!(items[2]["runType"], Value::Null);
    assert_eq!(items[2]["routeShape"], Value::Null);
    assert_eq!(
        items[2]["mapFrame"],
        json!({"status":"unavailable","reason":"no_gps"})
    );

    // Inclusive bounds on both ends, ascending by local date then start order.
    let (_, wide) = summary(&app, &alice, "?from=2026-03-09&to=2026-03-13").await;
    assert_eq!(
        ids(&wide),
        [&before, &first, &later, &legacy, &edge, &shifted, &after].map(String::as_str)
    );
    let (_, bobs_view) = summary(&app, &bob, "?from=2026-03-10&to=2026-03-12").await;
    assert_eq!(ids(&bobs_view), [bobs.as_str()]);
}

#[tokio::test]
async fn summary_elevation_matches_the_run_page_series_for_imported_and_backfilled_runs() {
    let (app, pool) = app(None).await;
    let who = runner(&pool).await;
    let imported = import(&pool, &who, include_bytes!("fixtures/runs/garmin_run.fit")).await;
    // 1800 samples: the run page downsamples the series, and the summary must follow that series.
    let wavy: Vec<Option<f64>> = (0..1800)
        .map(|t| Some(100.0 + (t % 11) as f64 * 0.7 + (t / 300) as f64))
        .collect();
    let backfilled = seed(&pool, &who, "2026-03-10T00:00:00Z", &[], &wavy).await;
    backfill(&pool, &who).await;
    // The range is capped at 366 days, so centre it on the imported run's own date.
    let imported_day: String =
        sqlx::query_scalar("SELECT local_date::text FROM runs_activities WHERE id=$1")
            .bind(&imported)
            .fetch_one(&pool)
            .await
            .unwrap();
    let (status, body) = summary(
        &app,
        &who,
        &format!("?from={imported_day}&to={imported_day}"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (_, seeded) = summary(&app, &who, "?from=2026-03-10&to=2026-03-10").await;
    let items = [
        body["items"].as_array().unwrap().clone(),
        seeded["items"].as_array().unwrap().clone(),
    ]
    .concat();
    let body = json!({ "items": items });
    for id in [&imported, &backfilled] {
        let (status, detail) = send(&app, "GET", &format!("/api/v2/runs/{id}"), &who, None).await;
        assert_eq!(status, StatusCode::OK);
        // The run page's rule (apps/web/src/lib/run-detail.ts elevationGain), over the detail series.
        let (mut gain, mut seen) = (0.0_f64, false);
        for line in detail["view"]["series"]["lines"].as_array().unwrap() {
            let mut previous: Option<f64> = None;
            for point in line.as_array().unwrap() {
                let Some(altitude) = point["altitudeMeters"].as_f64() else {
                    continue;
                };
                seen = true;
                if previous.is_some_and(|p| altitude > p) {
                    gain += altitude - previous.unwrap();
                }
                previous = Some(altitude);
            }
        }
        let row = body["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == id.as_str())
            .unwrap();
        let expected = if seen { json!(gain) } else { Value::Null };
        assert_eq!(row["elevationGainMeters"], expected, "{id}");
        assert_eq!(row["routeShape"], detail["routeShape"], "{id}");
    }
    let row = body["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["id"] == backfilled.as_str())
        .unwrap();
    assert!(row["elevationGainMeters"].as_f64().unwrap() > 0.0);
}

#[tokio::test]
async fn summary_run_type_is_the_activitys_own_else_the_matched_workout() {
    let (app, pool) = app(None).await;
    let who = runner(&pool).await;
    let owner = who.id.to_string();
    let (own, planned, none) = (
        seed(&pool, &who, "2026-03-10T00:00:00Z", &[], &[]).await,
        seed(&pool, &who, "2026-03-11T00:00:00Z", &[], &[]).await,
        seed(&pool, &who, "2026-03-12T00:00:00Z", &[], &[]).await,
    );
    let type_id = |name: &'static str| {
        let pool = pool.clone();
        let owner = owner.clone();
        async move {
            sqlx::query_scalar::<_, String>(
                "SELECT id FROM run_types WHERE owner_id=$1 AND name=$2",
            )
            .bind(owner)
            .bind(name)
            .fetch_one(&pool)
            .await
            .unwrap()
        }
    };
    let (tempo, easy) = (type_id("Tempo").await, type_id("Easy").await);
    sqlx::query("UPDATE runs_activities SET run_type_id=$2, run_type_source='user' WHERE id=$1")
        .bind(&own)
        .bind(&tempo)
        .execute(&pool)
        .await
        .unwrap();
    for (activity, run_type) in [(&own, &easy), (&planned, &easy)] {
        sqlx::query("INSERT INTO planned_workouts(id,owner_id,date,kind,title,author,run_type_id,matched_run_activity_id,match_source) VALUES($1,$2,'2026-03-10','Run','Plan','User',$3,$4,'Manual')")
            .bind(Uuid::new_v4().to_string()).bind(&owner).bind(run_type).bind(activity).execute(&pool).await.unwrap();
    }
    let (_, body) = summary(&app, &who, "?from=2026-03-10&to=2026-03-12").await;
    let name = |i: usize| body["items"][i]["runType"]["name"].clone();
    assert_eq!(ids(&body), [own.as_str(), planned.as_str(), none.as_str()]);
    assert_eq!(name(0), "Tempo", "own beats the matched workout's type");
    assert_eq!(name(1), "Easy", "matched workout supplies it otherwise");
    assert_eq!(body["items"][2]["runType"], Value::Null);
    let shape = body["items"][0]["runType"].as_object().unwrap();
    for key in ["id", "name", "color", "pattern"] {
        assert!(shape[key].is_string(), "{key}");
    }
}

#[tokio::test]
async fn summary_map_frame_reports_why_a_map_is_unavailable() {
    let tiles = std::env::temp_dir().join(format!("summary-{}.pmtiles", Uuid::new_v4()));
    std::fs::write(&tiles, b"pmtiles").unwrap();
    let (app, pool) = app(Some(tiles.clone())).await;
    let who = runner(&pool).await;
    let inside = seed(&pool, &who, "2026-03-10T00:00:00Z", &loop_route(), &[]).await;
    let outside_route: Vec<(f64, f64)> = loop_route()
        .iter()
        .map(|(la, lo)| (la + 27.0, lo - 200.0))
        .collect();
    let outside = seed(&pool, &who, "2026-03-11T00:00:00Z", &outside_route, &[]).await;
    let no_gps = seed(&pool, &who, "2026-03-12T00:00:00Z", &[], &[]).await;
    backfill(&pool, &who).await;
    let (_, body) = summary(&app, &who, "?from=2026-03-10&to=2026-03-12").await;
    assert_eq!(
        ids(&body),
        [inside.as_str(), outside.as_str(), no_gps.as_str()]
    );
    let frame = &body["items"][0]["mapFrame"];
    assert_eq!(frame["status"], "available");
    assert_eq!(frame["tilesUrl"], "/map/tiles.pmtiles");
    let (north, south) = (
        frame["frame"]["north"].as_f64().unwrap(),
        frame["frame"]["south"].as_f64().unwrap(),
    );
    assert!(north > south && (south..=north).contains(&13.7));
    assert_eq!(
        body["items"][1]["mapFrame"],
        json!({"status":"unavailable","reason":"outside_coverage"})
    );
    assert_eq!(
        body["items"][2]["mapFrame"],
        json!({"status":"unavailable","reason":"no_gps"})
    );
    // The frame equals the dedicated map-frame endpoint's.
    let (_, single) = send(
        &app,
        "GET",
        &format!("/api/v2/runs/{inside}/map-frame"),
        &who,
        None,
    )
    .await;
    assert_eq!(single["frame"], frame["frame"]);
    std::fs::remove_file(tiles).ok();
}

#[tokio::test]
async fn summary_rows_list_their_shoe_usages_with_resolved_distances() {
    let (app, pool) = app(None).await;
    let who = runner(&pool).await;
    let owner = who.id.to_string();
    let (whole, split, bare) = (
        seed(&pool, &who, "2026-03-10T00:00:00Z", &[], &[]).await,
        seed(&pool, &who, "2026-03-11T00:00:00Z", &[], &[]).await,
        seed(&pool, &who, "2026-03-12T00:00:00Z", &[], &[]).await,
    );
    let shoe = |name: &'static str| {
        let (pool, owner) = (pool.clone(), owner.clone());
        async move {
            let id = Uuid::new_v4().to_string();
            sqlx::query("INSERT INTO shoes(id,owner_id,brand,model) VALUES($1,$2,'Brand',$3)")
                .bind(&id)
                .bind(&owner)
                .bind(name)
                .execute(&pool)
                .await
                .unwrap();
            id
        }
    };
    let (a, b) = (shoe("A").await, shoe("B").await);
    for (activity, shoe_id, meters) in [
        (&whole, &a, None),
        (&split, &a, Some(3000.0)),
        (&split, &b, Some(2400.0)),
    ] {
        sqlx::query("INSERT INTO shoe_usages(owner_id,activity_id,shoe_id,distance_meters,source) VALUES($1,$2,$3,$4,'Manual')")
            .bind(&owner).bind(activity).bind(shoe_id).bind(meters).execute(&pool).await.unwrap();
    }
    let (status, body) = summary(&app, &who, "?from=2026-03-10&to=2026-03-12").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let by_id = |id: &str| {
        body["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == id)
            .unwrap()["shoes"]
            .clone()
    };
    // A whole-activity usage follows the run's own distance; fixed usages keep theirs.
    assert_eq!(by_id(&whole), json!([{"id":a,"distanceMeters":5400.0}]));
    let mut pair = by_id(&split).as_array().unwrap().clone();
    pair.sort_by_key(|p| p["distanceMeters"].as_f64().unwrap() as i64);
    assert_eq!(
        pair,
        [
            json!({"id":b,"distanceMeters":2400.0}),
            json!({"id":a,"distanceMeters":3000.0})
        ]
    );
    assert_eq!(by_id(&bare), json!([]));
}

#[tokio::test]
async fn years_lists_each_year_with_counted_runs_newest_first_for_the_owner_only() {
    let (app, pool) = app(None).await;
    let (alice, bob) = (runner(&pool).await, runner(&pool).await);
    seed(&pool, &alice, "2024-05-05T06:00:00Z", &[], &[]).await;
    seed(&pool, &alice, "2024-06-05T06:00:00Z", &[], &[]).await;
    seed(&pool, &alice, "2026-03-10T06:00:00Z", &[], &[]).await;
    let deleted = seed(&pool, &alice, "2025-03-10T06:00:00Z", &[], &[]).await;
    let unready = seed(&pool, &alice, "2022-03-10T06:00:00Z", &[], &[]).await;
    seed(&pool, &bob, "2021-03-10T06:00:00Z", &[], &[]).await;
    let legacy = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO extractions(id,user_id,file_name,file_size_bytes,status,error_code,error_message,created_at) VALUES($1,$2,'old.fit',1,'failed','INVALID_FIT','Unsupported fixture','2020-01-01T00:00:00Z')")
        .bind(&legacy).bind(alice.id.to_string()).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO runs_legacy_summaries(id,owner_id,start_time,end_time,start_order,summary,processing_status) VALUES($1,$2,'2023-03-10T12:00:00Z','2023-03-10T12:30:00Z','2023-03-10T12:00:00Z',$3::jsonb,'ready')")
        .bind(&legacy).bind(alice.id.to_string()).bind(json!({"distanceMeters":8000.0,"timerTimeSeconds":2400.0}).to_string())
        .execute(&pool).await.unwrap();
    backfill(&pool, &alice).await;
    sqlx::query("INSERT INTO runs_tombstones(activity_id,owner_id) VALUES($1,$2)")
        .bind(&deleted)
        .bind(alice.id.to_string())
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE runs_activities SET processing_status='queued' WHERE id=$1")
        .bind(&unready)
        .execute(&pool)
        .await
        .unwrap();

    let (status, body) = send(&app, "GET", "/api/v2/runs/years", &alice, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    // 2025 holds only a deleted run and 2022 only an unready one; the legacy summary counts for 2023; Bob's 2021 is not Alice's.
    assert_eq!(body, json!({"years":[2026,2024,2023]}));

    let (_, bobs) = send(&app, "GET", "/api/v2/runs/years", &bob, None).await;
    assert_eq!(bobs, json!({"years":[2021]}));
}
