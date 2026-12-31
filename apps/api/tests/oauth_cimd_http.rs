use axum::{
    body::{Body, to_bytes},
    http::{HeaderMap, Request, StatusCode, header},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use garmin_fit_extractor_api::{
    app::{AppState, router},
    auth::{AuthState, hash_token},
    cimd::CimdConfig,
    db,
};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{path::PathBuf, sync::Arc, time::Duration};
use tower::ServiceExt;
use uuid::Uuid;

mod common;
use common::cimd;

const ORIGIN: &str = "https://runner.test";
const RESOURCE: &str = "https://runner.test/mcp";
const CALLBACK: &str = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER: &str = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

fn local() -> CimdConfig {
    CimdConfig {
        allow_local_http: true,
        ..Default::default()
    }
}

async fn app(config: CimdConfig) -> (axum::Router, sqlx::PgPool) {
    let url = std::env::var("TEST_DATABASE_URL").expect("dedicated disposable TEST_DATABASE_URL");
    let pool = db::connect(&url).await.unwrap();
    let app = router(
        AppState {
            db: pool.clone(),
            auth: Arc::new(AuthState::new(None).with_cimd(config)),
            app_origin: Some(ORIGIN.to_owned()),
        },
        PathBuf::from("nonexistent-test-static"),
    );
    (app, pool)
}

async fn approved_cookie(pool: &sqlx::PgPool) -> String {
    let id = Uuid::new_v4();
    let token = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,$2,$3,$4,$4,'Approved')")
        .bind(id.to_string())
        .bind(format!("cimd:{id}"))
        .bind(format!("{id}@example.test"))
        .bind(db::created_at_now())
        .execute(pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&token))
        .bind(id.to_string())
        .bind(db::created_at_now())
        .execute(pool)
        .await
        .unwrap();
    format!("garmin_fit_session={token}")
}

async fn send(app: &axum::Router, request: Request<Body>) -> (StatusCode, HeaderMap, Vec<u8>) {
    let response = app.clone().oneshot(request).await.unwrap();
    let (status, headers) = (response.status(), response.headers().clone());
    let bytes = to_bytes(response.into_body(), 1 << 20).await.unwrap();
    (status, headers, bytes.to_vec())
}

fn authorize_url(client_id: &str, redirect_uri: &str) -> String {
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(VERIFIER.as_bytes()));
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("response_type", "code")
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("state", "xyz")
        .append_pair("scope", "activities:read")
        .append_pair("resource", RESOURCE)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .finish();
    format!("/oauth/authorize?{query}")
}

/// Status of an anonymous authorize call: a redirect (to login) means the client was accepted.
async fn authorize_status(app: &axum::Router, client_id: &str, redirect_uri: &str) -> StatusCode {
    send(
        app,
        Request::get(authorize_url(client_id, redirect_uri))
            .body(Body::empty())
            .unwrap(),
    )
    .await
    .0
}

