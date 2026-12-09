use axum::{
    body::{Body, to_bytes},
    http::{HeaderMap, Request, StatusCode, header},
};
use garmin_fit_extractor_api::{
    app::{AppState, router},
    auth::{AuthState, hash_token},
    cimd::CimdConfig,
    db,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{path::PathBuf, sync::Arc};
use tower::ServiceExt;

const ORIGIN: &str = "https://runner.test";
const CALLBACK: &str = "https://claude.ai/api/mcp/auth_callback";
mod common;

async fn app() -> (axum::Router, PgPool) {
    let url = std::env::var("TEST_DATABASE_URL").expect("dedicated disposable TEST_DATABASE_URL");
    let pool = db::connect(&url).await.unwrap();
    let app = router(
        AppState {
            db: pool.clone(),
            auth: Arc::new(AuthState::new(None).with_cimd(CimdConfig {
                allow_local_http: true,
                ..Default::default()
            })),
            app_origin: Some(ORIGIN.to_owned()),
        },
        PathBuf::from("nonexistent-test-static"),
    );
    (app, pool)
}

async fn send(app: &axum::Router, request: Request<Body>) -> (StatusCode, HeaderMap, Value) {
    let response = app.clone().oneshot(request).await.unwrap();
    let (status, headers) = (response.status(), response.headers().clone());
    let bytes = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    (
        status,
        headers,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn authorize_rejects_oversized_parameters() {
    let (app, _) = app().await;
    let client_id = common::cimd::shared().client_id.as_str();
    let url = |state: &str| {
        let query = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("response_type", "code")
            .append_pair("client_id", client_id)
            .append_pair("redirect_uri", CALLBACK)
            .append_pair("state", state)
            .append_pair("code_challenge", &"a".repeat(43))
            .append_pair("code_challenge_method", "S256")
            .finish();
        format!("/oauth/authorize?{query}")
    };
    let (status, _, _) = send(
        &app,
        Request::get(url(&"s".repeat(512)))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert!(status.is_redirection(), "512-byte state is fine");
    let (status, _, body) = send(
        &app,
        Request::get(url(&"s".repeat(513)))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(
        (status, &body["error"]),
        (StatusCode::BAD_REQUEST, &json!("invalid_request"))
    );
}

#[tokio::test]
async fn google_callback_requires_the_browser_binding_cookie() {
    let (app, pool) = app().await;
    // Google cannot be stubbed here, so seed the row `login` would write and drive the callback.
    let state = uuid::Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO oauth_states (state_hash, nonce, pkce_verifier, created_at, expires_at, binding_hash)
         VALUES ($1, 'n', 'v', $2, '2099-01-01T00:00:00.000Z', $3)",
    )
    .bind(hash_token(&state))
    .bind(db::created_at_now())
    .bind(hash_token("browser-secret"))
    .execute(&pool)
    .await
    .unwrap();
    let remaining = || async {
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM oauth_states WHERE state_hash = $1")
            .bind(hash_token(&state))
            .fetch_one(&pool)
            .await
            .unwrap()
    };
    let call = |cookie: Option<&str>| {
        let mut request = Request::get(format!("/api/v1/auth/callback?state={state}&error=denied"));
        if let Some(cookie) = cookie {
            request = request.header(header::COOKIE, cookie);
        }
        send(&app, request.body(Body::empty()).unwrap())
    };
    for cookie in [None, Some("gfe_oauth_bind=other-browser")] {
        let (status, headers, _) = call(cookie).await;
        assert!(status.is_redirection());
        assert_eq!(headers[header::LOCATION], "/?authError=AUTH_FAILED");
        assert_eq!(
            remaining().await,
            1,
            "a foreign browser must not consume the state"
        );
    }
    let (status, _, _) = call(Some("gfe_oauth_bind=browser-secret")).await;
    assert!(status.is_redirection());
    assert_eq!(
        remaining().await,
        0,
        "the owning browser passes the binding check"
    );
}
