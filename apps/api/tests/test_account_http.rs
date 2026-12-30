use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use garmin_fit_extractor_api::{
    admin::{AdminConfig, hash_password},
    app::{AppState, router},
    auth::{AuthState, hash_token},
    cimd::CimdConfig,
    db,
    runs::{jobs, store},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{
    path::PathBuf,
    process::{Command, Output},
    sync::Arc,
};
use tower::ServiceExt;
use uuid::Uuid;

const ORIGIN: &str = "https://runner.test";
const PAST: &str = "2000-01-01T00:00:00.000Z";
/// The Test Account is one row in a shared database, so these tests take turns.
static ACCOUNT: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn database_url() -> String {
    std::env::var("TEST_DATABASE_URL").expect("dedicated disposable TEST_DATABASE_URL")
}

/// An app on the disposable database, with the Test Account absent.
async fn app() -> (Router, PgPool) {
    let pool = db::connect(&database_url()).await.unwrap();
    let directory: String = sqlx::query_scalar("SHOW data_directory")
        .fetch_one(&pool)
        .await
        .unwrap();
    let expected = std::env::var("PGDATA").expect("disposable PGDATA");
    assert_eq!(directory, expected, "verify disposable database first");
    sqlx::query("DELETE FROM users WHERE google_subject='test-account'")
        .execute(&pool)
        .await
        .unwrap();
    let admin = AdminConfig::new("admin".into(), hash_password("password").unwrap()).unwrap();
    let cimd = CimdConfig {
        allow_local_http: true,
        ..Default::default()
    };
    let app = router(
        AppState {
            db: pool.clone(),
            auth: Arc::new(AuthState::new(None).with_admin(Some(admin)).with_cimd(cimd)),
            app_origin: Some(ORIGIN.to_owned()),
        },
        PathBuf::from("nonexistent-test-static"),
    );
    (app, pool)
}

fn command(args: &[&str], origin: Option<&str>) -> Output {
    let mut command = Command::new(env!("CARGO_BIN_EXE_test-account"));
    command
        .args(args)
        .env("DATABASE_URL", database_url())
        .env_remove("GARMIN_FIT_APP_ORIGIN");
    if let Some(origin) = origin {
        command.env("GARMIN_FIT_APP_ORIGIN", origin);
    }
    command.output().unwrap()
}

struct Credentials {
    session: String,
    token: String,
    expires_at: String,
}

fn issue(args: &[&str]) -> Credentials {
    let output = command(args, Some(ORIGIN));
    let stderr = String::from_utf8(output.stderr).unwrap();
    assert!(output.status.success(), "{stderr}");
    let stdout = String::from_utf8(output.stdout).unwrap();
    assert_eq!(stdout.lines().count(), 1);
    let printed: Value = serde_json::from_str(&stdout).unwrap();
    let text = |key: &str| printed[key].as_str().unwrap().to_owned();
    let credentials = Credentials {
        session: text("session"),
        token: text("mcpToken"),
        expires_at: text("expiresAt"),
    };
    assert!(!stderr.contains(&credentials.session) && !stderr.contains(&credentials.token));
    credentials
}

async fn send(app: &Router, request: Request<Body>) -> (StatusCode, Value) {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 4 * 1024 * 1024)
        .await
        .unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn get(app: &Router, path: &str, session: &str) -> (StatusCode, Value) {
    let request = Request::get(path)
        .header(header::COOKIE, format!("garmin_fit_session={session}"))
        .body(Body::empty())
        .unwrap();
    send(app, request).await
}

async fn tool(app: &Router, token: &str, name: &str, arguments: Value) -> (StatusCode, Value) {
    let version = "2026-07-28";
    let body = json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{
        "name": name,
        "arguments": arguments,
        "_meta": {
            "io.modelcontextprotocol/protocolVersion": version,
            "io.modelcontextprotocol/clientInfo": {"name": "test", "version": "1"},
            "io.modelcontextprotocol/clientCapabilities": {},
        },
    }});
    let request = Request::post("/mcp")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(header::HOST, "runner.test")
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::ACCEPT, "application/json, text/event-stream")
        .header("MCP-Protocol-Version", version)
        .header("Mcp-Method", "tools/call")
        .header("Mcp-Name", name)
        .body(Body::from(body.to_string()))
        .unwrap();
    let (status, mut body) = send(app, request).await;
    (status, body["result"].take())
}

async fn ok_tool(app: &Router, token: &str, name: &str, arguments: Value) -> Value {
    let (status, result) = tool(app, token, name, arguments).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["isError"], false, "{result}");
    result["structuredContent"].clone()
}

struct Other {
    session: String,
    activity: String,
    date: String,
}

