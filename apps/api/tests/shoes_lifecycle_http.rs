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
    .bind(format!("shoes-lifecycle:{id}"))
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
    let bytes = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn import(pool: &PgPool, who: &Runner) -> String {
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
    id
}

async fn add(app: &axum::Router, who: &Runner, payload: Value) -> String {
    let (status, body) = send(app, "POST", "/api/v2/shoes", who, Some(payload)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body["id"].as_str().unwrap().to_owned()
}

async fn wear(app: &axum::Router, who: &Runner, activity: &str, shoe: &str) {
    let (status, body) = send(
        app,
        "PUT",
        &format!("/api/v2/runs/{activity}/shoes"),
        who,
        Some(json!({"usages":[{"shoeId": shoe}]})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

async fn detail(app: &axum::Router, who: &Runner, shoe: &str) -> Value {
    let (status, body) = send(app, "GET", &format!("/api/v2/shoes/{shoe}"), who, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

#[tokio::test]
async fn detail_stats_retire_keeps_totals_and_activity_deletion_lowers_them() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let activity = import(&pool, &me).await;
    let shoe = add(
        &app,
        &me,
        json!({"brand":"A","model":"One","startingDistanceMeters":1000.0}),
    )
    .await;
    let empty = detail(&app, &me, &shoe).await;
    assert_eq!(empty["activityCount"], 0);
    assert_eq!(empty["usageCount"], 0);
    assert_eq!(empty["activities"], json!([]));

    wear(&app, &me, &activity, &shoe).await;
    let worn = detail(&app, &me, &shoe).await;
    assert_eq!(worn["activityCount"], 1);
    assert_eq!(worn["usageCount"], 1);
    assert_eq!(worn["activities"][0]["id"], activity.as_str());
    assert!(worn["activities"][0]["localDate"].is_string());
    assert_eq!(worn["activities"][0]["localDate"], worn["lastUsedDate"]);
    let total = worn["totalDistanceMeters"].as_f64().unwrap();
    assert!(total > 1000.0);
    assert_eq!(worn["retired"], false);
    assert!(worn["retiredAt"].is_null());

    // Retire flags the shoe and keeps totals and activities; a body without `retired` leaves it alone.
    let edit = |retired: Option<bool>| {
        let mut body = json!({"brand":"A","model":"One","startingDistanceMeters":1000.0});
        if let Some(r) = retired {
            body["retired"] = json!(r);
        }
        body
    };
    let path = format!("/api/v2/shoes/{shoe}");
    let (status, retired) = send(&app, "PUT", &path, &me, Some(edit(Some(true)))).await;
    assert_eq!(status, StatusCode::OK, "{retired}");
    assert_eq!(retired["retired"], true);
    let stamp = retired["retiredAt"].as_str().expect("retiredAt date");
    assert!(
        chrono::DateTime::parse_from_rfc3339(stamp).is_ok(),
        "{stamp}"
    );
    assert_eq!(retired["totalDistanceMeters"].as_f64().unwrap(), total);
    assert_eq!(retired["activityCount"], 1);
    let (_, kept) = send(&app, "PUT", &path, &me, Some(edit(None))).await;
    assert_eq!(kept["retired"], true);
    assert_eq!(kept["retiredAt"], retired["retiredAt"]);
    assert_eq!(
        detail(&app, &me, &shoe).await["retiredAt"],
        retired["retiredAt"]
    );
    let (_, back) = send(&app, "PUT", &path, &me, Some(edit(Some(false)))).await;
    assert_eq!(back["retired"], false);
    assert!(back["retiredAt"].is_null());

    // Deleting the activity removes its usage: totals drop and the list empties.
    let (status, _) = send(
        &app,
        "DELETE",
        &format!("/api/v2/runs/{activity}"),
        &me,
        None,
    )
    .await;
    assert!(status.is_success(), "{status}");
    let after = detail(&app, &me, &shoe).await;
    assert_eq!(after["totalDistanceMeters"].as_f64().unwrap(), 1000.0);
    assert_eq!(after["activityCount"], 0);
    assert!(after["lastUsedDate"].is_null());
    assert_eq!(after["activities"], json!([]));
}

#[tokio::test]
async fn delete_cascades_usages_reports_count_and_isolates_owners() {
    let (app, pool) = app().await;
    let (me, other) = (runner(&pool).await, runner(&pool).await);
    let activity = import(&pool, &me).await;
    let shoe = add(&app, &me, json!({"brand":"A","model":"One"})).await;
    wear(&app, &me, &activity, &shoe).await;
    let path = format!("/api/v2/shoes/{shoe}");

    // Another runner sees neither the detail nor a delete, and the shoe survives.
    let (status, _) = send(&app, "GET", &path, &other, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = send(&app, "DELETE", &path, &other, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(detail(&app, &me, &shoe).await["usageCount"], 1);

    let (status, body) = send(&app, "DELETE", &path, &me, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["removedUsages"], 1);
    let (status, _) = send(&app, "GET", &path, &me, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = send(&app, "DELETE", &path, &me, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM shoe_usages WHERE activity_id=$1")
        .bind(&activity)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(left, 0);
    // The activity itself is untouched.
    let (status, run) = send(&app, "GET", &format!("/api/v2/runs/{activity}"), &me, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(run["shoeUsages"], json!([]));
}

#[tokio::test]
async fn shoe_activities_carry_the_effective_run_type() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let activity = import(&pool, &me).await;
    let shoe = add(&app, &me, json!({"brand":"A","model":"One"})).await;
    wear(&app, &me, &activity, &shoe).await;
    let first = detail(&app, &me, &shoe).await["activities"][0].clone();
    assert!(
        first["runTypeId"].is_null()
            && first["runType"].is_null()
            && first["runTypeColor"].is_null()
    );

    let (_, types) = send(&app, "GET", "/api/v2/run-types", &me, None).await;
    let id_of = |name: &str| {
        types["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["name"] == name)
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let (easy, tempo) = (id_of("Easy"), id_of("Tempo"));
    let date = detail(&app, &me, &shoe).await["activities"][0]["localDate"].clone();
    let (status, body) = send(
        &app,
        "POST",
        "/api/v2/plan/workouts",
        &me,
        Some(json!({"date": date, "kind": "Run", "title": "W", "runTypeId": easy})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let planned = detail(&app, &me, &shoe).await["activities"][0].clone();
    assert_eq!(planned["runTypeId"], easy.as_str());
    assert_eq!(planned["runType"], "Easy");
    assert!(planned["runTypeColor"].is_string() && planned["runTypePattern"].is_string());

    let (status, body) = send(
        &app,
        "PUT",
        &format!("/api/v2/runs/{activity}/run-type"),
        &me,
        Some(json!({"runTypeId": tempo})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let own = detail(&app, &me, &shoe).await["activities"][0].clone();
    assert_eq!(own["runTypeId"], tempo.as_str());
    assert_eq!(own["runType"], "Tempo");
}
