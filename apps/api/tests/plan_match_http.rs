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
    .bind(format!("plan-match:{id}"))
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

async fn workout(app: &axum::Router, who: &Runner, date: &str, kind: &str, title: &str) -> Value {
    let (status, body) = send(
        app,
        "POST",
        "/api/v2/plan/workouts",
        who,
        Some(json!({"date": date, "kind": kind, "title": title})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body
}

async fn listed(app: &axum::Router, who: &Runner, date: &str) -> Vec<Value> {
    let (status, body) = send(
        app,
        "GET",
        &format!("/api/v2/plan?from={date}&to={date}"),
        who,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    body["workouts"].as_array().unwrap().clone()
}

#[tokio::test]
async fn auto_match_follows_import_and_delete_one_to_one() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (first, date) = import(&pool, &me).await;

    let run_a = workout(&app, &me, &date, "Run", "A").await;
    assert_eq!(run_a["matchSource"], "Auto");
    assert_eq!(run_a["matchedRunActivityId"], first);
    assert_eq!(run_a["matchedActivity"]["id"], first);
    assert!(run_a["matchedActivity"]["startTime"].is_string());
    assert!(run_a["matchedActivity"]["distanceMeters"].as_f64().unwrap() > 0.0);
    assert!(
        run_a["matchedActivity"]["timerTimeSeconds"]
            .as_f64()
            .unwrap()
            > 0.0
    );
    let (status, body) = send(
        &app,
        "GET",
        &format!("/api/v2/plan?from={date}&to={date}"),
        &me,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["runs"][0]["id"], first);
    assert_eq!(body["runs"][0]["matchedWorkoutId"], run_a["id"]);
    // One activity, one workout; Strength and Rest never auto-match.
    assert_eq!(
        workout(&app, &me, &date, "Run", "B").await["matchSource"],
        "None"
    );
    assert_eq!(
        workout(&app, &me, &date, "Strength", "S").await["matchSource"],
        "None"
    );
    assert_eq!(
        workout(&app, &me, &date, "Rest", "R").await["matchSource"],
        "None"
    );
    // Another day does not match.
    assert_eq!(
        workout(&app, &me, "2000-01-01", "Run", "far").await["matchSource"],
        "None"
    );

    // Deleting the activity clears the match.
    let (status, _) = send(&app, "DELETE", &format!("/api/v2/runs/{first}"), &me, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let after_delete = listed(&app, &me, &date).await;
    assert!(
        after_delete
            .iter()
            .all(|w| w["matchedRunActivityId"].is_null() && w["matchSource"] == "None")
    );

    // A new import matches the earliest-created unmatched Run workout, and re-reconciling is a no-op.
    let (second, _) = import(&pool, &me).await;
    let after_import = listed(&app, &me, &date).await;
    let matched: Vec<_> = after_import
        .iter()
        .filter(|w| w["matchedRunActivityId"] == second)
        .collect();
    assert_eq!(matched.len(), 1);
    assert_eq!(matched[0]["title"], "A");
    assert_eq!(matched[0]["matchSource"], "Auto");
    let again = workout(&app, &me, &date, "Run", "C").await;
    assert_eq!(again["matchSource"], "None");
    assert_eq!(
        listed(&app, &me, &date)
            .await
            .iter()
            .filter(|w| w["matchedRunActivityId"] == second)
            .count(),
        1
    );
}

#[tokio::test]
async fn manual_match_survives_import_and_can_be_cleared() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (first, date) = import(&pool, &me).await;
    let run = workout(&app, &me, &date, "Run", "A").await;
    let path = format!(
        "/api/v2/plan/workouts/{}/match",
        run["id"].as_str().unwrap()
    );

    // Clear: stays unmatched even after the activity is re-imported.
    let (status, cleared) = send(&app, "PUT", &path, &me, Some(json!({"activityId": null}))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        (
            cleared["matchSource"].as_str(),
            cleared["matchedActivity"].is_null()
        ),
        (Some("Manual"), true)
    );
    send(&app, "DELETE", &format!("/api/v2/runs/{first}"), &me, None).await;
    let (second, _) = import(&pool, &me).await;
    let kept = listed(&app, &me, &date).await;
    assert_eq!(
        (
            kept[0]["matchSource"].as_str(),
            kept[0]["matchedRunActivityId"].is_null()
        ),
        (Some("Manual"), true)
    );

    // Manual pick survives workout edits, even moving the date.
    let (status, pinned) = send(&app, "PUT", &path, &me, Some(json!({"activityId": second}))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(pinned["matchedRunActivityId"], second);
    let (status, edited) = send(
        &app,
        "PUT",
        &format!("/api/v2/plan/workouts/{}", run["id"].as_str().unwrap()),
        &me,
        Some(json!({"date": "2000-01-02", "kind": "Run", "title": "A2"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        (
            edited["matchSource"].as_str(),
            edited["matchedRunActivityId"].as_str()
        ),
        (Some("Manual"), Some(second.as_str()))
    );

    // An activity matches at most one workout.
    let other = workout(&app, &me, &date, "Run", "B").await;
    let (status, body) = send(
        &app,
        "PUT",
        &format!(
            "/api/v2/plan/workouts/{}/match",
            other["id"].as_str().unwrap()
        ),
        &me,
        Some(json!({"activityId": second})),
    )
    .await;
    assert_eq!(
        (status, body["error"]["code"].as_str()),
        (StatusCode::CONFLICT, Some("ACTIVITY_ALREADY_MATCHED"))
    );

    // Strength workouts do not take a Run match.
    let strength = workout(&app, &me, &date, "Strength", "S").await;
    let (status, _) = send(
        &app,
        "PUT",
        &format!(
            "/api/v2/plan/workouts/{}/match",
            strength["id"].as_str().unwrap()
        ),
        &me,
        Some(json!({"activityId": second})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn match_is_owner_checked_on_both_sides() {
    let (app, pool) = app().await;
    let (alice, bob) = (runner(&pool).await, runner(&pool).await);
    let (activity, date) = import(&pool, &alice).await;
    let alice_run = workout(&app, &alice, &date, "Run", "A").await;
    let bob_run = workout(&app, &bob, "2000-01-01", "Run", "B").await;

    // Bob cannot attach Alice's activity, nor touch Alice's workout.
    let (status, _) = send(
        &app,
        "PUT",
        &format!(
            "/api/v2/plan/workouts/{}/match",
            bob_run["id"].as_str().unwrap()
        ),
        &bob,
        Some(json!({"activityId": activity})),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = send(
        &app,
        "PUT",
        &format!(
            "/api/v2/plan/workouts/{}/match",
            alice_run["id"].as_str().unwrap()
        ),
        &bob,
        Some(json!({"activityId": null})),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(
        listed(&app, &alice, &date).await[0]["matchedRunActivityId"],
        activity
    );
    assert!(listed(&app, &bob, "2000-01-01").await[0]["matchedRunActivityId"].is_null());
}