async fn other_runner(pool: &PgPool) -> Other {
    let id = Uuid::new_v4();
    let session = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,$1,$1||'@example.test',$2,$2,'Approved')")
        .bind(id.to_string())
        .bind(db::created_at_now())
        .execute(pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&session))
        .bind(id.to_string())
        .bind(db::created_at_now())
        .execute(pool)
        .await
        .unwrap();
    let bytes = include_bytes!("fixtures/runs/garmin_run.fit");
    let admission = jobs::import_admission(pool).await.unwrap();
    let mut document = jobs::decode_import(
        pool,
        bytes,
        std::future::pending(),
        Some(admission.decoder_hold().unwrap()),
    )
    .await
    .unwrap();
    document.protect_cpu(&admission);
    let accepted = store::accept_spool(pool, id, bytes, document, admission.holder())
        .await
        .unwrap();
    drop(admission);
    for _ in 0..64 {
        if !jobs::run_once(pool).await.unwrap() {
            break;
        }
    }
    let activity = accepted.activity_id.to_string();
    let date = sqlx::query_scalar("SELECT local_date::text FROM runs_activities WHERE id=$1")
        .bind(&activity)
        .fetch_one(pool)
        .await
        .unwrap();
    Other {
        session,
        activity,
        date,
    }
}

