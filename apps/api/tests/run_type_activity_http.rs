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
    .bind(format!("run-type-activity:{id}"))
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
    // Drain the queue: the export also needs the historical threshold snapshot.
    for _ in 0..64 {
        if !jobs::run_once(pool).await.unwrap() {
            break;
        }
    }
    let date: String =
        sqlx::query_scalar("SELECT local_date::text FROM runs_activities WHERE id=$1")
            .bind(&id)
            .fetch_one(pool)
            .await
            .unwrap();
    (id, date)
}

async fn export(app: &axum::Router, who: &Runner, activity: &str, mode: &str) -> Value {
    let (status, created) = send(
        app,
        "POST",
        "/api/v2/runs/exports",
        who,
        Some(json!({"activityIds":[activity],"mode":mode})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let (status, body) = send(
        app,
        "GET",
        created["downloadUrl"].as_str().unwrap(),
        who,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    body
}

async fn type_id(app: &axum::Router, who: &Runner, name: &str) -> String {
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

async fn put_type(
    app: &axum::Router,
    who: &Runner,
    activity: &str,
    run_type: Option<&str>,
) -> (StatusCode, Value) {
    send(
        app,
        "PUT",
        &format!("/api/v2/runs/{activity}/run-type"),
        who,
        Some(json!({"runTypeId": run_type})),
    )
    .await
}

/// (runType, runTypeId, runTypeSource) from the detail and from the list row.
async fn shown(app: &axum::Router, who: &Runner, activity: &str) -> Value {
    let (_, detail) = send(app, "GET", &format!("/api/v2/runs/{activity}"), who, None).await;
    let (_, list) = send(app, "GET", "/api/v2/runs?limit=50", who, None).await;
    let row = list["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["id"] == activity)
        .unwrap();
    let pick = |v: &Value| json!([v["runType"], v["runTypeId"], v["runTypeSource"]]);
    assert_eq!(pick(&detail), pick(row), "detail and list agree");
    pick(&detail)
}

#[tokio::test]
async fn own_run_type_wins_over_the_plan_and_clearing_falls_back() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (activity, date) = import(&pool, &me).await;
    let (easy, tempo) = (
        type_id(&app, &me, "Easy").await,
        type_id(&app, &me, "Tempo").await,
    );
    assert_eq!(shown(&app, &me, &activity).await, json!([null, null, null]));

    let (status, body) = send(
        &app,
        "POST",
        "/api/v2/plan/workouts",
        &me,
        Some(json!({"date": date, "kind": "Run", "title": "W", "runTypeId": easy})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let workout = body["id"].as_str().unwrap().to_owned();
    assert_eq!(
        shown(&app, &me, &activity).await,
        json!(["Easy", easy, "plan"])
    );

    let (status, body) = put_type(&app, &me, &activity, Some(&tempo)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        json!([body["runType"], body["runTypeId"], body["runTypeSource"]]),
        json!(["Tempo", tempo, "user"])
    );
    assert!(body["runTypePattern"].is_string() && body["runTypeColor"].is_string());
    assert_eq!(
        shown(&app, &me, &activity).await,
        json!(["Tempo", tempo, "user"])
    );

    // The plan changing later does not move the runner's choice.
    let (status, _) = send(
        &app,
        "PUT",
        &format!("/api/v2/plan/workouts/{workout}"),
        &me,
        Some(json!({"date": date, "kind": "Run", "title": "W", "runTypeId": null})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        shown(&app, &me, &activity).await,
        json!(["Tempo", tempo, "user"])
    );

    let (status, body) = put_type(&app, &me, &activity, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        json!([body["runType"], body["runTypeId"], body["runTypeSource"]]),
        json!([null, null, null])
    );
    assert_eq!(shown(&app, &me, &activity).await, json!([null, null, null]));
}

#[tokio::test]
async fn run_type_is_owner_scoped_and_deleting_it_clears_the_run() {
    let (app, pool) = app().await;
    let (me, other) = (runner(&pool).await, runner(&pool).await);
    let (activity, _) = import(&pool, &me).await;
    let (mine, theirs) = (
        type_id(&app, &me, "Easy").await,
        type_id(&app, &other, "Easy").await,
    );

    assert_eq!(
        put_type(&app, &other, &activity, Some(&theirs)).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        put_type(&app, &me, &activity, Some(&theirs)).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        put_type(&app, &me, &activity, Some("not-a-uuid")).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        put_type(&app, &me, &Uuid::new_v4().to_string(), Some(&mine))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    let (status, _) = send(
        &app,
        "PUT",
        &format!("/api/v2/runs/{activity}/run-type"),
        &me,
        Some(json!({"runTypeId": mine, "x": 1})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(shown(&app, &me, &activity).await, json!([null, null, null]));

    assert_eq!(
        put_type(&app, &me, &activity, Some(&mine)).await.0,
        StatusCode::OK
    );
    let (status, _) = send(
        &app,
        "DELETE",
        &format!("/api/v2/run-types/{mine}"),
        &me,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(shown(&app, &me, &activity).await, json!([null, null, null]));
    let source: Option<String> =
        sqlx::query_scalar("SELECT run_type_source FROM runs_activities WHERE id=$1")
            .bind(&activity)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(source, None);
}

#[tokio::test]
async fn exports_carry_the_effective_run_type_and_its_source() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (activity, date) = import(&pool, &me).await;
    let (easy, tempo) = (
        type_id(&app, &me, "Easy").await,
        type_id(&app, &me, "Tempo").await,
    );
    for mode in ["coach", "full"] {
        assert_eq!(
            export(&app, &me, &activity, mode).await["activities"][0]["runType"],
            Value::Null,
            "{mode}"
        );
    }
    let (status, _) = send(
        &app,
        "POST",
        "/api/v2/plan/workouts",
        &me,
        Some(json!({"date": date, "kind": "Run", "title": "W", "runTypeId": easy})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    put_type(&app, &me, &activity, Some(&tempo)).await;
    for mode in ["coach", "full"] {
        assert_eq!(
            export(&app, &me, &activity, mode).await["activities"][0]["runType"],
            json!({"name": "Tempo", "source": "user"}),
            "{mode}"
        );
    }
    put_type(&app, &me, &activity, None).await;
    for mode in ["coach", "full"] {
        assert_eq!(
            export(&app, &me, &activity, mode).await["activities"][0]["runType"],
            json!({"name": "Easy", "source": "plan"}),
            "{mode}"
        );
    }
    sqlx::query("UPDATE runs_activities SET run_type_id=$2, run_type_source='ai' WHERE id=$1")
        .bind(&activity)
        .bind(&tempo)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(
        export(&app, &me, &activity, "coach").await["activities"][0]["runType"],
        json!({"name": "Tempo", "source": "ai"})
    );
}

/// The activity as the run detail, the Runs list and the unassigned-shoe list show it.
async fn run_icon_rows(app: &axum::Router, who: &Runner, activity: &str) -> Vec<Value> {
    let (_, detail) = send(app, "GET", &format!("/api/v2/runs/{activity}"), who, None).await;
    let mut rows = vec![detail];
    for path in ["/api/v2/runs?limit=50", "/api/v2/shoes/unassigned"] {
        let (_, page) = send(app, "GET", path, who, None).await;
        rows.push(
            page["items"]
                .as_array()
                .unwrap()
                .iter()
                .find(|i| i["id"] == activity)
                .unwrap()
                .clone(),
        );
    }
    rows
}

#[tokio::test]
async fn run_icon_style_follows_the_effective_run_type_everywhere_runs_show() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let (activity, date) = import(&pool, &me).await;
    let (easy, tempo) = (
        type_id(&app, &me, "Easy").await,
        type_id(&app, &me, "Tempo").await,
    );
    let style = |v: &Value| json!([v["runTypePattern"], v["runTypeColor"]]);

    for found in run_icon_rows(&app, &me, &activity).await {
        assert_eq!(style(&found), json!([null, null]), "no type, no style");
    }
    for (id, pattern, color) in [(&easy, "waves", "sky"), (&tempo, "zigzag", "clay")] {
        let (status, body) = send(
            &app,
            "PUT",
            &format!("/api/v2/run-types/{id}"),
            &me,
            Some(json!({"pattern": pattern, "color": color})),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    let (status, body) = send(
        &app,
        "POST",
        "/api/v2/plan/workouts",
        &me,
        Some(json!({"date": date, "kind": "Run", "title": "W", "runTypeId": easy})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(
        body["runTypeColor"], "sky",
        "plan workouts carry the colour"
    );

    for found in run_icon_rows(&app, &me, &activity).await {
        assert_eq!(
            style(&found),
            json!(["waves", "sky"]),
            "the plan's type style"
        );
        assert!(found.get("iconRoute").is_some());
    }
    let (status, _) = put_type(&app, &me, &activity, Some(&tempo)).await;
    assert_eq!(status, StatusCode::OK);
    for found in run_icon_rows(&app, &me, &activity).await {
        assert_eq!(
            style(&found),
            json!(["zigzag", "clay"]),
            "the runner's own type wins"
        );
    }
}
