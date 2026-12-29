use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use garmin_fit_extractor_api::{
    app::{AppState, router},
    auth::{AuthState, hash_token},
    db,
};
use serde_json::Value;
use sqlx::PgPool;
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::Arc,
};
use tower::ServiceExt;
use uuid::Uuid;

/// A Wednesday.
const REFERENCE_DATE: &str = "2026-03-18";
const BOUNDARY: &str = "----test-dataset";

fn generate(directory: &Path) {
    let status = Command::new("python3")
        .arg(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/fixtures/runs/year_dataset.py"
        ))
        .args(["--reference-date", REFERENCE_DATE, "--out"])
        .arg(directory)
        .status()
        .expect("python3 generates the test dataset");
    assert!(status.success());
}

async fn app() -> (axum::Router, PgPool, Uuid, String) {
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
    let owner = Uuid::new_v4();
    let token = Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,$2,$3,$4,$4,'Approved')",
    )
    .bind(owner.to_string())
    .bind(format!("test-dataset:{owner}"))
    .bind(format!("{owner}@example.test"))
    .bind(db::created_at_now())
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&token)).bind(owner.to_string()).bind(db::created_at_now()).execute(&pool).await.unwrap();
    let app = router(
        AppState {
            db: pool.clone(),
            auth: Arc::new(AuthState::new(None)),
            app_origin: None,
        },
        PathBuf::from("nonexistent-test-static"),
    );
    (app, pool, owner, token)
}

async fn send(app: &axum::Router, request: Request<Body>) -> (StatusCode, Value) {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 32 * 1024 * 1024)
        .await
        .unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

#[tokio::test]
async fn every_dataset_file_imports_and_becomes_ready() {
    let root = std::env::temp_dir().join(format!("test-dataset-{}", Uuid::new_v4()));
    let (first, second) = (root.join("first"), root.join("second"));
    generate(&first);
    generate(&second);
    let manifest: Value =
        serde_json::from_slice(&std::fs::read(first.join("manifest.json")).unwrap()).unwrap();
    let runs = manifest["runs"].as_array().unwrap();
    let names: Vec<&str> = runs
        .iter()
        .map(|run| run["file"].as_str().unwrap())
        .collect();
    for name in names.iter().copied().chain(["manifest.json"]) {
        assert!(
            std::fs::read(first.join(name)).unwrap() == std::fs::read(second.join(name)).unwrap(),
            "{name} differs between two generations for one date"
        );
    }

    let (app, pool, owner, token) = app().await;
    let cookie = format!("garmin_fit_session={token}");
    let mut ids = Vec::new();
    for batch in names.chunks(10) {
        let mut body = Vec::new();
        for name in batch {
            body.extend_from_slice(
                format!("--{BOUNDARY}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"{name}\"\r\n\r\n").as_bytes(),
            );
            body.extend(std::fs::read(first.join(name)).unwrap());
            body.extend_from_slice(b"\r\n");
        }
        body.extend_from_slice(format!("--{BOUNDARY}--\r\n").as_bytes());
        // A decoder from an earlier batch or test binary may still hold the global import slot.
        let mut outcome = (StatusCode::SERVICE_UNAVAILABLE, Value::Null);
        for _ in 0..60 {
            let request = Request::post("/api/v2/runs/imports")
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={BOUNDARY}"),
                )
                .header(header::COOKIE, &cookie)
                .body(Body::from(body.clone()))
                .unwrap();
            outcome = send(&app, request).await;
            if outcome.1["error"]["code"] != "IMPORT_BUSY" {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        }
        let (status, report) = outcome;
        assert_eq!(status, StatusCode::CREATED, "{report}");
        for item in report["items"].as_array().unwrap() {
            assert_eq!(item["status"], "imported", "{item}");
            ids.push(item["activityId"].as_str().unwrap().to_owned());
        }
    }
    assert_eq!(ids.len(), runs.len());
    while garmin_fit_extractor_api::runs::jobs::run_once(&pool)
        .await
        .unwrap()
    {}

    for (run, id) in runs.iter().zip(&ids) {
        let request = Request::get(format!("/api/v2/runs/{id}"))
            .header(header::COOKIE, &cookie)
            .body(Body::empty())
            .unwrap();
        let (status, detail) = send(&app, request).await;
        let file = &run["file"];
        assert_eq!(status, StatusCode::OK, "{file}");
        assert_eq!(detail["processing"]["status"], "ready", "{file}");
        // The Thai date, which for a run before 07:00 is one day after the UTC date.
        assert_eq!(detail["localDate"], run["startDateBangkok"], "{file}");
        assert_eq!(
            detail["routeShape"].is_null(),
            run["hasGps"] == false,
            "{file}"
        );
        if run["case"] == "early-morning" {
            let utc_date = &detail["startTime"].as_str().unwrap()[..10];
            assert_ne!(detail["localDate"], utc_date);
        }
    }

    sqlx::query("DELETE FROM users WHERE id=$1")
        .bind(owner.to_string())
        .execute(&pool)
        .await
        .unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
