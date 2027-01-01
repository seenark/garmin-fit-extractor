//! Race Replay (ADR 0024): which runs and entries carry the flag, and the track only their owner gets.
mod race_support;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use race_support::*;
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{path::PathBuf, process::Command};
use tower::ServiceExt;
use uuid::Uuid;

const DAY: &str = "2026-12-20";
const START: (f64, f64) = (13.2923028, 100.9086402);

async fn get(app: &Router, who: &Runner, path: &str) -> Value {
    let (status, body) = send(app, "GET", path, who, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

#[tokio::test]
async fn only_a_run_of_the_scene_is_flagged_and_only_its_owner_learns_it() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let flag = async |date: &str, start: (f64, f64), meters: f64| {
        let run = seed_run(&pool, &me, date, Some(start), meters, 8_000.0).await;
        let race = get(&app, &me, &format!("/api/v2/runs/{run}/race")).await;
        (run, race["raceReplay"].clone())
    };
    // About 200 m north.
    let (run, found) = flag(DAY, (START.0 + 0.0018, START.1), 21_100.0).await;
    assert_eq!(found, true);
    assert_eq!(flag("2026-12-19", START, 21_100.0).await.1, false);
    // About 400 m north.
    let away = (START.0 + 0.0036, START.1);
    assert_eq!(flag(DAY, away, 21_100.0).await.1, false);
    assert_eq!(flag(DAY, START, 18_900.0).await.1, false);
    assert_eq!(flag(DAY, START, 23_600.0).await.1, false);

    let name = format!("Replay {}", Uuid::new_v4());
    let event = add_event(&app, &me, event_body(&name, DAY, &[21_100])).await;
    let link = json!({"eventId": event["id"], "distanceId": event["distances"][0]["id"]});
    let path = format!("/api/v2/runs/{run}/race");
    let (status, linked) = send(&app, "PUT", &path, &me, Some(link)).await;
    assert_eq!(status, StatusCode::OK, "{linked}");
    let entry = linked["entryId"].as_str().unwrap();
    let mine = get(&app, &me, "/api/v2/race-entries").await;
    assert_eq!(mine["entries"][0]["raceReplay"], true, "{mine}");
    let one = get(&app, &me, &format!("/api/v2/race-entries/{entry}")).await;
    assert_eq!(one["raceReplay"], true, "{one}");

    // The entry is public, so another runner sees it, without the flag and without the replay.
    let other = runner(&pool).await;
    let cabinet = mine["cabinet"]["id"].as_str().unwrap();
    let named = json!({"name": format!("R {}", &Uuid::new_v4().simple().to_string()[..30])});
    let (status, body) = send(&app, "PATCH", "/api/v2/race-cabinet", &me, Some(named)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    for path in [
        format!("/api/v2/race-cabinets/{cabinet}"),
        format!("/api/v2/race-cabinets/{cabinet}/entries/{entry}"),
        format!("/api/v2/race-events/{}", event["id"].as_str().unwrap()),
    ] {
        let seen = get(&app, &other, &path).await.to_string();
        assert!(seen.contains(cabinet) || seen.contains(entry), "{seen}");
        assert!(!seen.contains("raceReplay"), "{seen}");
    }
    let replay = format!("/api/v2/runs/{run}/race-replay");
    let (status, body) = send(&app, "GET", &replay, &other, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
}

/// Imports one file of the synthetic dataset as made for `reference`, and returns its activity id.
async fn import(
    app: &Router,
    who: &Runner,
    root: &std::path::Path,
    reference: &str,
    case: &str,
) -> String {
    let directory = root.join(reference);
    if !directory.exists() {
        let status = Command::new("python3")
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tests/fixtures/runs/year_dataset.py"
            ))
            .args(["--reference-date", reference, "--out"])
            .arg(&directory)
            .status()
            .unwrap();
        assert!(status.success());
    }
    let manifest: Value =
        serde_json::from_slice(&std::fs::read(directory.join("manifest.json")).unwrap()).unwrap();
    let row = manifest["runs"]
        .as_array()
        .unwrap()
        .iter()
        .find(|run| run["case"] == case)
        .unwrap();
    let name = row["file"].as_str().unwrap();
    let mut body = format!(
        "--b\r\nContent-Disposition: form-data; name=\"files\"; filename=\"{name}\"\r\n\r\n"
    )
    .into_bytes();
    body.extend(std::fs::read(directory.join(name)).unwrap());
    body.extend_from_slice(b"\r\n--b--\r\n");
    let request = Request::post("/api/v2/runs/imports")
        .header(header::CONTENT_TYPE, "multipart/form-data; boundary=b")
        .header(header::COOKIE, format!("garmin_fit_session={}", who.token))
        .body(Body::from(body))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::CREATED);
    let bytes = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    let report: Value = serde_json::from_slice(&bytes).unwrap();
    let id = report["items"][0]["activityId"].as_str().unwrap();
    id.to_owned()
}