async fn account(pool: &PgPool) -> (String, String) {
    sqlx::query_as("SELECT id,status FROM users WHERE google_subject='test-account'")
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn add_workout(app: &Router, token: &str, date: &str) {
    let operation = json!({"op":"upsert_workout","date":date,"kind":"Run","title":"Check run","targetDistanceMeters":5000});
    ok_tool(
        app,
        token,
        "apply_plan_changes",
        json!({"operations":[operation]}),
    )
    .await;
}

async fn has_workout(app: &Router, token: &str, date: &str) -> bool {
    ok_tool(app, token, "get_plan", json!({"from":date,"to":date}))
        .await
        .to_string()
        .contains("Check run")
}

#[tokio::test]
async fn credentials_reach_only_the_test_account_and_expire() {
    let _turn = ACCOUNT.lock().await;
    let (app, pool) = app().await;
    let other = other_runner(&pool).await;
    let issued = issue(&[]);

    let (_, me) = get(&app, "/api/v1/auth/me", &issued.session).await;
    assert_eq!(me["user"]["status"], "Approved");
    assert_eq!(me["user"]["privacyConsentRequired"], false);
    let listed = ok_tool(&app, &issued.token, "list_activities", json!({})).await;
    assert!(!listed.to_string().contains(&other.activity));
    add_workout(&app, &issued.token, &other.date).await;
    assert!(has_workout(&app, &issued.token, &other.date).await);

    let run = format!("/api/v2/runs/{}", other.activity);
    assert_eq!(get(&app, &run, &other.session).await.0, StatusCode::OK);
    assert_eq!(
        get(&app, &run, &issued.session).await.0,
        StatusCode::NOT_FOUND
    );
    let arguments = json!({"activityId": other.activity});
    let (_, result) = tool(&app, &issued.token, "get_activity", arguments).await;
    assert_eq!(result["isError"], true, "{result}");

    let (status, _) = get(&app, "/api/admin/users", &issued.session).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = tool(&app, &issued.token, "sync_garmin", json!({})).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Neither value can be traded for a new token, whatever client_id is claimed.
    for client_id in ["test-account", "http://127.0.0.1:1/client.json"] {
        for value in [&issued.session, &issued.token] {
            for grant in [
                format!("grant_type=refresh_token&refresh_token={value}"),
                format!(
                    "grant_type=authorization_code&code={value}&redirect_uri=x&code_verifier={value}"
                ),
            ] {
                let request = Request::post("/oauth/token")
                    .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
                    .body(Body::from(format!("{grant}&client_id={client_id}")))
                    .unwrap();
                let (status, body) = send(&app, request).await;
                assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
                assert!(body["access_token"].is_null());
            }
        }
    }

    // The session cannot approve an OAuth client either; that grant would renew for 30 days.
    for (session, error) in [
        (&other.session, "invalid_grant"),
        (&issued.session, "access_denied"),
    ] {
        let request = Request::post("/oauth/authorize")
            .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
            .header(header::COOKIE, format!("garmin_fit_session={session}"))
            .body(Body::from("request=unknown&decision=approve"))
            .unwrap();
        assert_eq!(send(&app, request).await.1["error"], error);
    }

    let (id, _) = account(&pool).await;
    assert!(issued.expires_at <= db::timestamp_after(60 * 60));
    assert!(issued.expires_at > db::timestamp_now());
    for table in ["sessions", "oauth_access_tokens"] {
        let expiries: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT expires_at FROM {table} WHERE user_id=$1"
        )))
        .bind(&id)
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(
            expiries,
            std::slice::from_ref(&issued.expires_at),
            "{table}"
        );
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "UPDATE {table} SET expires_at=$2 WHERE user_id=$1"
        )))
        .bind(&id)
        .bind(PAST)
        .execute(&pool)
        .await
        .unwrap();
    }
    let (_, me) = get(&app, "/api/v1/auth/me", &issued.session).await;
    assert!(me["user"].is_null());
    let (status, _) = tool(&app, &issued.token, "list_activities", json!({})).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn one_account_that_admin_can_switch_off_and_reset_replaces() {
    let _turn = ACCOUNT.lock().await;
    let (app, pool) = app().await;
    let other = other_runner(&pool).await;
    let date = other.date.as_str();
    let run = format!("/api/v2/runs/{}", other.activity);

    let first = issue(&[]);
    add_workout(&app, &first.token, date).await;
    let (id, _) = account(&pool).await;
    sqlx::query("UPDATE users SET privacy_version='2000-01-01' WHERE id=$1")
        .bind(&id)
        .execute(&pool)
        .await
        .unwrap();
    let second = issue(&[]);
    assert_eq!(account(&pool).await.0, id);
    assert!(has_workout(&app, &second.token, date).await);
    let (_, me) = get(&app, "/api/v1/auth/me", &second.session).await;
    assert_eq!(me["user"]["privacyConsentRequired"], false);

    for status in ["Suspended", "Pending", "Rejected"] {
        sqlx::query("UPDATE users SET status=$2 WHERE id=$1")
            .bind(&id)
            .bind(status)
            .execute(&pool)
            .await
            .unwrap();
        for args in [&[][..], &["--reset"]] {
            let output = command(args, Some(ORIGIN));
            assert!(!output.status.success(), "{status} {args:?}");
            assert!(output.stdout.is_empty());
            assert_eq!(account(&pool).await, (id.clone(), status.to_owned()));
        }
    }
    sqlx::query("UPDATE users SET status='Approved' WHERE id=$1")
        .bind(&id)
        .execute(&pool)
        .await
        .unwrap();
    assert!(has_workout(&app, &second.token, date).await);
    let sessions: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions WHERE user_id=$1")
        .bind(&id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(sessions, 2);

    let reset = issue(&["--reset"]);
    assert!(!has_workout(&app, &reset.token, date).await);
    let (_, me) = get(&app, "/api/v1/auth/me", &second.session).await;
    assert!(me["user"].is_null());
    assert_eq!(get(&app, &run, &other.session).await.0, StatusCode::OK);

    add_workout(&app, &reset.token, date).await;
    let email = "test-account@runners-garage.test";
    db::delete_user_account(&pool, &account(&pool).await.0, email, "admin")
        .await
        .unwrap();
    let recreated = issue(&[]);
    assert!(!has_workout(&app, &recreated.token, date).await);

    // Without an app origin there is no MCP resource to bind a token to.
    let output = command(&[], None);
    assert!(output.status.success());
    let printed: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert!(printed["session"].is_string() && printed["mcpToken"].is_null());

    let output = command(&["someone@example.test"], Some(ORIGIN));
    assert!(!output.status.success() && output.stdout.is_empty());
}

#[tokio::test]
async fn race_writes_of_the_test_account_reach_no_one_else() {
    let _turn = ACCOUNT.lock().await;
    let (app, pool) = app().await;
    let other = other_runner(&pool).await;
    let issued = issue(&[]);
    let unique = Uuid::new_v4().simple().to_string();
    let event = |name: &str| {
        json!({"name": format!("{name} {}", &unique[20..]), "firstDate": "1907-03-04",
            "lastDate": "1907-03-04", "province": "TH-20", "distances": [{"meters": 10_000}]})
    };
    let request = Request::post("/api/v2/race-events")
        .header(
            header::COOKIE,
            format!("garmin_fit_session={}", other.session),
        )
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(event("จริง").to_string()))
        .unwrap();
    let (status, real) = send(&app, request).await;
    assert_eq!(status, StatusCode::CREATED, "{real}");

    let change = json!({"operations": [{"op": "edit_event", "eventId": real["id"], "version": 1, "venue": "x"}]});
    let (_, result) = tool(&app, &issued.token, "apply_race_changes", change).await;
    assert_eq!(result["isError"], true, "{result}");
    assert!(
        result.to_string().contains("TEST_ACCOUNT_LIMITED"),
        "{result}"
    );

    let mut add = event("ทดสอบ");
    add["op"] = json!("add_event");
    add["notDuplicate"] = json!(true);
    let added = ok_tool(
        &app,
        &issued.token,
        "apply_race_changes",
        json!({"operations": [add]}),
    )
    .await;
    let id = added["results"][0]["id"].as_str().unwrap().to_owned();
    let path = format!("/api/v2/race-events/{id}");
    assert_eq!(get(&app, &path, &issued.session).await.0, StatusCode::OK);
    assert_eq!(
        get(&app, &path, &other.session).await.0,
        StatusCode::NOT_FOUND
    );
}
