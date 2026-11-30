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
use std::{path::PathBuf, sync::Arc};
use tower::ServiceExt;
use uuid::Uuid;

const REDIRECT: &str = "https://client.example.test/cb";

async fn app() -> (axum::Router, PgPool) {
    let url = std::env::var("TEST_DATABASE_URL").expect("dedicated disposable TEST_DATABASE_URL");
    let pool = db::connect(&url).await.unwrap();
    sqlx::query("INSERT INTO oauth_clients(client_id,client_name,redirect_uris,created_at) VALUES('client','Test client',$1,$2) ON CONFLICT DO NOTHING")
        .bind(vec![REDIRECT.to_owned()])
        .bind(db::created_at_now())
        .execute(&pool)
        .await
        .unwrap();
    let app = router(
        AppState {
            db: pool.clone(),
            auth: Arc::new(AuthState::new(None)),
            app_origin: Some("https://runner.test".to_owned()),
        },
        PathBuf::from("nonexistent-test-static"),
    );
    (app, pool)
}

/// Inserts a user with an explicit status (None = column default) and a session; returns (id, token).
async fn user_with_status(pool: &PgPool, status: Option<&str>) -> (Uuid, String) {
    let id = Uuid::new_v4();
    let token = Uuid::new_v4().to_string();
    let now = db::created_at_now();
    sqlx::query(
        "INSERT INTO users(id,google_subject,email,created_at,updated_at) VALUES($1,$1,$2,$3,$3)",
    )
    .bind(id.to_string())
    .bind(format!("{id}@example.test"))
    .bind(&now)
    .execute(pool)
    .await
    .unwrap();
    if let Some(status) = status {
        sqlx::query("UPDATE users SET status = $1 WHERE id = $2")
            .bind(status)
            .bind(id.to_string())
            .execute(pool)
            .await
            .unwrap();
    }
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&token))
        .bind(id.to_string())
        .bind(&now)
        .execute(pool)
        .await
        .unwrap();
    (id, token)
}

async fn get(app: &axum::Router, path: &str, token: &str) -> (StatusCode, Value) {
    let response = app
        .clone()
        .oneshot(
            Request::get(path)
                .header(header::COOKIE, format!("garmin_fit_session={token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

const AUTHORIZE: &str = "/oauth/authorize?client_id=client&redirect_uri=https%3A%2F%2Fclient.example.test%2Fcb&response_type=code&scope=activities%3Aread&state=s&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256";

#[tokio::test]
async fn new_users_default_to_pending_and_are_blocked_from_data_and_oauth() {
    let (app, pool) = app().await;
    let (_, token) = user_with_status(&pool, None).await;

    let (status, me) = get(&app, "/api/v1/auth/me", &token).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me["user"]["status"], "Pending");
    assert!(me.get("isAdmin").is_none());

    let (status, error) = get(&app, "/api/v2/runs", &token).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(error["error"]["code"], "ACCOUNT_NOT_APPROVED");
    assert_eq!(error["error"]["status"], "Pending");

    let (status, _) = get(&app, AUTHORIZE, &token).await;
    assert_eq!(
        status,
        StatusCode::BAD_REQUEST,
        "authorize refuses Pending users"
    );
}

#[tokio::test]
async fn approved_users_reach_data_and_oauth_while_rejected_and_suspended_do_not() {
    let (app, pool) = app().await;
    let (_, approved) = user_with_status(&pool, Some("Approved")).await;
    let (status, me) = get(&app, "/api/v1/auth/me", &approved).await;
    assert_eq!(
        (status, me["user"]["status"].as_str()),
        (StatusCode::OK, Some("Approved"))
    );
    assert_eq!(get(&app, "/api/v2/runs", &approved).await.0, StatusCode::OK);
    assert_eq!(
        get(&app, AUTHORIZE, &approved).await.0,
        StatusCode::OK,
        "Approved users reach the consent page"
    );

    for blocked in ["Rejected", "Suspended"] {
        let (_, token) = user_with_status(&pool, Some(blocked)).await;
        let (status, error) = get(&app, "/api/v2/runs", &token).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(error["error"]["status"], blocked);
        assert_eq!(
            get(&app, "/api/v1/auth/me", &token).await.1["user"]["status"],
            blocked
        );
    }
}

#[tokio::test]
async fn migration_keeps_existing_users_approved_and_defaults_new_to_pending() {
    let (_, pool) = app().await;
    let mut conn = pool.acquire().await.unwrap();
    sqlx::query("CREATE TEMP TABLE users (id TEXT PRIMARY KEY)")
        .execute(&mut *conn)
        .await
        .unwrap();
    sqlx::query("INSERT INTO users(id) VALUES ('old')")
        .execute(&mut *conn)
        .await
        .unwrap();
    sqlx::raw_sql(include_str!("../migrations/0011_user_status.sql"))
        .execute(&mut *conn)
        .await
        .unwrap();
    sqlx::query("INSERT INTO users(id) VALUES ('new')")
        .execute(&mut *conn)
        .await
        .unwrap();
    let rows: Vec<(String, String)> = sqlx::query_as("SELECT id, status FROM users ORDER BY id")
        .fetch_all(&mut *conn)
        .await
        .unwrap();
    assert_eq!(
        rows,
        vec![
            ("new".into(), "Pending".into()),
            ("old".into(), "Approved".into())
        ]
    );
}