async fn process(pool: &PgPool) {
    while garmin_fit_extractor_api::runs::jobs::run_once(pool)
        .await
        .unwrap()
    {}
}

#[tokio::test]
async fn the_owner_gets_the_track_and_the_fastest_earlier_race() {
    let root = std::env::temp_dir().join(format!("race-replay-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&root).unwrap();
    // The import starts the API binary to decode; a test binary cannot stand in for it.
    unsafe {
        std::env::set_var(
            "RUNS_DECODER_EXECUTABLE",
            env!("CARGO_BIN_EXE_garmin-fit-extractor-api"),
        );
    }
    let tiles: PathBuf = root.join("tiles.pmtiles");
    std::fs::write(&tiles, b"tiles").unwrap();
    let (app, pool) = app_with_tiles(tiles.clone()).await;
    let me = runner(&pool).await;
    let run = import(&app, &me, &root, "2026-03-18", "race-replay").await;
    // The same half marathon three times: two before race day and one after it.
    let first = import(&app, &me, &root, "2026-02-18", "half-marathon").await;
    let second = import(&app, &me, &root, "2026-03-18", "half-marathon").await;
    let after = import(&app, &me, &root, "2027-02-03", "half-marathon").await;
    process(&pool).await;

    let path = format!("/api/v2/runs/{run}/race-replay");
    let request = Request::get(&path)
        .header(header::COOKIE, format!("garmin_fit_session={}", me.token))
        .body(Body::empty())
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    assert_eq!(
        response.headers()[header::CACHE_CONTROL],
        "private, no-store"
    );

    let replay = get(&app, &me, &path).await;
    assert_eq!(replay["status"], "available", "{replay}");
    assert_eq!(replay["scene"], "bangsaen21-2026");
    assert_eq!(replay["tilesUrl"], "/map/tiles.pmtiles");
    assert_eq!(replay["elapsedSeconds"], 8700);
    // No other run is a Race yet.
    assert_eq!(replay["best"], Value::Null);
    let track = &replay["track"];
    let column = |name: &str| -> Vec<f64> {
        let values = track[name].as_array().unwrap();
        values.iter().map(|v| v.as_f64().unwrap()).collect()
    };
    let [time, lon, lat, distance] = ["time", "lon", "lat", "distance"].map(column);
    assert_eq!(
        [time.len(), lon.len(), lat.len(), distance.len()],
        [8701; 4]
    );
    // 2026-12-19T21:18:00Z, which is 04:18 on race day in Thailand.
    assert_eq!(track["time"][0], 1_797_715_080_i64);
    assert_eq!(time[8700] - time[0], 8700.0);
    assert!(time.windows(2).all(|t| t[0] < t[1]));
    assert!(distance.windows(2).all(|d| d[0] <= d[1]));
    assert_eq!((distance[0], distance[8700]), (0.0, 21_100.0));
    assert!((lat[0] - START.0).abs() < 1e-6 && (lon[0] - START.1).abs() < 1e-6);
    // South-east at first, and the finish just past the start on the same heading.
    assert!(lat[60] < lat[0] && lon[60] > lon[0]);
    assert!(lat[8700] < START.0 && lon[8700] > START.1);
    assert!((lat[8700] - START.0).abs() < 1e-4 && (lon[8700] - START.1).abs() < 1e-4);

    let took = async |run: &str, seconds: f64| {
        sqlx::query("UPDATE runs_activities SET summary=jsonb_set(summary,'{elapsedTimeSeconds}',to_jsonb($2::float8)) WHERE id=$1")
            .bind(run)
            .bind(seconds)
            .execute(&pool)
            .await
            .unwrap();
    };
    took(&after, 7_000.0).await;
    for race in [&first, &second, &after] {
        make_race(&app, &me, race).await;
    }
    let best = get(&app, &me, &path).await["best"].clone();
    assert_eq!(best["elapsedSeconds"], 9000, "{best}");
    assert_eq!(best["seconds"][0], 0);
    assert_eq!(best["seconds"][9000], 9000);
    assert_eq!(best["distance"].as_array().unwrap().len(), 9001);
    assert_eq!(best["distance"][9000], 21_340.0);
    assert_eq!(best.as_object().unwrap().len(), 3, "no coordinates");
    // The fastest, not the first.
    took(&second, 8_999.0).await;
    assert_eq!(get(&app, &me, &path).await["best"]["elapsedSeconds"], 8999);

    std::fs::remove_file(&tiles).unwrap();
    assert_eq!(
        get(&app, &me, &path).await,
        json!({"status": "unavailable"})
    );
    // A run of no scene.
    std::fs::write(&tiles, b"tiles").unwrap();
    let other = format!("/api/v2/runs/{second}/race-replay");
    assert_eq!(
        get(&app, &me, &other).await,
        json!({"status": "unavailable"})
    );

    process(&pool).await;
    sqlx::query("DELETE FROM users WHERE id=$1")
        .bind(me.id.to_string())
        .execute(&pool)
        .await
        .unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
