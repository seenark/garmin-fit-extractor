use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use garmin_fit_extractor_api::{
    app::{AppState, Services, router_with},
    auth::{AuthState, hash_token},
    db,
    model::Analysis,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{io::Write, path::PathBuf, sync::Arc};
use tower::ServiceExt;
use uuid::Uuid;

async fn app() -> (axum::Router, PgPool, Uuid, String) {
    app_with_map_tiles(None).await
}

async fn app_with_map_tiles(map_tiles: Option<PathBuf>) -> (axum::Router, PgPool, Uuid, String) {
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
    let version: String = sqlx::query_scalar("SHOW server_version_num")
        .fetch_one(&verification)
        .await
        .unwrap();
    assert!((180000..190000).contains(&version.parse::<i32>().unwrap()));
    verification.close().await;
    let pool = db::connect(&url).await.unwrap();
    let owner = Uuid::new_v4();
    let token = Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,$2,$3,$4,$4,'Approved')",
    )
    .bind(owner.to_string())
    .bind(format!("runs-http:{owner}"))
    .bind(format!("{owner}@example.test"))
    .bind(db::created_at_now())
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&token)).bind(owner.to_string()).bind(db::created_at_now()).execute(&pool).await.unwrap();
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
    (app, pool, owner, token)
}

async fn send(
    app: &axum::Router,
    method: &str,
    path: &str,
    token: Option<&str>,
    payload: Option<Value>,
) -> (StatusCode, Value) {
    let mut request = Request::builder().method(method).uri(path);
    if let Some(token) = token {
        request = request.header(header::COOKIE, format!("garmin_fit_session={token}"));
    }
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

#[tokio::test]
async fn source_unavailable_legacy_stays_visible_but_cannot_reprocess_or_export() {
    let (app, pool, owner, token) = app().await;
    let mut analysis = Analysis::empty("private-upload-name.fit");
    analysis.activity.date = Some("2026-01-01T10:00:00Z".into());
    analysis.summary.distance.value = Some(5000.0);
    analysis.summary.duration.value = Some(1800.0);
    let legacy = db::insert_success(
        &pool,
        db::NewSuccess {
            user_id: owner,
            file_name: "private-upload-name.fit".into(),
            file_size_bytes: 0,
            activity_type: Some("running".into()),
            activity_date: analysis.activity.date.clone(),
            normalized_json: serde_json::to_string(&analysis).unwrap(),
            raw_json: "[]".into(),
        },
    )
    .await
    .unwrap();
    let path = format!("/api/v2/runs/{}", legacy.id);
    let (status, detail) = send(&app, "GET", &path, Some(&token), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(detail["id"], legacy.id.to_string());
    assert_eq!(detail["sourceUnavailable"], true);
    assert_eq!(detail["summary"]["distanceMeters"], 5000.0);
    assert!(detail["view"].is_null());
    assert!(detail["revisionId"].is_null());
    assert!(!detail.to_string().contains("private-upload-name"));
    let (status, error) = send(
        &app,
        "POST",
        &format!("{path}/reprocess"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["error"]["code"], "SOURCE_UNAVAILABLE");
    let (status, error) = send(
        &app,
        "POST",
        "/api/v2/runs/exports",
        Some(&token),
        Some(json!({"activityIds":[legacy.id],"mode":"full"})),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["code"], "LEGACY_EXPORT_UNSUPPORTED");
    let (status, _) = send(&app, "GET", &path, None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = send(&app, "DELETE", &path, Some(&token), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = send(&app, "GET", &path, Some(&token), None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    sqlx::query("DELETE FROM users WHERE id=$1")
        .bind(owner.to_string())
        .execute(&pool)
        .await
        .unwrap();
}

async fn seed_run(pool: &PgPool, owner: Uuid, extensions: usize) -> Uuid {
    seed_run_with_route(pool, owner, extensions, &[]).await
}

/// `route` is the (latitude, longitude) degrees of each record in the decoded archive.
async fn seed_run_with_route(
    pool: &PgPool,
    owner: Uuid,
    extensions: usize,
    route: &[(f64, f64)],
) -> Uuid {
    use sha2::{Digest, Sha256};
    let activity = Uuid::new_v4();
    let source = Uuid::new_v4();
    let digest = Sha256::digest(activity.as_bytes()).to_vec();
    let samples: Vec<Value> = (0..1800)
        .map(|t| {
            let t = t as f64;
            json!({"index":t,"elapsedSeconds":t,"speedMps":3.0,"paceSecondsPerKm":333.0+t%37.0,
                "heartRateBpm":130.0+t%29.0,"powerWatts":250.0+t%13.0,"cadenceStepsPerMinute":null,
                "altitudeMeters":100.0+t%11.0,"distanceMeters":t*3.0,"timerRunning":null,
                "sourceReferences":{"heartRateBpm":{"messageIndex":t,"globalMessageNumber":20,"fieldNumber":3,"byteOffset":t*20.0,"byteLength":1}}})
        })
        .collect();
    let lap = |index: u32, start: f64, end: f64| {
        json!({"index":index,"startTime":null,"endTime":null,
        "startElapsedSeconds":start,"endElapsedSeconds":end,
        "summary":{"averageHeartRateBpm":140.0,"sourceReferences":{"x":1},"coverage":{"x":1}},"sourceReferences":{"x":1}})
    };
    // A 600-659 s timer pause inside otherwise continuous 1 Hz records.
    let archive = json!({
        "schemaVersion":"2.0.0","startTime":"2026-01-01T00:00:00Z","endTime":"2026-01-01T00:30:00Z",
        "samples":samples,"laps":[lap(0,0.0,900.0),lap(1,900.0,1800.0)],
        "timerEvents":[
            {"index":0,"elapsedSeconds":0.0,"event":0,"eventType":0,"sourceReferences":{"x":1}},
            {"index":1,"elapsedSeconds":600.0,"event":0,"eventType":4,"sourceReferences":{"x":1}},
            {"index":2,"elapsedSeconds":660.0,"event":0,"eventType":0,"sourceReferences":{"x":1}}],
        "extensions":(0..extensions).map(|i| json!({"name":format!("developer-field-{i}"),"value":"x".repeat(150)})).collect::<Vec<_>>(),
        "warnings":[],"deviceReportedThresholds":null
    })
    .to_string();
    let analysis = json!({"schemaVersion":"2.0.0","quality":{},"segments":[],"thresholds":{},"transformations":[],
        "heartRateZones":{"device":{"boundariesBpm":[120,136,151,166,181,202],"secondsPerBucket":[0,0,0,0,0,0,0]},"secondsAtBpm":[[140,100.0]]}});
    sqlx::query("INSERT INTO runs_sources(id,owner_id,sha256,size_bytes,bytes,integrity) VALUES($1,$2,$3,1,'\\x00','verified')")
        .bind(source.to_string()).bind(owner.to_string()).bind(&digest).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO runs_activities(id,owner_id,source_id,session_index,start_time,end_time,start_order,end_order,summary,observation_group_id,observation_fingerprint,desired_versions,processing_status) VALUES($1,$2,$3,0,'2026-01-01T00:00:00Z','2026-01-01T00:30:00Z','2026-01-01T00:00:00Z','2026-01-01T00:30:00Z',$4::jsonb,$1,$5,'{}','ready')")
        .bind(activity.to_string()).bind(owner.to_string()).bind(source.to_string())
        .bind(json!({"distanceMeters":5400.0,"averageHeartRateBpm":142.5}).to_string()).bind(&digest).execute(pool).await.unwrap();
    let semicircles = |degrees: f64| (degrees * 2_147_483_648.0 / 180.0).round() as i64;
    let position = |number: u64, degrees: f64| json!({"fieldNumber":number,"rawValue":semicircles(degrees),"validity":"valid","role":"native","developerIdentity":null});
    let decoded_archive = json!({"messages":route.iter().map(|(lat, lon)| {
        json!({"globalMessageNumber":20,"fields":[position(0,*lat),position(1,*lon)]})
    }).collect::<Vec<_>>()})
    .to_string();
    let document = |text: &str| {
        json!({"byteLength":text.len(),"sha256":format!("{:x}",Sha256::digest(text.as_bytes())),
            "chunkCount":text.len().div_ceil(65536)})
    };
    let mut revisions = Vec::new();
    for stage in ["decoded", "normalized", "analysis"] {
        let revision = Uuid::new_v4().to_string();
        let payload = match stage {
            "decoded" => {
                json!({"schemaVersion":"2.0.0","documents":{"archive":document(&decoded_archive)}})
            }
            "normalized" => {
                json!({"schemaVersion":"2.0.0","documents":{"archive":document(&archive)}})
            }
            _ => analysis.clone(),
        };
        sqlx::query("INSERT INTO runs_revisions(id,owner_id,activity_id,stage,generation,versions,input_revision_ids,payload,legacy_projection,validation) VALUES($1,$2,$3,$4,1,'{}','[]',$5::jsonb,$6::jsonb,'{}')")
            .bind(&revision).bind(owner.to_string()).bind(activity.to_string()).bind(stage)
            .bind(payload.to_string()).bind((stage == "normalized").then_some("{}")).execute(pool).await.unwrap();
        let stored = match stage {
            "decoded" => Some(&decoded_archive),
            "normalized" => Some(&archive),
            _ => None,
        };
        if let Some(stored) = stored {
            for (position, chunk) in stored.as_bytes().chunks(65536).enumerate() {
                sqlx::query("INSERT INTO runs_revision_chunks(revision_id,owner_id,document,position,payload) VALUES($1,$2,'archive',$3,$4)")
                    .bind(&revision).bind(owner.to_string()).bind(position as i64).bind(chunk).execute(pool).await.unwrap();
            }
        }
        revisions.push(revision);
    }
    let manifest = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO runs_manifests(id,owner_id,activity_id,decoded_revision_id,normalized_revision_id,analysis_revision_id,generation,versions) VALUES($1,$2,$3,$4,$5,$6,1,$7::jsonb)")
        .bind(&manifest).bind(owner.to_string()).bind(activity.to_string())
        .bind(&revisions[0]).bind(&revisions[1]).bind(&revisions[2])
        .bind(json!({"observationRule":"exact-stream-v2"}).to_string()).execute(pool).await.unwrap();
    sqlx::query("UPDATE runs_activities SET current_manifest_id=$1 WHERE id=$2")
        .bind(&manifest)
        .bind(activity.to_string())
        .execute(pool)
        .await
        .unwrap();
    activity
}

#[tokio::test]
async fn list_items_carry_average_heart_rate_without_detail_fetch() {
    let (app, pool, owner, token) = app().await;
    seed_run(&pool, owner, 0).await;
    let (status, page) = send(&app, "GET", "/api/v2/runs?limit=10", Some(&token), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(page["items"][0]["summary"]["averageHeartRateBpm"], 142.5);
    sqlx::query("DELETE FROM users WHERE id=$1")
        .bind(owner.to_string())
        .execute(&pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn detail_serves_a_light_view_that_breaks_at_pauses_and_ignores_extensions() {
    let (app, pool, owner, token) = app().await;
    let small = seed_run(&pool, owner, 10).await;
    let large = seed_run(&pool, owner, 3000).await; // ~600 KB of extensions in the archive
    let mut details = Vec::new();
    for id in [small, large] {
        let (status, detail) = send(
            &app,
            "GET",
            &format!("/api/v2/runs/{id}"),
            Some(&token),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        details.push(detail);
    }
    let detail = &details[1];
    assert_eq!(detail["processing"]["status"], "ready");
    assert_eq!(detail["summary"]["distanceMeters"], 5400.0);
    assert_eq!(detail["hrZones"]["source"], "device");
    assert!(detail.get("normalized").is_none());
    let body = detail.to_string();
    assert!(body.len() < 500_000, "{} bytes", body.len());
    for forbidden in ["extensions", "sourceReferences", "developer-field"] {
        assert!(
            !body.contains(forbidden),
            "{forbidden} leaked into the detail body"
        );
    }
    let view = &detail["view"];
    assert_eq!(view["laps"].as_array().unwrap().len(), 2);
    assert_eq!(view["laps"][0]["summary"]["averageHeartRateBpm"], 140.0);
    assert!(view["laps"][0]["summary"]["distanceMeters"].is_null());
    assert_eq!(view["timerEvents"].as_array().unwrap().len(), 3);
    // Continuous 1 Hz records through the 600-660 s pause still produce exactly one break.
    let lines = view["series"]["lines"].as_array().unwrap();
    assert_eq!(lines.len(), 2);
    assert!(
        lines[0].as_array().unwrap().last().unwrap()["elapsedSeconds"]
            .as_f64()
            .unwrap()
            < 600.0
    );
    assert!(lines[1][0]["elapsedSeconds"].as_f64().unwrap() >= 660.0);
    assert_eq!(view["series"]["originalCount"], 1800);
    assert!(
        lines[0][0]["cadenceStepsPerMinute"].is_null(),
        "missing values stay null, never 0"
    );
    // Size depends on the run, not on how many extensions the archive carries.
    assert_eq!(details[0]["view"], details[1]["view"]);
    sqlx::query("DELETE FROM users WHERE id=$1")
        .bind(owner.to_string())
        .execute(&pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn detail_view_laps_carry_the_trigger_that_ended_them() {
    const BOUNDARY: &str = "----lap-trigger-test";
    let (app, pool, owner, token) = app().await;
    let fit = std::fs::read("tests/fixtures/runs/garmin_lap_triggers.fit").unwrap();
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    writer
        .start_file("activity.fit", zip::write::SimpleFileOptions::default())
        .unwrap();
    writer.write_all(&fit).unwrap();
    let archive = writer.finish().unwrap().into_inner();
    let mut body = format!(
        "--{BOUNDARY}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"a.zip\"\r\n\r\n"
    )
    .into_bytes();
    body.extend_from_slice(&archive);
    body.extend_from_slice(format!("\r\n--{BOUNDARY}--\r\n").as_bytes());
    let response = app
        .clone()
        .oneshot(
            Request::post("/api/v2/runs/imports")
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={BOUNDARY}"),
                )
                .header(header::COOKIE, format!("garmin_fit_session={token}"))
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::CREATED);
    let report: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 1 << 20).await.unwrap()).unwrap();
    assert_eq!(report["items"][0]["status"], "imported", "{report}");
    for _ in 0..64 {
        if !garmin_fit_extractor_api::runs::jobs::run_once(&pool)
            .await
            .unwrap()
        {
            break;
        }
    }
    let id = report["items"][0]["activityId"].as_str().unwrap();
    let (status, detail) = send(
        &app,
        "GET",
        &format!("/api/v2/runs/{id}"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let triggers: Vec<&str> = detail["view"]["laps"]
        .as_array()
        .unwrap()
        .iter()
        .map(|lap| lap["trigger"].as_str().unwrap())
        .collect();
    assert_eq!(
        triggers,
        [
            "distance",
            "distance",
            "manual",
            "manual",
            "manual",
            "session_end"
        ]
    );
    sqlx::query("DELETE FROM users WHERE id=$1")
        .bind(owner.to_string())
        .execute(&pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn detail_route_shape_outlines_the_gps_trace_without_any_coordinates() {
    let (app, pool, owner, token) = app().await;
    // A wide, wiggly loop of 2000 records over Bangkok, longer than the 256 point cap.
    let route: Vec<(f64, f64)> = (0..2000)
        .map(|i| {
            let t = i as f64 / 1999.0 * std::f64::consts::TAU;
            (
                13.7 + 0.004 * t.sin() + 0.0003 * (40.0 * t).sin(),
                100.5 + 0.01 * t.cos(),
            )
        })
        .collect();
    let with_gps = seed_run_with_route(&pool, owner, 0, &route).await;
    let without_gps = seed_run(&pool, owner, 0).await;

    let (status, detail) = send(
        &app,
        "GET",
        &format!("/api/v2/runs/{with_gps}"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(detail["localDate"], "2026-01-01");
    assert!(detail["matchedWorkout"].is_null());
    let points = detail["routeShape"]["points"].as_array().unwrap();
    assert!((2..=256).contains(&points.len()), "{}", points.len());
    let mut min = [f64::INFINITY; 2];
    let mut max = [f64::NEG_INFINITY; 2];
    for point in points {
        for axis in 0..2 {
            let value = point[axis].as_f64().unwrap();
            assert!((0.0..=1.0).contains(&value), "{value}");
            min[axis] = min[axis].min(value);
            max[axis] = max[axis].max(value);
        }
    }
    assert!(
        (min[0] == 0.0 && max[0] == 1.0) || (min[1] == 0.0 && max[1] == 1.0),
        "one axis must span 0..1: {min:?} {max:?}"
    );
    // The loop is wider than tall (0.02 deg of longitude vs 0.008 of latitude), so x is the full axis.
    assert_eq!((min[0], max[0]), (0.0, 1.0));
    assert!(max[1] - min[1] < 0.6);
    let body = detail.to_string().to_lowercase();
    for forbidden in ["latitude", "longitude"] {
        assert!(
            !body.contains(forbidden),
            "{forbidden} leaked into the detail body"
        );
    }

    let (status, detail) = send(
        &app,
        "GET",
        &format!("/api/v2/runs/{without_gps}"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(detail["routeShape"].is_null());
    sqlx::query("DELETE FROM users WHERE id=$1")
        .bind(owner.to_string())
        .execute(&pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn map_frame_is_owner_only_and_reports_why_it_is_unavailable() {
    let tiles = std::env::temp_dir().join(format!("map-frame-{}.pmtiles", Uuid::new_v4()));
    std::fs::write(&tiles, b"0123456789".repeat(10)).unwrap();
    let (tiled, pool, owner, token) = app_with_map_tiles(Some(tiles.clone())).await;
    let route = [
        (13.70, 100.50),
        (13.72, 100.53),
        (13.71, 100.58),
        (13.73, 100.60),
    ];
    let with_gps = seed_run_with_route(&pool, owner, 0, &route).await;
    let singapore = seed_run_with_route(&pool, owner, 0, &[(1.30, 103.80), (1.35, 103.85)]).await;
    let without_gps = seed_run(&pool, owner, 0).await;
    let get = |id: Uuid| format!("/api/v2/runs/{id}/map-frame");

    let (status, body) = send(&tiled, "GET", &get(with_gps), Some(&token), None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "available");
    assert_eq!(body["tilesUrl"], "/map/tiles.pmtiles");
    // The frame inverts the Route Shape: each input point lands on its detail routeShape point.
    let frame = |key: &str| body["frame"][key].as_f64().unwrap();
    let (_, detail) = send(
        &tiled,
        "GET",
        &format!("/api/v2/runs/{with_gps}"),
        Some(&token),
        None,
    )
    .await;
    let shape = detail["routeShape"]["points"].as_array().unwrap();
    assert_eq!(shape.len(), route.len());
    for ((lat, lon), point) in route.iter().zip(shape) {
        let u = (lon - frame("west")) / (frame("east") - frame("west"));
        let v = (frame("north") - lat) / (frame("north") - frame("south"));
        assert!((u - point[0].as_f64().unwrap()).abs() < 1e-4, "{u} {point}");
        assert!((v - point[1].as_f64().unwrap()).abs() < 1e-4, "{v} {point}");
    }
    // No frame or tile reference rides along with the run detail.
    let leaked = detail.to_string();
    assert!(
        !leaked.contains("tilesUrl") && !leaked.contains("\"north\""),
        "{leaked}"
    );

    let (status, body) = send(&tiled, "GET", &get(without_gps), Some(&token), None).await;
    assert_eq!(
        (status, &body["status"], &body["reason"]),
        (StatusCode::OK, &json!("unavailable"), &json!("no_gps"))
    );
    let (_, body) = send(&tiled, "GET", &get(singapore), Some(&token), None).await;
    assert_eq!(
        body,
        json!({"status":"unavailable","reason":"outside_coverage"})
    );

    // Another runner gets the same 404 as the run detail.
    let other = Uuid::new_v4();
    let other_token = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,$2,$3,$4,$4,'Approved')")
        .bind(other.to_string()).bind(format!("runs-http:{other}")).bind(format!("{other}@example.test")).bind(db::created_at_now()).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&other_token)).bind(other.to_string()).bind(db::created_at_now()).execute(&pool).await.unwrap();
    let (status, _) = send(&tiled, "GET", &get(with_gps), Some(&other_token), None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = send(&tiled, "GET", &get(with_gps), None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // The tile file is public and answers byte ranges; once it is gone the map is unavailable.
    let ranged = tiled
        .clone()
        .oneshot(
            Request::builder()
                .uri("/map/tiles.pmtiles")
                .header(header::RANGE, "bytes=2-4")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(ranged.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(
        ranged.headers()[header::CACHE_CONTROL],
        "public, max-age=86400"
    );
    assert_eq!(
        &to_bytes(ranged.into_body(), 1024).await.unwrap()[..],
        b"234"
    );
    // A plain GET is never compressed on the fly (that would also drop range support).
    let plain = tiled
        .clone()
        .oneshot(
            Request::builder()
                .uri("/map/tiles.pmtiles")
                .header(header::ACCEPT_ENCODING, "gzip, br")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(plain.status(), StatusCode::OK);
    assert!(plain.headers().get(header::CONTENT_ENCODING).is_none());
    assert_eq!(plain.headers()[header::ACCEPT_RANGES], "bytes");
    std::fs::remove_file(&tiles).unwrap();
    let (_, body) = send(&tiled, "GET", &get(with_gps), Some(&token), None).await;
    assert_eq!(
        body,
        json!({"status":"unavailable","reason":"tiles_unavailable"})
    );
    let missing = tiled
        .clone()
        .oneshot(
            Request::builder()
                .uri("/map/tiles.pmtiles")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(missing.status(), StatusCode::NOT_FOUND);

    // Without GARMIN_FIT_MAP_TILES the API still serves, and says the map is not ready.
    let (plain, plain_pool, plain_owner, plain_token) = app().await;
    let run = seed_run_with_route(&plain_pool, plain_owner, 0, &route).await;
    let (_, body) = send(&plain, "GET", &get(run), Some(&plain_token), None).await;
    assert_eq!(
        body,
        json!({"status":"unavailable","reason":"tiles_unavailable"})
    );
    for (pool, id) in [(&pool, owner), (&plain_pool, plain_owner), (&pool, other)] {
        sqlx::query("DELETE FROM users WHERE id=$1")
            .bind(id.to_string())
            .execute(pool)
            .await
            .unwrap();
    }
}