async fn token(app: &axum::Router, body: String) -> (StatusCode, Value) {
    let (status, _, bytes) = send(
        app,
        Request::post("/oauth/token")
            .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
            .body(Body::from(body))
            .unwrap(),
    )
    .await;
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

fn form(pairs: &[(&str, &str)]) -> String {
    url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(pairs)
        .finish()
}

#[tokio::test]
async fn cimd_client_reaches_tokens_and_refresh_stays_bound_to_it() {
    let server = cimd::spawn().await;
    let (app, pool) = app(local()).await;
    let cookie = approved_cookie(&pool).await;

    let (status, _, page) = send(
        &app,
        Request::get(authorize_url(&server.client_id, CALLBACK))
            .header(header::COOKIE, &cookie)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let page = String::from_utf8(page).unwrap();
    assert!(page.contains("Claude &lt;b&gt;Test&lt;/b&gt;"), "{page}");
    assert!(!page.contains("<b>Test"), "client_name must be escaped");
    assert!(
        page.contains("จาก <code>127.0.0.1</code>"),
        "client_id host shown: {page}"
    );
    assert!(
        !page.contains("คำเตือน"),
        "no loopback warning for the hosted callback"
    );
    let request = page
        .split("name=\"request\" value=\"")
        .nth(1)
        .and_then(|rest| rest.split('"').next())
        .unwrap();

    let (status, headers, _) = send(
        &app,
        Request::post("/oauth/authorize")
            .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
            .header(header::COOKIE, &cookie)
            .body(Body::from(form(&[
                ("request", request),
                ("decision", "approve"),
            ])))
            .unwrap(),
    )
    .await;
    assert!(status.is_redirection());
    let location = url::Url::parse(headers[header::LOCATION].to_str().unwrap()).unwrap();
    let code = location
        .query_pairs()
        .find(|(key, _)| key == "code")
        .unwrap()
        .1
        .into_owned();

    let (status, tokens) = token(
        &app,
        form(&[
            ("grant_type", "authorization_code"),
            ("client_id", &server.client_id),
            ("code", &code),
            ("redirect_uri", CALLBACK),
            ("code_verifier", VERIFIER),
        ]),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{tokens}");
    let refresh = tokens["refresh_token"].as_str().unwrap();

    let other = "http://127.0.0.1:1/other.json";
    let (status, _) = token(
        &app,
        form(&[
            ("grant_type", "refresh_token"),
            ("client_id", other),
            ("refresh_token", refresh),
        ]),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::BAD_REQUEST,
        "another client_id cannot use the token"
    );
    let (status, _) = token(
        &app,
        form(&[
            ("grant_type", "refresh_token"),
            ("client_id", &server.client_id),
            ("refresh_token", refresh),
        ]),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

/// A development origin is plain http on its own port, which no other client_id may be.
#[tokio::test]
async fn the_published_client_can_redeem_a_code_on_a_development_origin() {
    let (_, pool) = app(CimdConfig::default()).await;
    let app = router(
        AppState {
            db: pool,
            auth: Arc::new(AuthState::new(None)),
            app_origin: Some("http://127.0.0.1:5173".to_owned()),
        },
        PathBuf::from("nonexistent-test-static"),
    );
    for (client_id, error) in [
        (
            "http://127.0.0.1:5173/oauth/agent-client.json",
            "invalid_grant",
        ),
        ("http://127.0.0.1:5173/oauth/other.json", "invalid_client"),
    ] {
        let (_, body) = token(
            &app,
            form(&[
                ("grant_type", "authorization_code"),
                ("client_id", client_id),
                ("code", "unknown"),
                ("redirect_uri", "http://localhost:3000/callback"),
                ("code_verifier", VERIFIER),
            ]),
        )
        .await;
        assert_eq!(body["error"], error, "{client_id}");
    }
}

/// An agent without a client document of its own signs in with the one this server publishes. The
/// production resolver is in use and runner.test does not exist, so a network fetch would fail here.
#[tokio::test]
async fn an_agent_signs_in_with_the_published_client() {
    let (app, pool) = app(CimdConfig::default()).await;
    let cookie = approved_cookie(&pool).await;
    let get = |uri: String| Request::get(uri).header(header::COOKIE, &cookie);

    let without_client =
        authorize_url("x", "http://localhost:3000/callback").replace("client_id=x&", "");
    let (status, _, body) = send(&app, get(without_client).body(Body::empty()).unwrap()).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let refused: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(refused["error"], "invalid_request");
    let client_id = refused["error_description"]
        .as_str()
        .and_then(|text| text.split(' ').next_back())
        .unwrap();

    let path = client_id.strip_prefix(ORIGIN).unwrap();
    let (status, headers, body) = send(&app, Request::get(path).body(Body::empty()).unwrap()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers[header::CONTENT_TYPE], "application/json");
    let document: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(document["client_id"], client_id);
    assert_eq!(document["token_endpoint_auth_method"], "none");

    for refused in [
        CALLBACK,
        "http://localhost:3000/elsewhere",
        "http://evil.test/callback",
    ] {
        assert_eq!(
            authorize_status(&app, client_id, refused).await,
            StatusCode::BAD_REQUEST,
            "{refused}"
        );
    }

    for callback in [
        "http://localhost:3000/callback",
        "http://127.0.0.1:41999/callback",
    ] {
        let (status, _, page) = send(
            &app,
            get(authorize_url(client_id, callback))
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let page = String::from_utf8(page).unwrap();
        assert!(page.contains("coding agent"), "{page}");
        assert!(page.contains("ตรวจสอบไม่ได้ว่าเป็นโปรแกรมใด"), "{page}");
        assert!(
            !page.contains("runner.test"),
            "our host must not vouch for it: {page}"
        );
        assert!(page.contains("คำเตือน"), "{page}");
        let request = page
            .split("name=\"request\" value=\"")
            .nth(1)
            .and_then(|rest| rest.split('"').next())
            .unwrap();
        let (status, headers, _) = send(
            &app,
            Request::post("/oauth/authorize")
                .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
                .header(header::COOKIE, &cookie)
                .body(Body::from(form(&[
                    ("request", request),
                    ("decision", "approve"),
                ])))
                .unwrap(),
        )
        .await;
        assert!(status.is_redirection());
        let location = headers[header::LOCATION].to_str().unwrap();
        assert!(location.starts_with(callback), "{location}");
        let code = url::Url::parse(location)
            .unwrap()
            .query_pairs()
            .find(|(key, _)| key == "code")
            .unwrap()
            .1
            .into_owned();
        let (status, tokens) = token(
            &app,
            form(&[
                ("grant_type", "authorization_code"),
                ("client_id", client_id),
                ("code", &code),
                ("redirect_uri", callback),
                ("code_verifier", VERIFIER),
            ]),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{tokens}");
        let (status, _) = token(
            &app,
            form(&[
                ("grant_type", "refresh_token"),
                ("client_id", client_id),
                ("refresh_token", tokens["refresh_token"].as_str().unwrap()),
            ]),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
    }
}

#[tokio::test]
async fn metadata_announces_cimd_and_register_is_gone() {
    let (app, _) = app(local()).await;
    let (status, _, body) = send(
        &app,
        Request::get("/.well-known/oauth-authorization-server")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    let document: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(status, StatusCode::OK);
    assert!(document.get("registration_endpoint").is_none());
    assert_eq!(document["client_id_metadata_document_supported"], true);
    assert_eq!(
        document["token_endpoint_auth_methods_supported"],
        serde_json::json!(["none"])
    );
    let (status, _, _) = send(
        &app,
        Request::post("/oauth/register")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                r#"{"redirect_uris":["https://claude.ai/api/mcp/auth_callback"]}"#,
            ))
            .unwrap(),
    )
    .await;
    assert!(
        matches!(
            status,
            StatusCode::NOT_FOUND | StatusCode::METHOD_NOT_ALLOWED
        ),
        "{status}"
    );
}

#[tokio::test]
async fn document_must_match_the_client_id_and_the_redirect_rules() {
    let (app, _) = app(local()).await;

    let server = cimd::spawn().await;
    assert!(
        authorize_status(&app, &server.client_id, CALLBACK)
            .await
            .is_redirection()
    );

    // The document names a different client_id than the URL it was fetched from.
    let mismatch = cimd::spawn().await;
    mismatch.behavior.lock().unwrap().client_id = Some("https://other.example/client.json".into());
    assert_eq!(
        authorize_status(&app, &mismatch.client_id, CALLBACK).await,
        StatusCode::BAD_REQUEST
    );

    // Allowed by the allowlist but absent from the document.
    let narrow = cimd::spawn().await;
    narrow.behavior.lock().unwrap().redirect_uris = vec!["http://127.0.0.1:3118/callback".into()];
    assert_eq!(
        authorize_status(&app, &narrow.client_id, CALLBACK).await,
        StatusCode::BAD_REQUEST
    );
    // Loopback ignores the port, so a different port is still the documented URI.
    assert!(
        authorize_status(&app, &narrow.client_id, "http://127.0.0.1:4000/callback")
            .await
            .is_redirection()
    );

    // In the document but outside the allowlist.
    let evil = cimd::spawn().await;
    evil.behavior.lock().unwrap().redirect_uris = vec!["https://evil.example/cb".into()];
    assert_eq!(
        authorize_status(&app, &evil.client_id, "https://evil.example/cb").await,
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn production_config_refuses_http_and_local_targets() {
    let server = cimd::spawn().await;
    let (app, _) = app(CimdConfig::default()).await;
    // Plain http, then https aimed at the loopback fake server: neither may be fetched.
    let https_loopback = server.client_id.replacen("http://", "https://", 1);
    for client_id in [
        server.client_id.as_str(),
        https_loopback.as_str(),
        "https://localhost/client.json",
        "https://169.254.169.254/client.json",
        "https://[::1]/client.json",
        "https://claude.ai",
        "https://claude.ai:8443/client.json",
        "rg_legacy",
    ] {
        assert_eq!(
            authorize_status(&app, client_id, CALLBACK).await,
            StatusCode::BAD_REQUEST,
            "{client_id}"
        );
    }
    assert_eq!(server.hits(), 0);
}

#[tokio::test]
async fn oversized_and_slow_documents_are_refused() {
    let (app, _) = app(CimdConfig {
        timeout: Duration::from_millis(300),
        ..local()
    })
    .await;

    let big = cimd::spawn().await;
    big.behavior.lock().unwrap().padding = 20 * 1024;
    assert_eq!(
        authorize_status(&app, &big.client_id, CALLBACK).await,
        StatusCode::BAD_REQUEST
    );

    let slow = cimd::spawn().await;
    slow.behavior.lock().unwrap().delay = Duration::from_secs(2);
    assert_eq!(
        authorize_status(&app, &slow.client_id, CALLBACK).await,
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn documents_are_cached_by_cache_control() {
    let (app, _) = app(local()).await;

    let cached = cimd::spawn().await;
    cached.behavior.lock().unwrap().cache_control = Some("max-age=60".into());
    for _ in 0..3 {
        assert!(
            authorize_status(&app, &cached.client_id, CALLBACK)
                .await
                .is_redirection()
        );
    }
    assert_eq!(cached.hits(), 1);

    let uncached = cimd::spawn().await;
    uncached.behavior.lock().unwrap().cache_control = Some("no-store".into());
    for _ in 0..2 {
        authorize_status(&app, &uncached.client_id, CALLBACK).await;
    }
    assert_eq!(uncached.hits(), 2);
}

#[tokio::test]
async fn consent_page_warns_when_the_code_goes_to_this_computer() {
    let server = cimd::spawn().await;
    let (app, pool) = app(local()).await;
    let cookie = approved_cookie(&pool).await;
    let (status, _, page) = send(
        &app,
        Request::get(authorize_url(
            &server.client_id,
            "http://127.0.0.1:3118/callback",
        ))
        .header(header::COOKIE, &cookie)
        .body(Body::empty())
        .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let page = String::from_utf8(page).unwrap();
    assert!(page.contains("คำเตือน"), "{page}");
    assert!(page.contains("จาก <code>127.0.0.1</code>"), "{page}");
}

#[tokio::test]
async fn failed_fetches_are_not_repeated_within_the_window() {
    let (app, _) = app(local()).await;
    let bad = cimd::spawn().await;
    bad.behavior.lock().unwrap().client_id = Some("http://127.0.0.1/other.json".into());
    for _ in 0..3 {
        assert_eq!(
            authorize_status(&app, &bad.client_id, CALLBACK).await,
            StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(bad.hits(), 1);
}

#[tokio::test]
async fn fetches_beyond_the_permit_count_fail_fast() {
    let (app, _) = app(CimdConfig {
        max_concurrent: 1,
        ..local()
    })
    .await;
    let slow = cimd::spawn().await;
    slow.behavior.lock().unwrap().delay = Duration::from_millis(800);
    let other = cimd::spawn().await;

    let first = {
        let (app, id) = (app.clone(), slow.client_id.clone());
        tokio::spawn(async move { authorize_status(&app, &id, CALLBACK).await })
    };
    tokio::time::sleep(Duration::from_millis(200)).await;
    let started = std::time::Instant::now();
    assert_eq!(
        authorize_status(&app, &other.client_id, CALLBACK).await,
        StatusCode::TOO_MANY_REQUESTS
    );
    assert!(started.elapsed() < Duration::from_millis(300));
    assert_eq!(other.hits(), 0);
    assert!(first.await.unwrap().is_redirection());
    // Busy is not remembered as a failure: once the permit is free the fetch goes through.
    assert!(
        authorize_status(&app, &other.client_id, CALLBACK)
            .await
            .is_redirection()
    );
}
