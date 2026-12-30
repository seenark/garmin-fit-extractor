use axum::{
    Router,
    body::{Body, to_bytes},
    extract::{Path, Query, State},
    http::{HeaderMap, Request, StatusCode, header},
    response::IntoResponse,
    routing::{get, post},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use garmin_fit_extractor_api::{
    app::{AppState, router},
    auth::{AuthState, hash_token},
    cimd::CimdConfig,
    config::GarminConfig,
    db,
    runs::{jobs, store},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use std::{
    collections::HashMap,
    io::Write,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
};
use tower::ServiceExt;
use uuid::Uuid;

mod common;

const ORIGIN: &str = "https://runner.test";
const RESOURCE: &str = "https://runner.test/mcp";
const CALLBACK: &str = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER: &str = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

struct Runner {
    id: Uuid,
    cookie: String,
}

async fn app() -> (axum::Router, PgPool) {
    app_with(GarminConfig::default()).await
}

async fn app_with(garmin: GarminConfig) -> (axum::Router, PgPool) {
    let url = std::env::var("TEST_DATABASE_URL").expect("dedicated disposable TEST_DATABASE_URL");
    let expected =
        std::env::var("PGDATA").expect("disposable PGDATA for database identity verification");
    let verification = PgPool::connect(&url).await.unwrap();
    let directory: String = sqlx::query_scalar("SHOW data_directory")
        .fetch_one(&verification)
        .await
        .unwrap();
    assert_eq!(directory, expected, "verify disposable database first");
    verification.close().await;
    let pool = db::connect(&url).await.unwrap();
    let app = router(
        AppState {
            db: pool.clone(),
            auth: Arc::new(
                AuthState::new(None)
                    .with_garmin(garmin)
                    .with_cimd(CimdConfig {
                        allow_local_http: true,
                        ..Default::default()
                    }),
            ),
            app_origin: Some(ORIGIN.to_owned()),
        },
        PathBuf::from("nonexistent-test-static"),
    );
    (app, pool)
}

async fn runner(pool: &PgPool, status: &str) -> Runner {
    let id = Uuid::new_v4();
    let token = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,$2,$3,$4,$4,$5)")
        .bind(id.to_string())
        .bind(format!("mcp:{id}"))
        .bind(format!("{id}@example.test"))
        .bind(db::created_at_now())
        .bind(status)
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
    Runner {
        id,
        cookie: format!("garmin_fit_session={token}"),
    }
}

async fn send(app: &axum::Router, request: Request<Body>) -> (StatusCode, HeaderMap, Vec<u8>) {
    let response = app.clone().oneshot(request).await.unwrap();
    let (status, headers) = (response.status(), response.headers().clone());
    let bytes = to_bytes(response.into_body(), 64 * 1024 * 1024)
        .await
        .unwrap();
    (status, headers, bytes.to_vec())
}

fn json_of(bytes: &[u8]) -> Value {
    serde_json::from_slice(bytes).unwrap_or(Value::Null)
}

/// The CIMD client_id of the shared fake metadata host (Claude's callback and a loopback one).
fn cimd_client_id() -> &'static str {
    &common::cimd::shared().client_id
}

fn challenge() -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(VERIFIER.as_bytes()))
}

fn authorize_url(client_id: &str, resource: &str, scope: &str) -> String {
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("response_type", "code")
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", CALLBACK)
        .append_pair("state", "xyz")
        .append_pair("scope", scope)
        .append_pair("code_challenge", &challenge())
        .append_pair("code_challenge_method", "S256")
        .append_pair("resource", resource)
        .finish();
    format!("/oauth/authorize?{query}")
}

/// Ticks every requested scope, like the consent page's default.
async fn authorize(
    app: &axum::Router,
    who: &Runner,
    client_id: &str,
    resource: &str,
    scope: &str,
) -> String {
    authorize_ticking(app, who, client_id, resource, scope, scope).await
}

/// Consent page, approval of the `ticked` scopes only, and the code from the callback redirect.
async fn authorize_ticking(
    app: &axum::Router,
    who: &Runner,
    client_id: &str,
    resource: &str,
    scope: &str,
    ticked: &str,
) -> String {
    let (status, _, page) = send(
        app,
        Request::get(authorize_url(client_id, resource, scope))
            .header(header::COOKIE, &who.cookie)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let page = String::from_utf8(page).unwrap();
    assert!(
        page.contains("อนุญาต") && page.contains(scope.split(' ').next().unwrap()),
        "Thai consent"
    );
    let token = page
        .split("name=\"request\" value=\"")
        .nth(1)
        .and_then(|rest| rest.split('"').next())
        .expect("request token in consent form");
    let ticks: String = ticked
        .split_whitespace()
        .map(|name| {
            let field: String =
                url::form_urlencoded::byte_serialize(format!("scope:{name}").as_bytes()).collect();
            format!("&{field}=on")
        })
        .collect();
    let (status, headers, _) = send(
        app,
        Request::post("/oauth/authorize")
            .header(header::COOKIE, &who.cookie)
            .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
            .body(Body::from(format!(
                "request={token}&decision=approve{ticks}"
            )))
            .unwrap(),
    )
    .await;
    assert!(status.is_redirection());
    let location = headers[header::LOCATION].to_str().unwrap();
    assert!(location.starts_with(CALLBACK) && location.contains("state=xyz"));
    location
        .split("code=")
        .nth(1)
        .and_then(|rest| rest.split('&').next())
        .expect("authorization code")
        .to_owned()
}

async fn token_request(app: &axum::Router, body: String) -> (StatusCode, Value) {
    let (status, _, bytes) = send(
        app,
        Request::post("/oauth/token")
            .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
            .body(Body::from(body))
            .unwrap(),
    )
    .await;
    (status, json_of(&bytes))
}

fn code_body(client_id: &str, code: &str, verifier: &str, extra: &str) -> String {
    format!(
        "grant_type=authorization_code&client_id={client_id}&code={code}&redirect_uri={}&code_verifier={verifier}{extra}",
        url::form_urlencoded::byte_serialize(CALLBACK.as_bytes()).collect::<String>()
    )
}

/// Signs in with the CIMD client and returns (client_id, token response).
async fn connect(app: &axum::Router, who: &Runner) -> (String, Value) {
    connect_with(app, who, "activities:read").await
}

async fn connect_with(app: &axum::Router, who: &Runner, scope: &str) -> (String, Value) {
    let client_id = cimd_client_id();
    let code = authorize(app, who, client_id, RESOURCE, scope).await;
    let (status, tokens) = token_request(app, code_body(client_id, &code, VERIFIER, "")).await;
    assert_eq!(status, StatusCode::OK, "{tokens}");
    (client_id.to_owned(), tokens)
}

const PROTOCOL: &str = "2026-07-28";

/// Every request is a modern one: per-request `_meta` plus the standard headers.
fn modern_request(access: &str, mut body: Value, version: &str) -> Request<Body> {
    let method = body["method"].as_str().unwrap().to_owned();
    let name = body["params"]["name"].as_str().map(str::to_owned);
    if body["params"].is_null() {
        body["params"] = json!({});
    }
    body["params"]["_meta"] = json!({
        "io.modelcontextprotocol/protocolVersion": version,
        "io.modelcontextprotocol/clientInfo": {"name": "claude-ai", "version": "1"},
        "io.modelcontextprotocol/clientCapabilities": {},
    });
    let mut request = Request::post("/mcp")
        .header(header::AUTHORIZATION, format!("Bearer {access}"))
        .header(header::HOST, "runner.test")
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::ACCEPT, "application/json, text/event-stream")
        .header("MCP-Protocol-Version", version)
        .header("Mcp-Method", method);
    if let Some(name) = name {
        request = request.header("Mcp-Name", name);
    }
    request.body(Body::from(body.to_string())).unwrap()
}

async fn rpc(app: &axum::Router, access: &str, body: Value) -> (StatusCode, HeaderMap, Value) {
    rpc_version(app, access, body, PROTOCOL).await
}

async fn rpc_version(
    app: &axum::Router,
    access: &str,
    body: Value,
    version: &str,
) -> (StatusCode, HeaderMap, Value) {
    let (status, headers, bytes) = send(app, modern_request(access, body, version)).await;
    (status, headers, json_of(&bytes))
}

async fn call(app: &axum::Router, access: &str, name: &str, arguments: Value) -> Value {
    let (status, _, body) = rpc(
        app,
        access,
        json!({"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":name,"arguments":arguments}}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["result"]["resultType"], "complete");
    body["result"].clone()
}

fn payload(result: &Value) -> Value {
    assert_eq!(result["isError"], false, "{result}");
    assert_eq!(
        serde_json::from_str::<Value>(result["content"][0]["text"].as_str().unwrap()).unwrap(),
        result["structuredContent"]
    );
    result["structuredContent"].clone()
}

/// Imports the synthetic Garmin run through the real import and worker path; returns (id, local date).
async fn import(pool: &PgPool, who: &Runner) -> (String, String) {
    import_fit(pool, who, include_bytes!("fixtures/runs/garmin_run.fit")).await
}

async fn import_fit(pool: &PgPool, who: &Runner, bytes: &[u8]) -> (String, String) {
    static IMPORTING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _slot = IMPORTING.lock().await;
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
    let accepted = store::accept_spool(pool, who.id, bytes, document, admission.holder())
        .await
        .unwrap();
    drop(admission);
    let id = accepted.activity_id.to_string();
    // Drain the queue: the coach export also needs the historical threshold snapshot.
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

#[tokio::test]
async fn tool_calls_need_matching_mcp_method_and_name_headers() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (_, tokens) = connect(&app, &who).await;
    let access = tokens["access_token"].as_str().unwrap();
    let body = json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_thresholds","arguments":{}}});
    let mut without_method = modern_request(access, body.clone(), PROTOCOL);
    without_method.headers_mut().remove("Mcp-Method");
    assert_eq!(send(&app, without_method).await.0, StatusCode::BAD_REQUEST);
    let mut wrong_name = modern_request(access, body, PROTOCOL);
    wrong_name
        .headers_mut()
        .insert("Mcp-Name", "get_plan".parse().unwrap());
    assert_eq!(send(&app, wrong_name).await.0, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn mcp_requires_a_bearer_token_and_advertises_where_to_get_one() {
    let (app, _) = app().await;
    let metadata = format!("{ORIGIN}/.well-known/oauth-protected-resource/mcp");
    for authorization in [None, Some("Bearer nonsense")] {
        let mut request = Request::post("/mcp").header(header::CONTENT_TYPE, "application/json");
        if let Some(value) = authorization {
            request = request.header(header::AUTHORIZATION, value);
        }
        let (status, headers, _) = send(
            &app,
            request
                .body(Body::from(
                    json!({"jsonrpc":"2.0","id":1,"method":"ping"}).to_string(),
                ))
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        let challenge = headers[header::WWW_AUTHENTICATE].to_str().unwrap();
        assert!(challenge.starts_with("Bearer "), "{challenge}");
        assert!(challenge.contains(&format!("resource_metadata=\"{metadata}\"")));
        assert!(challenge.contains("scope=\"activities:read plan:write garmin:sync races:write\""));
        assert_eq!(challenge.contains("invalid_token"), authorization.is_some());
    }
    for method in ["GET", "DELETE"] {
        let (status, _, _) = send(
            &app,
            Request::builder()
                .method(method)
                .uri("/mcp")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED, "{method}");
    }
}

#[tokio::test]
async fn discovery_documents_name_the_canonical_resource_and_issuer() {
    let (app, _) = app().await;
    for path in [
        "/.well-known/oauth-protected-resource",
        "/.well-known/oauth-protected-resource/mcp",
    ] {
        let (status, _, body) = send(&app, Request::get(path).body(Body::empty()).unwrap()).await;
        let document = json_of(&body);
        assert_eq!(status, StatusCode::OK, "{path}");
        assert_eq!(document["resource"], RESOURCE);
        assert_eq!(document["authorization_servers"], json!([ORIGIN]));
        assert_eq!(document["bearer_methods_supported"], json!(["header"]));
        assert_eq!(
            document["scopes_supported"],
            json!([
                "activities:read",
                "plan:write",
                "garmin:sync",
                "races:write"
            ])
        );
    }
    let (status, _, body) = send(
        &app,
        Request::get("/.well-known/oauth-authorization-server")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    let document = json_of(&body);
    assert_eq!(status, StatusCode::OK);
    assert_eq!(document["issuer"], ORIGIN);
    assert_eq!(
        document["code_challenge_methods_supported"],
        json!(["S256"])
    );
    assert!(document.get("registration_endpoint").is_none());
    assert_eq!(document["client_id_metadata_document_supported"], true);
    assert_eq!(document["token_endpoint"], format!("{ORIGIN}/oauth/token"));
    assert_eq!(
        document["token_endpoint_auth_methods_supported"],
        json!(["none"])
    );
}

#[tokio::test]
async fn loopback_callbacks_ignore_the_port() {
    let (app, _) = app().await;
    let url = authorize_url(cimd_client_id(), RESOURCE, "activities:read").replace(
        "https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback",
        "http%3A%2F%2F127.0.0.1%3A4000%2Fcallback",
    );
    let (status, _, _) = send(&app, Request::get(url).body(Body::empty()).unwrap()).await;
    assert!(status.is_redirection(), "{status}");
}

#[tokio::test]
async fn authorization_enforces_pkce_resource_status_and_single_use() {
    let (app, pool) = app().await;
    let alice = runner(&pool, "Approved").await;
    let client_id = cimd_client_id();

    // Missing PKCE challenge and a foreign resource come back to the client as redirects.
    for (url, error) in [
        (
            authorize_url(client_id, "https://elsewhere.test/mcp", "activities:read"),
            "invalid_target",
        ),
        (
            authorize_url(client_id, RESOURCE, "activities:read")
                .replace("code_challenge_method=S256", "code_challenge_method=plain"),
            "invalid_request",
        ),
    ] {
        let (status, headers, _) = send(
            &app,
            Request::get(url)
                .header(header::COOKIE, &alice.cookie)
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert!(status.is_redirection());
        assert!(
            headers[header::LOCATION]
                .to_str()
                .unwrap()
                .contains(&format!("error={error}"))
        );
    }
    // An unregistered redirect URI is never redirected to.
    let (status, _, _) = send(
        &app,
        Request::get(
            authorize_url(client_id, RESOURCE, "activities:read")
                .replace("claude.ai%2Fapi%2Fmcp%2Fauth_callback", "evil.example%2Fcb"),
        )
        .header(header::COOKIE, &alice.cookie)
        .body(Body::empty())
        .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Wrong verifier burns the code.
    let code = authorize(&app, &alice, client_id, RESOURCE, "activities:read").await;
    let wrong = "A".repeat(43);
    let (status, error) = token_request(&app, code_body(client_id, &code, &wrong, "")).await;
    assert_eq!(
        (status, &error["error"]),
        (StatusCode::BAD_REQUEST, &json!("invalid_grant"))
    );
    let (status, _) = token_request(&app, code_body(client_id, &code, VERIFIER, "")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "code is single use");

    // Wrong resource at the token endpoint.
    let code = authorize(&app, &alice, client_id, RESOURCE, "activities:read").await;
    let (status, error) = token_request(
        &app,
        code_body(
            client_id,
            &code,
            VERIFIER,
            "&resource=https%3A%2F%2Felsewhere.test%2Fmcp",
        ),
    )
    .await;
    assert_eq!(
        (status, &error["error"]),
        (StatusCode::BAD_REQUEST, &json!("invalid_target"))
    );

    // Pending users cannot authorize; denial goes back as access_denied.
    let pending = runner(&pool, "Pending").await;
    let (status, _, _) = send(
        &app,
        Request::get(authorize_url(client_id, RESOURCE, "activities:read"))
            .header(header::COOKIE, &pending.cookie)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn refresh_rotation_invalidates_the_old_refresh_token() {
    let (app, pool) = app().await;
    let alice = runner(&pool, "Approved").await;
    let (client_id, tokens) = connect(&app, &alice).await;
    assert_eq!(tokens["token_type"], "Bearer");
    assert_eq!(tokens["scope"], "activities:read");
    let refresh = tokens["refresh_token"].as_str().unwrap();
    let body = format!("grant_type=refresh_token&client_id={client_id}&refresh_token={refresh}");
    let (status, rotated) = token_request(&app, body.clone()).await;
    assert_eq!(status, StatusCode::OK);
    assert_ne!(rotated["refresh_token"], tokens["refresh_token"]);
    let (status, error) = token_request(&app, body).await;
    assert_eq!(
        (status, &error["error"]),
        (StatusCode::BAD_REQUEST, &json!("invalid_grant"))
    );
    // Replaying the rotated-out token revokes the whole family, including the rotated pair.
    let (status, _, _) = rpc(
        &app,
        rotated["access_token"].as_str().unwrap(),
        json!({"jsonrpc":"2.0","id":1,"method":"ping"}),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, error) = token_request(
        &app,
        format!(
            "grant_type=refresh_token&client_id={client_id}&refresh_token={}",
            rotated["refresh_token"].as_str().unwrap()
        ),
    )
    .await;
    assert_eq!(
        (status, &error["error"]),
        (StatusCode::BAD_REQUEST, &json!("invalid_grant")),
        "replay revoked the rotated refresh token while its user is still Approved"
    );

    // Suspension deletes tokens; a stale refresh token is refused too.
    sqlx::query("UPDATE users SET status='Suspended' WHERE id=$1")
        .bind(alice.id.to_string())
        .execute(&pool)
        .await
        .unwrap();
    let (status, _, _) = rpc(
        &app,
        rotated["access_token"].as_str().unwrap(),
        json!({"jsonrpc":"2.0","id":1,"method":"ping"}),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, error) = token_request(
        &app,
        format!(
            "grant_type=refresh_token&client_id={client_id}&refresh_token={}",
            rotated["refresh_token"].as_str().unwrap()
        ),
    )
    .await;
    assert_eq!(
        (status, &error["error"]),
        (StatusCode::BAD_REQUEST, &json!("invalid_grant"))
    );
}

#[tokio::test]
async fn a_token_for_another_resource_is_rejected() {
    let (app, pool) = app().await;
    let alice = runner(&pool, "Approved").await;
    sqlx::query("INSERT INTO oauth_access_tokens(token_hash,client_id,user_id,scope,resource,created_at,expires_at) VALUES($1,'c',$2,'activities:read','https://elsewhere.test/mcp',$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&format!("foreign-{}", alice.id)))
        .bind(alice.id.to_string())
        .bind(db::created_at_now())
        .execute(&pool)
        .await
        .unwrap();
    let (status, headers, _) = rpc(
        &app,
        &format!("foreign-{}", alice.id),
        json!({"jsonrpc":"2.0","id":1,"method":"ping"}),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert!(headers.contains_key(header::WWW_AUTHENTICATE));
}

#[tokio::test]
async fn claude_connector_flow_reads_only_the_owners_data() {
    let (app, pool) = app().await;
    let alice = runner(&pool, "Approved").await;
    let bob = runner(&pool, "Approved").await;
    let (activity, date) = import(&pool, &alice).await;
    // Created through the API so it auto-matches the imported run.
    let (status, _, _) = send(
        &app,
        Request::post("/api/v2/plan/workouts")
            .header(header::COOKIE, &alice.cookie)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({"date":date,"kind":"Run","title":"Easy"}).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let (_, alice_tokens) = connect(&app, &alice).await;
    let (_, bob_tokens) = connect(&app, &bob).await;
    let (a, b) = (
        alice_tokens["access_token"].as_str().unwrap(),
        bob_tokens["access_token"].as_str().unwrap(),
    );

    let (status, headers, discovered) = rpc(
        &app,
        a,
        json!({"jsonrpc":"2.0","id":1,"method":"server/discover"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        headers[header::CONTENT_TYPE]
            .to_str()
            .unwrap()
            .starts_with("application/json")
    );
    assert_eq!(discovered["result"]["resultType"], "complete");
    assert_eq!(discovered["result"]["supportedVersions"], json!([PROTOCOL]));
    assert!(discovered["result"]["capabilities"]["tools"].is_object());
    assert_eq!(discovered["result"]["cacheScope"], "private");
    assert!(discovered["result"]["ttlMs"].is_u64());

    let (_, _, listed) = rpc(
        &app,
        a,
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
    )
    .await;
    assert_eq!(listed["result"]["resultType"], "complete");
    assert_eq!(listed["result"]["cacheScope"], "private");
    assert!(listed["result"]["ttlMs"].is_u64());
    let tools = listed["result"]["tools"].as_array().unwrap();
    let names: Vec<_> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert_eq!(
        names,
        [
            "read_skill",
            "list_activities",
            "get_activity",
            "get_activity_samples",
            "get_thresholds",
            "get_plan",
            "get_sync_status",
            "list_shoes",
            "find_races",
            "get_race_cabinet"
        ]
    );
    for tool in tools {
        assert_eq!(tool["annotations"]["readOnlyHint"], true);
        assert_eq!(tool["inputSchema"]["type"], "object");
        assert!(tool.get("title").is_none());
        let description = tool["description"].as_str().unwrap();
        // read_skill carries the skill catalog: a named exception to the under-400 rule.
        if tool["name"] == "read_skill" {
            assert!(description.len() <= 600, "{description}");
        } else {
            assert!(description.len() < 400, "{description}");
        }
        assert!(!description.contains("Reading rules") && !description.contains("LT1"));
    }

    // list_activities
    let mine = payload(&call(&app, a, "list_activities", json!({"from":date,"to":date})).await);
    assert_eq!(mine["activities"].as_array().unwrap().len(), 1);
    assert_eq!(mine["activities"][0]["id"], activity);
    let outside = payload(&call(&app, a, "list_activities", json!({"from":"2099-01-01"})).await);
    assert_eq!(outside["activities"], json!([]));
    let theirs = payload(&call(&app, b, "list_activities", json!({})).await);
    assert_eq!(theirs["activities"], json!([]));
    assert_eq!(
        call(&app, a, "list_activities", json!({"limit":0})).await["isError"],
        true
    );
    assert_eq!(
        call(&app, a, "list_activities", json!({"userId":"x"})).await["isError"],
        true
    );

    // get_activity: schema 2.2.0, samples only on request, never someone else's run.
    let lean = payload(&call(&app, a, "get_activity", json!({"activityId":activity})).await);
    assert_eq!(lean["schemaVersion"], "2.2.0");
    assert_eq!(lean["activities"][0]["id"], activity);
    assert!(lean["activities"][0].get("samples").is_none());
    assert!(lean["activities"][0].get("laps").is_none());
    // includeSamples was dropped: samples come only from get_activity_samples.
    let refused = call(
        &app,
        a,
        "get_activity",
        json!({"activityId":activity,"includeSamples":true}),
    )
    .await;
    assert_eq!(refused["isError"], true);
    let text = lean.to_string();
    assert!(
        !text.contains("routeShape")
            && !text.contains("matchedWorkout")
            && !text.contains("raceName")
            && !text.contains("tilesUrl")
    );
    let denied = call(&app, b, "get_activity", json!({"activityId":activity})).await;
    assert_eq!(denied["isError"], true);
    assert!(error_message(&denied).starts_with("NOT_FOUND:"), "{denied}");
    assert!(!denied.to_string().contains("schemaVersion"));

    // get_thresholds and get_plan
    let thresholds = payload(&call(&app, a, "get_thresholds", json!({})).await);
    assert_eq!(thresholds["current"], Value::Null);
    assert_eq!(thresholds["zoneEdgesBpm"], Value::Null);
    assert!(thresholds.get("latest").is_none() && thresholds.get("trend").is_none());
    let plan = payload(&call(&app, a, "get_plan", json!({"from":date,"to":date})).await);
    assert_eq!(plan["workouts"].as_array().unwrap().len(), 1);
    assert_eq!(plan["workouts"][0]["matchedRunActivityId"], activity);
    assert_eq!(plan["weeks"][0]["actualRuns"], 1);
    let others_plan = payload(&call(&app, b, "get_plan", json!({"from":date,"to":date})).await);
    assert_eq!(others_plan["workouts"], json!([]));
    assert_eq!(others_plan["weeks"][0]["actualRuns"], 0);
    assert_eq!(
        call(&app, a, "get_plan", json!({"from":date})).await["isError"],
        true
    );

    // Protocol errors
    let (_, _, unknown) = rpc(
        &app,
        a,
        json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"nope"}}),
    )
    .await;
    assert_eq!(unknown["error"]["code"], -32602);
    let (_, _, method) = rpc(
        &app,
        a,
        json!({"jsonrpc":"2.0","id":4,"method":"resources/list"}),
    )
    .await;
    assert_eq!(method["error"]["code"], -32601);
}

const METRIC_KEYS: [(&str, &str); 7] = [
    ("pace", "paceSecondsPerKm"),
    ("hr", "heartRateBpm"),
    ("power", "powerWatts"),
    ("cadence", "cadenceStepsPerMinute"),
    ("altitude", "altitudeMeters"),
    ("distance", "distanceMeters"),
    ("speed", "speedMps"),
];

#[tokio::test]
async fn get_activity_samples_returns_recorded_records_refuses_over_cap_and_isolates_owners() {
    let (app, pool) = app().await;
    let (alice, bob) = (
        runner(&pool, "Approved").await,
        runner(&pool, "Approved").await,
    );
    let (activity, _) = import(&pool, &alice).await;
    let (_, a) = connect(&app, &alice).await;
    let (_, b) = connect(&app, &bob).await;
    let (a, b) = (
        a["access_token"].as_str().unwrap(),
        b["access_token"].as_str().unwrap(),
    );

    // Independent oracle: the records the public decoder writes for the imported fixture.
    let mut written = Vec::new();
    garmin_fit_extractor_api::fit::runs::decode_run_to_writer(
        include_bytes!("fixtures/runs/garmin_run.fit"),
        &mut written,
    )
    .unwrap();
    let stored = json_of(&written)["normalized"]["samples"]
        .as_array()
        .unwrap()
        .clone();
    assert!(stored.len() > 3, "fixture has records {stored:?}");
    let (from, to) = (10.0, 70.0);
    let expected: Vec<Value> = stored
        .iter()
        .filter(|s| {
            s["elapsedSeconds"]
                .as_f64()
                .is_some_and(|t| t >= from && t <= to)
        })
        .map(|s| {
            let mut row =
                json!({"elapsedSeconds":s["elapsedSeconds"],"timerRunning":s["timerRunning"]});
            for (_, key) in METRIC_KEYS {
                row[key] = s[key].as_f64().into();
            }
            row
        })
        .collect();
    assert!(!expected.is_empty());

    // 1 s: the records exactly as stored, no aggregation, one `columns` header.
    let columns: Vec<&str> = ["elapsedSeconds", "timerRunning"]
        .into_iter()
        .chain(METRIC_KEYS.map(|(_, key)| key))
        .collect();
    let expected_rows: Vec<Value> = expected
        .iter()
        .map(|row| Value::Array(columns.iter().map(|column| row[*column].clone()).collect()))
        .collect();
    let args =
        json!({"activityId":activity,"fromElapsed":from,"toElapsed":to,"resolutionSeconds":1});
    let one = payload(&call(&app, a, "get_activity_samples", args).await);
    assert_eq!(one["columns"], json!(columns));
    assert_eq!(one["rows"], json!(expected_rows));
    assert!(one["interruptions"].is_array());

    // metrics subset
    let only_hr = payload(
        &call(&app, a, "get_activity_samples", json!({"activityId":activity,"fromElapsed":from,"toElapsed":to,"resolutionSeconds":1,"metrics":["hr"]})).await,
    );
    assert_eq!(
        only_hr["columns"],
        json!(["elapsedSeconds", "timerRunning", "heartRateBpm"])
    );
    assert_eq!(
        only_hr["rows"][0],
        json!([
            expected[0]["elapsedSeconds"],
            expected[0]["timerRunning"],
            expected[0]["heartRateBpm"]
        ])
    );

    // 30 s: aggregated intervals; every metric carries its min and max.
    let thirty = payload(
        &call(
            &app,
            a,
            "get_activity_samples",
            json!({"activityId":activity,"fromElapsed":0,"toElapsed":600,"resolutionSeconds":30}),
        )
        .await,
    );
    let width = thirty["columns"].as_array().unwrap().len();
    assert_eq!(width, 4 + 3 * METRIC_KEYS.len());
    assert_eq!(thirty["columns"][4], "paceSecondsPerKm");
    assert_eq!(thirty["columns"][5], "paceSecondsPerKmMin");
    assert_eq!(thirty["columns"][6], "paceSecondsPerKmMax");
    let rows = thirty["rows"].as_array().unwrap();
    assert!(!rows.is_empty());
    for row in rows {
        let row = row.as_array().unwrap();
        assert_eq!(row.len(), width);
        for metric in 0..METRIC_KEYS.len() {
            let at = 4 + 3 * metric;
            if let (Some(value), Some(low), Some(high)) =
                (row[at].as_f64(), row[at + 1].as_f64(), row[at + 2].as_f64())
            {
                assert!(low - 1e-6 <= value && value <= high + 1e-6, "{row:?}");
            }
        }
    }
    let ten = payload(
        &call(
            &app,
            a,
            "get_activity_samples",
            json!({"activityId":activity,"fromElapsed":0,"toElapsed":60,"resolutionSeconds":10}),
        )
        .await,
    );
    assert!(ten["rows"].as_array().unwrap().len() > rows.len().min(2));

    // The window is 600 s at 1 s and 1,000 / 2,000 / 6,000 s at 5 / 10 / 30 s: exactly the span is
    // served, one more second is an error that names the largest allowed window in seconds.
    for (resolution, span) in [(1, 600), (5, 1000), (10, 2000), (30, 6000)] {
        let at_cap = call(
            &app,
            a,
            "get_activity_samples",
            json!({"activityId":activity,"fromElapsed":0,"toElapsed":span,"resolutionSeconds":resolution}),
        )
        .await;
        assert_eq!(at_cap["isError"], false, "{at_cap}");
        let over = call(
            &app,
            a,
            "get_activity_samples",
            json!({"activityId":activity,"fromElapsed":0,"toElapsed":span + 1,"resolutionSeconds":resolution}),
        )
        .await;
        assert_eq!(over["isError"], true);
        let text = over["content"][0]["text"].as_str().unwrap();
        assert!(
            text.contains(&format!("at most {span} s"))
                && text.contains(&format!("toElapsed at most {span}"))
                && !text.contains("rows"),
            "{text}"
        );
    }
    // Invalid inputs
    for bad in [
        json!({"activityId":activity,"fromElapsed":0,"toElapsed":10,"resolutionSeconds":2}),
        json!({"activityId":activity,"fromElapsed":10,"toElapsed":0,"resolutionSeconds":1}),
        json!({"activityId":activity,"fromElapsed":0,"toElapsed":10,"resolutionSeconds":1,"metrics":["vo2"]}),
        json!({"activityId":"nope","fromElapsed":0,"toElapsed":10,"resolutionSeconds":1}),
    ] {
        assert_eq!(
            call(&app, a, "get_activity_samples", bad).await["isError"],
            true
        );
    }
    // Another user's activity is not found and leaks nothing.
    let theirs = call(
        &app,
        b,
        "get_activity_samples",
        json!({"activityId":activity,"fromElapsed":0,"toElapsed":10,"resolutionSeconds":1}),
    )
    .await;
    assert_eq!(theirs["isError"], true);
    assert!(
        theirs["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("NOT_FOUND")
    );
}

#[tokio::test]
async fn a_window_within_the_limit_is_served_even_past_200_intervals() {
    let (app, pool) = app().await;
    let alice = runner(&pool, "Approved").await;
    let (activity, _) = import_fit(
        &pool,
        &alice,
        include_bytes!("fixtures/runs/garmin_lt_pause.fit"),
    )
    .await;
    let (_, tokens) = connect(&app, &alice).await;
    let access = tokens["access_token"].as_str().unwrap();
    // A window off the interval grid touches 201 intervals; the window is within the 1,000 s limit.
    let window = payload(
        &call(
            &app,
            access,
            "get_activity_samples",
            json!({"activityId":activity,"fromElapsed":2.5,"toElapsed":1002.5,"resolutionSeconds":5,"metrics":["hr"]}),
        )
        .await,
    );
    assert_eq!(window["rows"].as_array().unwrap().len(), 201, "{window}");
}

#[tokio::test]
async fn get_activity_samples_ignores_the_owner_export_lock_and_creates_no_export() {
    let (app, pool) = app().await;
    let alice = runner(&pool, "Approved").await;
    let (activity, _) = import(&pool, &alice).await;
    let (_, a) = connect(&app, &alice).await;
    let a = a["access_token"].as_str().unwrap();
    let owner = alice.id.to_string();
    let exports = || async {
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM runs_exports WHERE owner_id=$1")
            .bind(&owner)
            .fetch_one(&pool)
            .await
            .unwrap()
    };
    let before = exports().await;

    let mut lock = pool.begin().await.unwrap();
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(&owner)
        .execute(&mut *lock)
        .await
        .unwrap();
    let samples = call(
        &app,
        a,
        "get_activity_samples",
        json!({"activityId":activity,"fromElapsed":10,"toElapsed":70,"resolutionSeconds":1,"metrics":["hr"]}),
    )
    .await;
    lock.rollback().await.unwrap();

    assert_eq!(samples["isError"], false, "{samples}");
    let samples = payload(&samples);
    assert_eq!(
        samples["columns"],
        json!(["elapsedSeconds", "timerRunning", "heartRateBpm"])
    );
    assert!(!samples["rows"].as_array().unwrap().is_empty());
    assert_eq!(exports().await, before);
}

async fn http_json(
    app: &axum::Router,
    who: &Runner,
    method: &str,
    uri: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut request = Request::builder()
        .method(method)
        .uri(uri)
        .header(header::COOKIE, &who.cookie);
    let body = match body {
        Some(body) => {
            request = request.header(header::CONTENT_TYPE, "application/json");
            Body::from(body.to_string())
        }
        None => Body::empty(),
    };
    let (status, _, bytes) = send(app, request.body(body).unwrap()).await;
    (status, json_of(&bytes))
}

/// One operation through `apply_plan_changes`.
async fn one_op(app: &axum::Router, access: &str, operation: Value) -> Value {
    call(
        app,
        access,
        "apply_plan_changes",
        json!({"operations":[operation]}),
    )
    .await
}

fn error_message(result: &Value) -> &str {
    assert_eq!(result["isError"], true, "{result}");
    result["content"][0]["text"].as_str().unwrap()
}

#[tokio::test]
async fn plan_write_tools_enforce_scope_authorship_and_owner_isolation() {
    let (app, pool) = app().await;
    let (alice, bob) = (
        runner(&pool, "Approved").await,
        runner(&pool, "Approved").await,
    );
    let (activity, date) = import(&pool, &alice).await;
    let (_, read_only) = connect(&app, &alice).await;
    let (_, write) = connect_with(&app, &alice, "activities:read plan:write").await;
    let (_, bobs) = connect_with(&app, &bob, "activities:read plan:write").await;
    let (ro, rw, b) = (
        read_only["access_token"].as_str().unwrap(),
        write["access_token"].as_str().unwrap(),
        bobs["access_token"].as_str().unwrap(),
    );

    // Scope: a read-only token neither sees nor may call the write tools; the single-item tools are gone.
    let (_, _, listed) = rpc(
        &app,
        ro,
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
    )
    .await;
    let read_names: Vec<_> = listed["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert!(
        !read_names.contains(&"apply_plan_changes")
            && !read_names.contains(&"set_lt_threshold")
            && !read_names.contains(&"set_hr_zones")
            && !read_names.contains(&"set_lt_test_run")
    );
    for (name, arguments) in [
        (
            "apply_plan_changes",
            json!({"operations":[{"op":"delete_workout","id":Uuid::new_v4().to_string()}]}),
        ),
        ("set_lt_threshold", json!({"lthrBpm":160,"reason":"x"})),
        (
            "set_hr_zones",
            json!({"boundariesBpm":[120,140,160,180],"reason":"x"}),
        ),
    ] {
        let (status, headers, _) = rpc(
            &app,
            ro,
            json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":name,"arguments":arguments}}),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{name}");
        assert!(
            headers[header::WWW_AUTHENTICATE]
                .to_str()
                .unwrap()
                .contains("insufficient_scope")
        );
    }
    let (_, _, listed) = rpc(
        &app,
        rw,
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
    )
    .await;
    let names: Vec<_> = listed["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert!(names.contains(&"apply_plan_changes"));
    for removed in [
        "upsert_planned_workout",
        "delete_planned_workout",
        "upsert_training_phase",
        "delete_training_phase",
    ] {
        assert!(!names.contains(&removed), "{removed} has no alias");
        let (_, _, unknown) = rpc(
            &app,
            rw,
            json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":removed,"arguments":{}}}),
        )
        .await;
        assert_eq!(unknown["error"]["code"], -32602, "{removed}");
    }

    // AI-created workout: author AI, validated like HTTP, auto-matched to the imported run.
    let created = payload(
        &one_op(
            &app,
            rw,
            json!({"op":"upsert_workout","date":date,"kind":"Run","title":"AI easy","targetDistanceMeters":5000}),
        )
        .await,
    );
    let ai_id = created["created"][0]["id"].as_str().unwrap().to_owned();
    let plan = plan_of(&app, &alice, &date, &date).await;
    assert_eq!(plan["workouts"][0]["author"], "AI");
    assert_eq!(plan["workouts"][0]["matchedRunActivityId"], activity);
    assert!(plan["workouts"][0]["purpose"].is_null());
    payload(
        &one_op(
            &app,
            rw,
            json!({"op":"upsert_workout","id":ai_id,"date":date,"kind":"Run","title":"AI easy","purpose":"คุมชีพจร"}),
        )
        .await,
    );
    let plan = plan_of(&app, &alice, &date, &date).await;
    assert_eq!(plan["workouts"][0]["purpose"], "คุมชีพจร");
    for bad in [
        json!({"op":"upsert_workout","date":date,"kind":"Run","title":"x","purpose":"y".repeat(201)}),
        json!({"op":"upsert_workout","date":date,"kind":"Run","title":"  "}),
        json!({"op":"upsert_workout","date":"nope","kind":"Run","title":"x"}),
        json!({"op":"upsert_workout","date":date,"kind":"Run","title":"x","targetDurationSeconds":0}),
        json!({"op":"upsert_workout","date":date,"kind":"Run","title":"x","extra":1}),
    ] {
        let result = one_op(&app, rw, bad).await;
        assert!(error_message(&result).contains("\"index\":0"));
    }
    // AI updates its own item freely.
    payload(
        &one_op(
            &app,
            rw,
            json!({"op":"upsert_workout","id":ai_id,"date":date,"kind":"Run","title":"AI tempo"}),
        )
        .await,
    );
    let plan = plan_of(&app, &alice, &date, &date).await;
    assert_eq!(
        (
            plan["workouts"][0]["id"].as_str(),
            plan["workouts"][0]["title"].as_str(),
            plan["workouts"][0]["author"].as_str()
        ),
        (Some(ai_id.as_str()), Some("AI tempo"), Some("AI"))
    );

    // The owner's item: AI needs userConfirmed to edit, and can never delete it.
    let (status, mine) = http_json(
        &app,
        &alice,
        "POST",
        "/api/v2/plan/workouts",
        Some(json!({"date":date,"kind":"Strength","title":"My lift"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let mine_id = mine["id"].as_str().unwrap().to_owned();
    let edit = json!({"op":"upsert_workout","id":mine_id,"date":date,"kind":"Strength","title":"AI changed"});
    let refused = one_op(&app, rw, edit.clone()).await;
    assert!(error_message(&refused).contains("userConfirmed"));
    let mut explicit_false = edit.clone();
    explicit_false["userConfirmed"] = json!(false);
    assert_eq!(one_op(&app, rw, explicit_false).await["isError"], true);
    let plan = plan_of(&app, &alice, &date, &date).await;
    assert!(
        plan["workouts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|w| w["id"] == mine_id.as_str() && w["title"] == "My lift")
    );
    let mut confirm = edit;
    confirm["userConfirmed"] = json!(true);
    payload(&one_op(&app, rw, confirm).await);
    let plan = plan_of(&app, &alice, &date, &date).await;
    let changed = plan["workouts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|w| w["id"] == mine_id.as_str())
        .unwrap();
    assert_eq!(
        (changed["title"].as_str(), changed["author"].as_str()),
        (Some("AI changed"), Some("User"))
    );
    for delete in [
        json!({"op":"delete_workout","id":mine_id}),
        json!({"op":"delete_workout","id":mine_id,"userConfirmed":true}),
    ] {
        assert_eq!(
            one_op(&app, rw, delete).await["isError"],
            true,
            "confirmation never unlocks deleting an owner item"
        );
    }

    // Owner isolation: Bob cannot touch Alice's items, even AI ones.
    for operation in [
        json!({"op":"upsert_workout","id":ai_id,"date":date,"kind":"Run","title":"hijack","userConfirmed":true}),
        json!({"op":"delete_workout","id":ai_id}),
    ] {
        let result = one_op(&app, b, operation).await;
        assert!(error_message(&result).contains("NOT_FOUND"));
    }

    // AI deletes its own workout.
    let deleted = payload(&one_op(&app, rw, json!({"op":"delete_workout","id":ai_id})).await);
    assert_eq!(deleted["deleted"][0]["id"], ai_id.as_str());
    assert_eq!(
        one_op(&app, rw, json!({"op":"delete_workout","id":ai_id})).await["isError"],
        true
    );

    // Phases follow the same rules.
    let phase = payload(
        &one_op(
            &app,
            rw,
            json!({"op":"upsert_phase","name":"Base","startDate":date,"endDate":date}),
        )
        .await,
    );
    let phase_id = phase["created"][0]["id"].as_str().unwrap().to_owned();
    assert_eq!(
        plan_of(&app, &alice, &date, &date).await["phases"][0]["author"],
        "AI"
    );
    assert_eq!(
        one_op(
            &app,
            rw,
            json!({"op":"upsert_phase","name":"x","startDate":"2025-02-02","endDate":"2025-01-01"})
        )
        .await["isError"],
        true
    );
    payload(
        &one_op(
            &app,
            rw,
            json!({"op":"upsert_phase","id":phase_id,"name":"Build","startDate":date,"endDate":date}),
        )
        .await,
    );
    assert_eq!(
        plan_of(&app, &alice, &date, &date).await["phases"][0]["name"],
        "Build"
    );
    assert_eq!(
        one_op(&app, b, json!({"op":"delete_phase","id":phase_id})).await["isError"],
        true
    );
    let (status, user_phase) = http_json(
        &app,
        &alice,
        "POST",
        "/api/v2/plan/phases",
        Some(json!({"name":"Mine","startDate":date,"endDate":date})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let user_phase_id = user_phase["id"].as_str().unwrap().to_owned();
    let take_over =
        json!({"op":"upsert_phase","id":user_phase_id,"name":"AI","startDate":date,"endDate":date});
    assert_eq!(one_op(&app, rw, take_over.clone()).await["isError"], true);
    assert_eq!(
        one_op(&app, rw, json!({"op":"delete_phase","id":user_phase_id})).await["isError"],
        true
    );
    let mut confirmed = take_over;
    confirmed["userConfirmed"] = json!(true);
    payload(&one_op(&app, rw, confirmed).await);
    let deleted = payload(&one_op(&app, rw, json!({"op":"delete_phase","id":phase_id})).await);
    assert_eq!(deleted["deleted"][0]["id"], phase_id.as_str());
}

#[tokio::test]
async fn an_mcp_workout_update_without_a_run_type_keeps_the_stored_one() {
    let (app, pool) = app().await;
    let alice = runner(&pool, "Approved").await;
    let (_, write) = connect_with(&app, &alice, "activities:read plan:write").await;
    let rw = write["access_token"].as_str().unwrap();
    let date = "2031-05-05";

    let (status, run_type) = http_json(
        &app,
        &alice,
        "POST",
        "/api/v2/run-types",
        Some(json!({"name":"Threshold Wednesday"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{run_type}");
    let run_type_id = run_type["id"].as_str().unwrap().to_owned();
    let (status, mine) = http_json(
        &app,
        &alice,
        "POST",
        "/api/v2/plan/workouts",
        Some(json!({"date":date,"kind":"Run","title":"Tempo run","runTypeId":run_type_id})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{mine}");
    let id = mine["id"].as_str().unwrap().to_owned();

    // The MCP op names no run type: the stored one survives (the runner's own item needs userConfirmed).
    payload(
        &one_op(
            &app,
            rw,
            json!({"op":"upsert_workout","id":id,"date":date,"kind":"Run","title":"Tempo run edited","userConfirmed":true}),
        )
        .await,
    );
    let plan = plan_of(&app, &alice, date, date).await;
    assert_eq!(plan["workouts"][0]["title"], "Tempo run edited");
    assert_eq!(plan["workouts"][0]["runTypeId"], run_type_id.as_str());

    // An explicit null still clears it.
    payload(
        &one_op(
            &app,
            rw,
            json!({"op":"upsert_workout","id":id,"date":date,"kind":"Run","title":"Tempo run edited","runTypeId":null,"userConfirmed":true}),
        )
        .await,
    );
    let plan = plan_of(&app, &alice, date, date).await;
    assert!(plan["workouts"][0]["runTypeId"].is_null());
}

async fn plan_of(app: &axum::Router, who: &Runner, from: &str, to: &str) -> Value {
    http_json(
        app,
        who,
        "GET",
        &format!("/api/v2/plan?from={from}&to={to}"),
        None,
    )
    .await
    .1
}

#[tokio::test]
async fn apply_plan_changes_saves_a_valid_batch_and_is_offered_only_with_plan_scope() {
    let (app, pool) = app().await;
    let alice = runner(&pool, "Approved").await;
    let (_, read_only) = connect(&app, &alice).await;
    let (_, write) = connect_with(&app, &alice, "activities:read plan:write").await;
    let (ro, rw) = (
        read_only["access_token"].as_str().unwrap(),
        write["access_token"].as_str().unwrap(),
    );
    let (date, later) = ("2031-03-03", "2031-03-09");

    let (_, _, listed) = rpc(
        &app,
        ro,
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
    )
    .await;
    assert!(
        listed["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .all(|t| t["name"] != "apply_plan_changes")
    );
    let (status, headers, _) = rpc(
        &app,
        ro,
        json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"apply_plan_changes","arguments":{"operations":[{"op":"delete_workout","id":Uuid::new_v4().to_string()}]}}}),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(
        headers[header::WWW_AUTHENTICATE]
            .to_str()
            .unwrap()
            .contains("insufficient_scope")
    );

    let (_, _, listed) = rpc(
        &app,
        rw,
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
    )
    .await;
    let tool = listed["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == "apply_plan_changes")
        .expect("listed with plan scope")
        .clone();
    assert_eq!(tool["annotations"]["readOnlyHint"], false);
    assert_eq!(tool["annotations"]["destructiveHint"], true);
    let (_, _, init) = rpc(
        &app,
        rw,
        json!({"jsonrpc":"2.0","id":1,"method":"server/discover"}),
    )
    .await;
    assert!(
        init["result"]["instructions"]
            .as_str()
            .unwrap()
            .contains("read_skill")
    );

    // A whole batch: creates of both kinds, with purpose, then update and delete of earlier AI items.
    let first = payload(
        &call(
            &app,
            rw,
            "apply_plan_changes",
            json!({"operations":[
                {"op":"upsert_workout","date":date,"kind":"Run","title":"Easy","purpose":"คุมชีพจร","targetDistanceMeters":5000},
                {"op":"upsert_workout","date":later,"kind":"Rest","title":"Rest day"},
                {"op":"upsert_phase","name":"Base","startDate":date,"endDate":later},
            ]}),
        )
        .await,
    );
    let created = first["created"].as_array().unwrap();
    assert_eq!(
        created
            .iter()
            .map(|c| (c["index"].as_u64().unwrap(), c["kind"].as_str().unwrap()))
            .collect::<Vec<_>>(),
        [(0, "workout"), (1, "workout"), (2, "phase")]
    );
    assert!(
        first["updated"].as_array().unwrap().is_empty()
            && first["deleted"].as_array().unwrap().is_empty()
    );
    let plan = plan_of(&app, &alice, date, later).await;
    let easy = plan["workouts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|w| w["title"] == "Easy")
        .unwrap();
    assert_eq!(
        (easy["purpose"].as_str(), easy["author"].as_str()),
        (Some("คุมชีพจร"), Some("AI"))
    );
    assert_eq!(plan["workouts"].as_array().unwrap().len(), 2);
    assert_eq!(plan["phases"][0]["name"], "Base");
    assert_eq!(plan["phases"][0]["author"], "AI");

    let (easy_id, rest_id, phase_id) = (
        created[0]["id"].as_str().unwrap(),
        created[1]["id"].as_str().unwrap(),
        created[2]["id"].as_str().unwrap(),
    );
    let second = payload(
        &call(
            &app,
            rw,
            "apply_plan_changes",
            json!({"operations":[
                {"op":"upsert_workout","id":easy_id,"date":date,"kind":"Run","title":"Tempo","purpose":"ฝึกความเร็ว"},
                {"op":"delete_workout","id":rest_id},
                {"op":"upsert_phase","id":phase_id,"name":"Build","startDate":date,"endDate":later},
            ]}),
        )
        .await,
    );
    assert_eq!(second["updated"].as_array().unwrap().len(), 2);
    assert_eq!(
        (
            second["deleted"][0]["index"].as_u64(),
            second["deleted"][0]["id"].as_str()
        ),
        (Some(1), Some(rest_id))
    );
    let plan = plan_of(&app, &alice, date, later).await;
    assert_eq!(plan["workouts"].as_array().unwrap().len(), 1);
    assert_eq!(
        (
            plan["workouts"][0]["title"].as_str(),
            plan["workouts"][0]["purpose"].as_str()
        ),
        (Some("Tempo"), Some("ฝึกความเร็ว"))
    );
    assert_eq!(plan["phases"][0]["name"], "Build");
}

#[tokio::test]
async fn apply_plan_changes_saves_nothing_when_any_operation_fails() {
    let (app, pool) = app().await;
    let alice = runner(&pool, "Approved").await;
    let (_, write) = connect_with(&app, &alice, "activities:read plan:write").await;
    let rw = write["access_token"].as_str().unwrap();
    let date = "2031-04-07";

    let (_, mine) = http_json(
        &app,
        &alice,
        "POST",
        "/api/v2/plan/workouts",
        Some(json!({"date":date,"kind":"Strength","title":"My lift"})),
    )
    .await;
    let mine_id = mine["id"].as_str().unwrap();
    let (_, my_phase) = http_json(
        &app,
        &alice,
        "POST",
        "/api/v2/plan/phases",
        Some(json!({"name":"Mine","startDate":date,"endDate":date})),
    )
    .await;
    let my_phase_id = my_phase["id"].as_str().unwrap();
    let good = json!({"op":"upsert_workout","date":date,"kind":"Run","title":"AI run"});
    let errors_of = |result: &Value| -> Vec<(u64, String)> {
        assert_eq!(result["isError"], true, "{result}");
        let text = result["content"][0]["text"].as_str().unwrap();
        let json = text
            .split_once("nothing was saved. ")
            .expect("batch error")
            .1;
        serde_json::from_str::<Value>(json).unwrap()["errors"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| {
                (
                    e["index"].as_u64().unwrap(),
                    e["reason"].as_str().unwrap().to_owned(),
                )
            })
            .collect()
    };
    let unchanged = || async {
        let plan = plan_of(&app, &alice, date, date).await;
        (
            plan["workouts"].as_array().unwrap().len(),
            plan["phases"].as_array().unwrap().len(),
        )
    };

    // Validation: invalid body (index 1) and unknown field (index 3); the good ones around them are not saved.
    let result = call(
        &app,
        rw,
        "apply_plan_changes",
        json!({"operations":[
            good,
            {"op":"upsert_workout","date":date,"kind":"Run","title":"  "},
            {"op":"upsert_phase","name":"Ok","startDate":date,"endDate":date},
            {"op":"upsert_phase","name":"x","startDate":date,"endDate":date,"bogus":1},
            {"op":"explode"},
        ]}),
    )
    .await;
    let errors = errors_of(&result);
    assert_eq!(
        errors.iter().map(|(i, _)| *i).collect::<Vec<_>>(),
        [1, 3, 4]
    );
    assert!(errors[0].1.contains("title"));
    assert_eq!(
        unchanged().await,
        (1, 1),
        "only the owner's own items exist"
    );

    // Authorship: editing a user item without userConfirmed, and deleting user items, roll back the rest.
    let result = call(
        &app,
        rw,
        "apply_plan_changes",
        json!({"operations":[
            good,
            {"op":"upsert_workout","id":mine_id,"date":date,"kind":"Strength","title":"AI changed"},
            {"op":"delete_workout","id":mine_id},
            {"op":"delete_phase","id":my_phase_id},
            {"op":"delete_workout","id":Uuid::new_v4().to_string()},
        ]}),
    )
    .await;
    let errors = errors_of(&result);
    assert_eq!(
        errors.iter().map(|(i, _)| *i).collect::<Vec<_>>(),
        [1, 2, 3, 4]
    );
    assert!(errors[0].1.contains("userConfirmed"));
    let plan = plan_of(&app, &alice, date, date).await;
    assert_eq!(unchanged().await, (1, 1));
    assert_eq!(plan["workouts"][0]["title"], "My lift");

    // With the owner's confirmation the edit goes through together with the rest.
    let result = payload(
        &call(
            &app,
            rw,
            "apply_plan_changes",
            json!({"operations":[
                good,
                {"op":"upsert_workout","id":mine_id,"date":date,"kind":"Strength","title":"AI changed","userConfirmed":true},
            ]}),
        )
        .await,
    );
    assert_eq!(
        (
            result["created"].as_array().unwrap().len(),
            result["updated"].as_array().unwrap().len()
        ),
        (1, 1)
    );
    assert_eq!(unchanged().await, (2, 1));

    // Size: 0 and 101 operations are refused whole.
    for count in [0usize, 101] {
        let operations =
            vec![json!({"op":"upsert_phase","name":"P","startDate":date,"endDate":date}); count];
        let refused = call(
            &app,
            rw,
            "apply_plan_changes",
            json!({"operations":operations}),
        )
        .await;
        assert_eq!(refused["isError"], true);
        assert!(
            refused["content"][0]["text"]
                .as_str()
                .unwrap()
                .contains("1-100")
        );
    }
    assert_eq!(unchanged().await, (2, 1));
    let hundred =
        vec![json!({"op":"upsert_phase","name":"P","startDate":date,"endDate":date}); 100];
    payload(
        &call(
            &app,
            rw,
            "apply_plan_changes",
            json!({"operations":hundred}),
        )
        .await,
    );
    assert_eq!(unchanged().await, (2, 101));
}

#[tokio::test]
async fn apply_plan_changes_lets_later_operations_use_refs_of_earlier_creates() {
    let (app, pool) = app().await;
    let alice = runner(&pool, "Approved").await;
    let (_, write) = connect_with(&app, &alice, "activities:read plan:write").await;
    let rw = write["access_token"].as_str().unwrap();
    let (date, later) = ("2031-05-05", "2031-05-11");
    let counts = || async {
        let plan = plan_of(&app, &alice, date, later).await;
        (
            plan["workouts"].as_array().unwrap().len(),
            plan["phases"].as_array().unwrap().len(),
        )
    };

    // Create a phase and workouts together, then change and delete them through their refs.
    let result = payload(
        &call(
            &app,
            rw,
            "apply_plan_changes",
            json!({"operations":[
                {"op":"upsert_phase","ref":"block","name":"Base","startDate":date,"endDate":later},
                {"op":"upsert_workout","ref":"long","date":date,"kind":"Run","title":"Long"},
                {"op":"upsert_workout","ref":"temp","date":later,"kind":"Run","title":"Temp"},
                {"op":"upsert_workout","id":"long","date":date,"kind":"Run","title":"Long easy","purpose":"สร้างฐาน"},
                {"op":"delete_workout","id":"temp"},
                {"op":"upsert_phase","id":"block","name":"Base 1","startDate":date,"endDate":later},
            ]}),
        )
        .await,
    );
    let refs = result["refs"].as_object().unwrap();
    assert_eq!(refs.len(), 3);
    let created = result["created"].as_array().unwrap();
    for entry in created {
        assert_eq!(refs[entry["ref"].as_str().unwrap()], entry["id"]);
    }
    assert_eq!(result["updated"].as_array().unwrap().len(), 2);
    assert_eq!(result["deleted"][0]["id"], refs["temp"]);
    let plan = plan_of(&app, &alice, date, later).await;
    assert_eq!(counts().await, (1, 1));
    assert_eq!(plan["workouts"][0]["id"], refs["long"]);
    assert_eq!(
        (
            plan["workouts"][0]["title"].as_str(),
            plan["workouts"][0]["purpose"].as_str()
        ),
        (Some("Long easy"), Some("สร้างฐาน"))
    );
    assert_eq!(plan["phases"][0]["name"], "Base 1");

    // Unknown, forward, duplicate, wrong-kind and update-with-ref all fail with their index; nothing is saved.
    let failing = json!({"operations":[
        {"op":"upsert_workout","ref":"ok","date":date,"kind":"Run","title":"fine"},
        {"op":"delete_workout","id":"nowhere"},
        {"op":"upsert_workout","id":"later","date":date,"kind":"Run","title":"too early"},
        {"op":"upsert_workout","ref":"later","date":date,"kind":"Run","title":"late"},
        {"op":"upsert_workout","ref":"ok","date":date,"kind":"Run","title":"again"},
        {"op":"delete_phase","id":"ok"},
        {"op":"upsert_workout","id":refs["long"],"ref":"x","date":date,"kind":"Run","title":"both"},
    ]});
    let refused = call(&app, rw, "apply_plan_changes", failing).await;
    assert_eq!(refused["isError"], true);
    let text = refused["content"][0]["text"].as_str().unwrap();
    let errors =
        serde_json::from_str::<Value>(text.split_once("nothing was saved. ").unwrap().1).unwrap();
    let indexes: Vec<u64> = errors["errors"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["index"].as_u64().unwrap())
        .collect();
    assert_eq!(indexes, [1, 2, 4, 5, 6]);
    assert_eq!(counts().await, (1, 1));
}

const GARMIN_KEY: &str = "mcp-sync-test-personal-api-key-1234567890";
const RUN_FIT: &[u8] = include_bytes!("fixtures/runs/garmin_run.fit");
const TREADMILL_FIT: &[u8] = include_bytes!("fixtures/runs/garmin_treadmill.fit");

#[derive(Default)]
struct GarminStub {
    /// (activity id, date, zip)
    activities: Mutex<Vec<(i64, String, Vec<u8>)>>,
    search_delay_ms: AtomicUsize,
}

fn day(offset: i64) -> String {
    (chrono::Utc::now().date_naive() + chrono::Duration::days(offset)).to_string()
}

fn zipped(id: i64, fit: &[u8]) -> Vec<u8> {
    let mut out = std::io::Cursor::new(Vec::new());
    let mut zip = zip::ZipWriter::new(&mut out);
    zip.start_file(
        format!("{id}_ACTIVITY.fit"),
        zip::write::SimpleFileOptions::default(),
    )
    .unwrap();
    zip.write_all(fit).unwrap();
    zip.finish().unwrap();
    out.into_inner()
}

/// A minimal Garmin Personal API: key exchange, activity types, search and download.
async fn garmin_stub() -> (String, Arc<GarminStub>) {
    let shared = Arc::new(GarminStub::default());
    async fn token() -> String {
        let exp = (chrono::Utc::now() + chrono::Duration::hours(24)).timestamp();
        format!(
            "eyJhbGciOiJub25lIn0.{}.sig",
            URL_SAFE_NO_PAD.encode(json!({"exp": exp}).to_string())
        )
    }
    async fn types() -> axum::Json<Value> {
        axum::Json(json!([{"key":"running","parent":null}]))
    }
    async fn search(
        State(s): State<Arc<GarminStub>>,
        Query(q): Query<HashMap<String, String>>,
    ) -> axum::response::Response {
        tokio::time::sleep(std::time::Duration::from_millis(
            s.search_delay_ms.load(Ordering::SeqCst) as u64,
        ))
        .await;
        let (from, to) = (q["startDate"].clone(), q["endDate"].clone());
        let (start, limit): (usize, usize) =
            (q["start"].parse().unwrap(), q["limit"].parse().unwrap());
        let page: Vec<Value> = s
            .activities
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, date, _)| *date >= from && *date <= to)
            .skip(start)
            .take(limit)
            .map(|(id, _, _)| json!({"activityId": id, "activityType": {"typeKey": "running"}}))
            .collect();
        axum::Json(page).into_response()
    }
    async fn download(
        State(s): State<Arc<GarminStub>>,
        Path(id): Path<i64>,
    ) -> axum::response::Response {
        match s
            .activities
            .lock()
            .unwrap()
            .iter()
            .find(|(a, _, _)| *a == id)
        {
            Some((_, _, zip)) => zip.clone().into_response(),
            None => StatusCode::NOT_FOUND.into_response(),
        }
    }
    let stub = Router::new()
        .route(
            "/personalapitoken-service/personal-api/personal-api-key/token",
            post(token),
        )
        .route(
            "/activity-service/activity/activityTypes/simple",
            get(types),
        )
        .route(
            "/activitylist-service/activities/search/activities",
            get(search),
        )
        .route("/download-service/files/activity/{id}", get(download))
        .with_state(shared.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, stub).await.unwrap() });
    (base, shared)
}

async fn save_garmin_key(app: &axum::Router, who: &Runner) {
    let (status, body) = http_json(
        app,
        who,
        "PUT",
        "/api/v2/garmin/connection",
        Some(json!({"apiKey": GARMIN_KEY, "keyExpiresOn": day(90)})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

/// The web button: a first import must exist before the AI may run an incremental sync.
async fn web_backfill(app: &axum::Router, who: &Runner) {
    let (status, job) = http_json(
        app,
        who,
        "POST",
        "/api/v2/garmin/sync",
        Some(json!({"kind":"backfill","from":day(-5),"to":day(0)})),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{job}");
    for _ in 0..200 {
        let (_, latest) = http_json(app, who, "GET", "/api/v2/garmin/sync/latest", None).await;
        if !matches!(latest["job"]["state"].as_str(), Some("queued" | "running")) {
            assert_eq!(latest["job"]["state"], "succeeded", "{latest}");
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    panic!("backfill did not finish");
}

fn error_text(result: &Value) -> String {
    assert_eq!(result["isError"], true, "{result}");
    result["content"][0]["text"].as_str().unwrap().to_owned()
}

#[tokio::test]
async fn sync_tools_pull_incrementally_rate_limit_and_report_status() {
    let (base, garmin) = garmin_stub().await;
    let (app, pool) = app_with(GarminConfig {
        encryption_key: Some([7u8; 32]),
        base_url: base,
        mcp_sync_wait: std::time::Duration::from_secs(2),
    })
    .await;
    let (alice, carol) = (
        runner(&pool, "Approved").await,
        runner(&pool, "Approved").await,
    );
    garmin
        .activities
        .lock()
        .unwrap()
        .push((1001, day(-2), zipped(1001, RUN_FIT)));
    save_garmin_key(&app, &alice).await;
    web_backfill(&app, &alice).await;
    let (_, sync) = connect_with(&app, &alice, "activities:read garmin:sync").await;
    let (_, only_read) = connect(&app, &alice).await;
    let (_, only_sync) = connect_with(&app, &alice, "garmin:sync").await;
    let (_, carols) = connect_with(&app, &carol, "activities:read garmin:sync").await;
    let (s, ro, so, c) = (
        sync["access_token"].as_str().unwrap(),
        only_read["access_token"].as_str().unwrap(),
        only_sync["access_token"].as_str().unwrap(),
        carols["access_token"].as_str().unwrap(),
    );

    // Scope: reading status needs activities:read or garmin:sync; starting a sync needs garmin:sync.
    let (status, headers, _) = rpc(&app, ro, json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"sync_garmin","arguments":{}}})).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(
        headers[header::WWW_AUTHENTICATE]
            .to_str()
            .unwrap()
            .contains("insufficient_scope")
    );
    let (_, _, listed) = rpc(
        &app,
        ro,
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
    )
    .await;
    let names: Vec<_> = listed["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap().to_owned())
        .collect();
    assert!(
        names.contains(&"get_sync_status".to_owned()) && !names.contains(&"sync_garmin".to_owned())
    );
    for token in [ro, so] {
        let status = payload(&call(&app, token, "get_sync_status", json!({})).await);
        assert_eq!(status["job"]["kind"], "backfill");
        assert!(status["lastSuccessSyncAt"].is_string());
    }
    let (_, _, listed) = rpc(
        &app,
        s,
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
    )
    .await;
    let sync_tool = listed["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == "sync_garmin")
        .unwrap()
        .clone();
    assert_eq!(
        (
            &sync_tool["annotations"]["readOnlyHint"],
            &sync_tool["annotations"]["destructiveHint"],
            &sync_tool["annotations"]["openWorldHint"]
        ),
        (&json!(false), &json!(false), &json!(true))
    );
    assert!(
        sync_tool["inputSchema"]["properties"]
            .as_object()
            .unwrap()
            .is_empty(),
        "incremental only: no date range"
    );

    // No date range through the AI.
    assert_eq!(
        call(&app, s, "sync_garmin", json!({"from":day(-30)})).await["isError"],
        true
    );
    assert_eq!(
        call(&app, s, "sync_garmin", json!({"kind":"backfill"})).await["isError"],
        true
    );

    // Completes within the wait: Import Result counts, same job as the web button.
    garmin
        .activities
        .lock()
        .unwrap()
        .push((1002, day(0), zipped(1002, TREADMILL_FIT)));
    let done = payload(&call(&app, s, "sync_garmin", json!({})).await);
    assert_eq!(done["completed"], true, "{done}");
    assert_eq!(done["job"]["kind"], "incremental");
    assert_eq!(done["job"]["state"], "succeeded");
    assert_eq!(done["job"]["counts"]["imported"], 1, "{done}");
    // Incremental window: from the last success minus one day, never the whole history.
    assert!(done["job"]["from"].as_str().unwrap() >= day(-1).as_str());
    let jobs: i64 = sqlx::query_scalar("SELECT count(*) FROM garmin_sync_jobs WHERE owner_id=$1")
        .bind(alice.id.to_string())
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(jobs, 2);

    // The claim shows up for the web as the time the next incremental sync is allowed.
    let (_, latest) = http_json(&app, &alice, "GET", "/api/v2/garmin/sync/latest", None).await;
    let next = chrono::DateTime::parse_from_rfc3339(
        latest["nextIncrementalAt"].as_str().expect("a timestamp"),
    )
    .unwrap();
    let ahead = (next.with_timezone(&chrono::Utc) - chrono::Utc::now()).num_seconds();
    assert!((290..=300).contains(&ahead), "{ahead}");

    // Second call inside 5 minutes: refused with the seconds to wait; no job started.
    let text = error_text(&call(&app, s, "sync_garmin", json!({})).await);
    let seconds: i64 = text
        .split("again in ")
        .nth(1)
        .and_then(|r| r.split(' ').next())
        .and_then(|n| n.parse().ok())
        .unwrap_or_else(|| panic!("seconds in {text}"));
    assert!((1..=300).contains(&seconds), "{text}");
    let jobs: i64 = sqlx::query_scalar("SELECT count(*) FROM garmin_sync_jobs WHERE owner_id=$1")
        .bind(alice.id.to_string())
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(jobs, 2);

    // A slow Garmin: after the wait the call answers with the job id; get_sync_status follows it.
    sqlx::query("UPDATE garmin_connections SET last_mcp_sync_at=now()-interval '6 minutes' WHERE owner_id=$1").bind(alice.id.to_string()).execute(&pool).await.unwrap();
    garmin
        .activities
        .lock()
        .unwrap()
        .push((1003, day(0), zipped(1003, RUN_FIT)));
    garmin.search_delay_ms.store(3000, Ordering::SeqCst);
    let pending = payload(&call(&app, s, "sync_garmin", json!({})).await);
    assert_eq!(pending["completed"], false, "{pending}");
    let job_id = pending["jobId"].as_str().unwrap().to_owned();
    assert!(matches!(
        pending["state"].as_str(),
        Some("queued" | "running")
    ));
    assert!(
        pending["message"]
            .as_str()
            .unwrap()
            .contains("get_sync_status")
    );
    let mut finished = Value::Null;
    for _ in 0..100 {
        finished = payload(&call(&app, so, "get_sync_status", json!({"jobId":job_id})).await);
        if !matches!(
            finished["job"]["state"].as_str(),
            Some("queued" | "running")
        ) {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    }
    assert_eq!(finished["job"]["id"], job_id.as_str());
    assert_eq!(finished["job"]["state"], "succeeded", "{finished}");
    // The same job is also what the web sees.
    let (_, latest) = http_json(&app, &alice, "GET", "/api/v2/garmin/sync/latest", None).await;
    assert_eq!(latest["job"]["id"], job_id.as_str());
    assert_eq!(
        call(
            &app,
            s,
            "get_sync_status",
            json!({"jobId":Uuid::new_v4().to_string()})
        )
        .await["isError"],
        true
    );
    assert_eq!(
        call(&app, s, "get_sync_status", json!({"jobId":"nope"})).await["isError"],
        true
    );

    // No key: an error that tells the runner to set it in Settings, in Thai and English.
    let text = error_text(&call(&app, c, "sync_garmin", json!({})).await);
    assert!(text.contains("Settings") && text.contains("ตั้งค่า"), "{text}");
    // Expired key.
    sqlx::query("UPDATE garmin_connections SET key_expires_on=(now()-interval '2 days')::date, last_mcp_sync_at=NULL WHERE owner_id=$1").bind(alice.id.to_string()).execute(&pool).await.unwrap();
    let text = error_text(&call(&app, s, "sync_garmin", json!({})).await);
    assert!(text.contains("Settings") && text.contains("ตั้งค่า"), "{text}");
    // A rejected attempt does not use up the rate limit.
    let used: Option<String> = sqlx::query_scalar(
        "SELECT last_mcp_sync_at::text FROM garmin_connections WHERE owner_id=$1",
    )
    .bind(alice.id.to_string())
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(used.is_none());
}

#[tokio::test]
async fn consent_grants_only_the_scopes_the_user_ticked() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (activity, date) = import(&pool, &who).await;
    let all = "activities:read plan:write garmin:sync races:write";
    let client_id = cimd_client_id().to_owned();

    // One checkbox per requested scope: read is required, the others are optional.
    let (_, _, page) = send(
        &app,
        Request::get(authorize_url(&client_id, RESOURCE, all))
            .header(header::COOKIE, &who.cookie)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    let page = String::from_utf8(page).unwrap();
    assert!(
        page.contains(r#"name="scope:activities:read" checked disabled"#),
        "{page}"
    );
    assert!(
        page.contains(r#"name="scope:plan:write" checked>"#),
        "{page}"
    );
    assert!(
        page.contains(r#"name="scope:garmin:sync" checked>"#),
        "{page}"
    );

    assert!(
        page.contains(r#"name="scope:races:write" checked>"#)
            && page.contains("เพิ่มและแก้ไขงานวิ่งที่ทุกคนเห็น"),
        "{page}"
    );

    // The user unticks garmin:sync and races:write.
    let code = authorize_ticking(&app, &who, &client_id, RESOURCE, all, "plan:write").await;
    let (status, tokens) = token_request(&app, code_body(&client_id, &code, VERIFIER, "")).await;
    assert_eq!(status, StatusCode::OK, "{tokens}");
    assert_eq!(tokens["scope"], "activities:read plan:write");
    let access = tokens["access_token"].as_str().unwrap();

    let (_, _, listed) = rpc(
        &app,
        access,
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
    )
    .await;
    let names: Vec<&str> = listed["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| tool["name"].as_str().unwrap())
        .collect();
    assert!(names.contains(&"apply_plan_changes") && names.contains(&"get_activity"));
    assert!(!names.contains(&"sync_garmin"), "{names:?}");
    // A grant without races:write still reads races.
    assert!(names.contains(&"find_races") && !names.contains(&"apply_race_changes"));

    let written = payload(
        &call(
            &app,
            access,
            "apply_plan_changes",
            json!({"operations":[{"op":"upsert_workout","date":date,"kind":"Run","title":"Granted"}]}),
        )
        .await,
    );
    let plan = payload(&call(&app, access, "get_plan", json!({"from":date,"to":date})).await);
    assert_eq!(plan["workouts"][0]["author"], "AI");
    assert_eq!(plan["workouts"][0]["matchedRunActivityId"], activity);
    assert_eq!(written["created"][0]["kind"], "workout");
    let (status, headers, _) = rpc(
        &app,
        access,
        json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"sync_garmin","arguments":{}}}),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let challenge = headers[header::WWW_AUTHENTICATE].to_str().unwrap();
    assert!(
        challenge.contains("insufficient_scope")
            && challenge.contains("activities:read plan:write garmin:sync"),
        "{challenge}"
    );

    // Unticking everything optional grants read only.
    let code = authorize_ticking(&app, &who, &client_id, RESOURCE, all, "").await;
    let (_, tokens) = token_request(&app, code_body(&client_id, &code, VERIFIER, "")).await;
    assert_eq!(tokens["scope"], "activities:read");
}

async fn web(
    app: &axum::Router,
    who: &Runner,
    method: &str,
    path: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::COOKIE, &who.cookie);
    if body.is_some() {
        request = request.header(header::CONTENT_TYPE, "application/json");
    }
    let (status, _, bytes) = send(
        app,
        request
            .body(Body::from(body.map(|b| b.to_string()).unwrap_or_default()))
            .unwrap(),
    )
    .await;
    (status, json_of(&bytes))
}

#[tokio::test]
async fn lt_tools_share_the_web_rules_need_plan_scope_and_report_threshold_and_zones() {
    let (app, pool) = app().await;
    let (web_runner, mcp_runner) = (
        runner(&pool, "Approved").await,
        runner(&pool, "Approved").await,
    );
    let fit = include_bytes!("fixtures/runs/garmin_lt_test.fit");
    let (web_run, _) = import_fit(&pool, &web_runner, fit).await;
    let (mcp_run, _) = import_fit(&pool, &mcp_runner, fit).await;
    let (_, read_only) = connect(&app, &mcp_runner).await;
    let (_, planner) = connect_with(&app, &mcp_runner, "activities:read plan:write").await;
    let (ro, rw) = (
        read_only["access_token"].as_str().unwrap(),
        planner["access_token"].as_str().unwrap(),
    );

    // Scope: without plan:write the tools are neither listed nor callable.
    let names = |listed: &Value| -> Vec<String> {
        listed["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|tool| tool["name"].as_str().unwrap().to_owned())
            .collect()
    };
    let (_, _, listed) = rpc(
        &app,
        ro,
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
    )
    .await;
    assert!(!names(&listed).iter().any(|name| name.starts_with("set_lt")));
    let (_, _, listed) = rpc(
        &app,
        rw,
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
    )
    .await;
    assert!(names(&listed).contains(&"set_lt_test_run".to_owned()));
    assert!(names(&listed).contains(&"set_lt_threshold".to_owned()));
    for (name, arguments) in [
        ("set_lt_test_run", json!({"activityId":mcp_run})),
        ("set_lt_threshold", json!({"lthrBpm":160,"reason":"x"})),
    ] {
        let (status, headers, _) = rpc(
            &app,
            ro,
            json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":name,"arguments":arguments}}),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{name}");
        assert!(
            headers[header::WWW_AUTHENTICATE]
                .to_str()
                .unwrap()
                .contains("insufficient_scope")
        );
    }

    // set_lt_test_run saves what the web saves for the same run.
    let (status, saved) = web(
        &app,
        &web_runner,
        "POST",
        "/api/v2/lt/tests",
        Some(json!({"activityId":web_run})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{saved}");
    let by_ai = payload(&call(&app, rw, "set_lt_test_run", json!({"activityId":mcp_run})).await);
    for key in [
        "lthrBpm",
        "ltPaceSecondsPerKm",
        "window",
        "movingSeconds",
        "status",
        "checks",
        "note",
        "confirmed",
    ] {
        assert_eq!(by_ai["test"][key], saved["test"][key], "{key}");
    }
    assert_eq!(by_ai["current"]["source"], "latest-test");
    assert_eq!(by_ai["current"]["lthrBpm"], saved["current"]["lthrBpm"]);
    assert_eq!(by_ai["current"]["note"], saved["test"]["note"]);
    let (_, preview) = web(
        &app,
        &web_runner,
        "POST",
        "/api/v2/lt/preview",
        Some(json!({"activityId":web_run})),
    )
    .await;
    assert_eq!(by_ai["test"]["lthrBpm"], preview["preview"]["lthrBpm"]);
    // Another owner's run is not found; a bad start minute is refused.
    assert_eq!(
        call(&app, rw, "set_lt_test_run", json!({"activityId":web_run})).await["isError"],
        true
    );
    assert_eq!(
        call(
            &app,
            rw,
            "set_lt_test_run",
            json!({"activityId":mcp_run,"windowStartMinute":-1})
        )
        .await["isError"],
        true
    );

    // set_lt_threshold needs a reason.
    for arguments in [
        json!({"lthrBpm":170}),
        json!({"lthrBpm":170,"reason":""}),
        json!({"lthrBpm":170,"reason":"   "}),
    ] {
        assert_eq!(
            call(&app, rw, "set_lt_threshold", arguments).await["isError"],
            true
        );
    }
    let set = payload(
        &call(
            &app,
            rw,
            "set_lt_threshold",
            json!({"lthrBpm":170,"reason":"Runner asked for 170 after a race"}),
        )
        .await,
    );
    assert_eq!(set["current"]["source"], "ai");
    assert_eq!(
        set["current"]["reason"],
        "Runner asked for 170 after a race"
    );

    // Read tool: value, source, test date and zone edges; the web shows the same source.
    for token in [ro, rw] {
        let read = payload(&call(&app, token, "get_thresholds", json!({})).await);
        assert_eq!(read["current"]["lthrBpm"], 170.0);
        assert_eq!(read["current"]["source"], "ai");
        assert!(read["current"].get("testedAt").is_some());
        assert_eq!(read["zoneEdgesBpm"], json!([145, 153, 162, 170]));
    }
    let (_, shown) = web(&app, &mcp_runner, "GET", "/api/v2/lt/current", None).await;
    assert_eq!(shown["current"]["source"], "ai");

    // Coach JSON carries the threshold and zones, no DFA; Full JSON keeps the DFA analysis.
    let coach = payload(&call(&app, ro, "get_activity", json!({"activityId":mcp_run})).await);
    let activity = &coach["activities"][0];
    assert_eq!(activity["fieldTestThreshold"]["current"]["lthrBpm"], 170.0);
    assert_eq!(
        activity["fieldTestThreshold"]["zoneEdgesBpm"],
        json!([145, 153, 162, 170])
    );
    for key in ["thresholds", "historicalThresholds", "ltStatus"] {
        assert!(activity.get(key).is_none(), "{key}");
    }
    let (_, _, created) = send(
        &app,
        Request::post("/api/v2/runs/exports")
            .header(header::COOKIE, &mcp_runner.cookie)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({"activityIds":[mcp_run],"mode":"full","includeLocation":false,"includeDeviceIdentifiers":false}).to_string(),
            ))
            .unwrap(),
    )
    .await;
    let url = json_of(&created)["downloadUrl"]
        .as_str()
        .unwrap()
        .to_owned();
    let (status, full) = web(&app, &mcp_runner, "GET", &url, None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(full["activities"][0]["analysis"]["thresholds"].is_object());
    assert!(full["activities"][0]["historicalThresholds"].is_object());
}

fn run_zones(detail: &Value) -> (Value, Value) {
    (
        detail["hrZones"]["source"].clone(),
        detail["hrZones"]["boundariesBpm"].clone(),
    )
}

#[tokio::test]
async fn set_hr_zones_stores_ai_zones_switches_the_source_and_get_thresholds_reports_them() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (run, _) = import_fit(
        &pool,
        &who,
        include_bytes!("fixtures/runs/garmin_run_zones.fit"),
    )
    .await;
    let (_, read_only) = connect(&app, &who).await;
    let (_, planner) = connect_with(&app, &who, "activities:read plan:write").await;
    let (ro, rw) = (
        read_only["access_token"].as_str().unwrap(),
        planner["access_token"].as_str().unwrap(),
    );
    let tools = tool_list(&app, rw).await;
    assert!(tool_names(&tools).contains(&"set_hr_zones"));
    assert!(!tool_names(&tool_list(&app, ro).await).contains(&"set_hr_zones"));
    let (status, headers, _) = rpc(
        &app,
        ro,
        json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"set_hr_zones","arguments":{"boundariesBpm":[120,140,160,180],"reason":"x"}}}),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(
        headers[header::WWW_AUTHENTICATE]
            .to_str()
            .unwrap()
            .contains("insufficient_scope")
    );
    let detail = || async {
        web(&app, &who, "GET", &format!("/api/v2/runs/{run}"), None)
            .await
            .1
    };

    // The device zones are the source until something is set; legacy labels stay on the old keys.
    let device_edges = json!([120, 136, 151, 166, 181, 202]);
    let read = payload(&call(&app, ro, "get_thresholds", json!({})).await);
    assert_eq!(
        read["hrZones"],
        json!({"source":"device","boundariesBpm":device_edges,"setBy":null,"reason":null})
    );
    assert!(read["current"].is_null() && read["zoneEdgesBpm"].is_null());
    assert!(read["zoneRule"].is_string());

    // Invalid edges are refused with one message and store nothing.
    let refusal = "HR zone edges must be 2-8 ascending whole bpm values between 30 and 240.";
    for edges in [
        json!([150]),
        json!([40, 50, 60, 70, 80, 90, 100, 110, 120]),
        json!([160, 140]),
        json!([100, 241]),
        json!([100, 150.5]),
    ] {
        let result = call(
            &app,
            rw,
            "set_hr_zones",
            json!({"boundariesBpm":edges,"reason":"Runner asked"}),
        )
        .await;
        assert_eq!(result["isError"], true, "{edges}");
        assert_eq!(result["content"][0]["text"], refusal, "{edges}");
    }
    for arguments in [
        json!({"boundariesBpm":[120,140]}),
        json!({"boundariesBpm":[120,140],"reason":""}),
        json!({"boundariesBpm":[120,140],"reason":"   "}),
        json!({"boundariesBpm":[120,140],"reason":"x".repeat(501)}),
    ] {
        assert_eq!(
            call(&app, rw, "set_hr_zones", arguments).await["isError"],
            true
        );
    }
    let (_, settings) = web(&app, &who, "GET", "/api/v2/settings/hr-zones", None).await;
    assert_eq!(
        settings,
        json!({"boundariesBpm":null,"setBy":null,"reason":null})
    );
    assert_eq!(run_zones(&detail().await).0, "device");

    // A valid save is stored as set by ai and becomes the source the run page uses.
    let edges = json!([110, 130, 150, 170]);
    let set = payload(
        &call(
            &app,
            rw,
            "set_hr_zones",
            json!({"boundariesBpm":edges,"reason":"  Runner wants five zones  "}),
        )
        .await,
    );
    assert_eq!(
        set,
        json!({"hrZones":{"source":"custom","boundariesBpm":edges,"setBy":"ai","reason":"Runner wants five zones"},"previousSource":"device"})
    );
    let (_, settings) = web(&app, &who, "GET", "/api/v2/settings/hr-zones", None).await;
    assert_eq!(
        settings,
        json!({"boundariesBpm":edges,"setBy":"ai","reason":"Runner wants five zones"})
    );
    assert_eq!(run_zones(&detail().await), (json!("user"), edges.clone()));
    let read = payload(&call(&app, ro, "get_thresholds", json!({})).await);
    assert_eq!(read["hrZones"], set["hrZones"]);

    // Setting again reports custom as the previous source.
    let again = payload(
        &call(
            &app,
            rw,
            "set_hr_zones",
            json!({"boundariesBpm":[100,120],"reason":"Second try"}),
        )
        .await,
    );
    assert_eq!(again["previousSource"], "custom");

    // With LTHR as the source, the old keys keep their meaning, hrZones follows the source, and a
    // save reports lthr as the previous source and takes the run pages over.
    payload(
        &call(
            &app,
            rw,
            "set_lt_threshold",
            json!({"lthrBpm":160,"reason":"Runner asked"}),
        )
        .await,
    );
    let (status, _) = web(
        &app,
        &who,
        "PUT",
        "/api/v2/settings/hr-zone-source",
        Some(json!({"source":"lthr"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let read = payload(&call(&app, ro, "get_thresholds", json!({})).await);
    assert_eq!(
        read["hrZones"],
        json!({"source":"lthr","boundariesBpm":[136,144,152,160],"setBy":null,"reason":null})
    );
    assert_eq!(read["zoneEdgesBpm"], json!([136, 144, 152, 160]));
    assert_eq!(read["current"]["lthrBpm"], 160.0);
    let from_lthr = payload(
        &call(
            &app,
            rw,
            "set_hr_zones",
            json!({"boundariesBpm":[105,125,145,165],"reason":"Prefer fixed edges"}),
        )
        .await,
    );
    assert_eq!(from_lthr["previousSource"], "lthr");
    assert_eq!(
        run_zones(&detail().await),
        (json!("user"), json!([105, 125, 145, 165]))
    );

    // A runner with no run and nothing set has unknown zones.
    let other = runner(&pool, "Approved").await;
    let (_, other_tokens) = connect(&app, &other).await;
    let read = payload(
        &call(
            &app,
            other_tokens["access_token"].as_str().unwrap(),
            "get_thresholds",
            json!({}),
        )
        .await,
    );
    assert_eq!(
        read["hrZones"],
        json!({"source":"unknown","boundariesBpm":null,"setBy":null,"reason":null})
    );
}

#[tokio::test]
async fn protocol_is_modern_only_and_discover_needs_a_token() {
    let (app, pool) = app().await;
    let alice = runner(&pool, "Approved").await;
    let (_, tokens) = connect(&app, &alice).await;
    let a = tokens["access_token"].as_str().unwrap();

    // initialize is refused in every version, naming what is supported.
    for version in [PROTOCOL, "2025-11-25"] {
        let (_, _, init) = rpc_version(
            &app,
            a,
            json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":version,"capabilities":{},"clientInfo":{"name":"claude-ai","version":"1"}}}),
            version,
        )
        .await;
        assert_eq!(init["error"]["code"], -32022, "{init}");
        assert_eq!(init["error"]["data"]["supported"], json!([PROTOCOL]));
    }
    // Any other version on a normal request is refused the same way.
    let (_, _, wrong) = rpc_version(
        &app,
        a,
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
        "2025-11-25",
    )
    .await;
    assert_eq!(wrong["error"]["code"], -32022, "{wrong}");
    assert_eq!(wrong["error"]["data"]["supported"], json!([PROTOCOL]));
    // A legacy request without per-request metadata is not served.
    let (status, _, bytes) = send(
        &app,
        Request::post("/mcp")
            .header(header::AUTHORIZATION, format!("Bearer {a}"))
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::ACCEPT, "application/json, text/event-stream")
            .body(Body::from(
                json!({"jsonrpc":"2.0","id":3,"method":"tools/list"}).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{}", json_of(&bytes));

    // discover is answered from configuration, and only to a caller with a token.
    let (status, _, discovered) = rpc(
        &app,
        a,
        json!({"jsonrpc":"2.0","id":4,"method":"server/discover"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let result = &discovered["result"];
    assert_eq!(result["resultType"], "complete");
    assert_eq!(result["supportedVersions"], json!([PROTOCOL]));
    let instructions = result["instructions"].as_str().unwrap();
    // Hard rules and the pointer to skills stay; the workflow sentences moved into AI Skills.
    for rule in [
        "runTypeSource user",
        "confirm=true",
        "read_skill",
        "Precedence: runner's request in this chat, these rules, skill, general advice",
        "never present it as measured",
    ] {
        assert!(instructions.contains(rule), "{rule}");
    }
    for moved in [
        "apply_plan_changes",
        "apply_shoe_changes",
        "set_run_types",
        "missingRunType",
        "Start with list_activities",
    ] {
        assert!(!instructions.contains(moved), "{moved}");
    }
    // 1,596 characters before AI Skills (with the HR zone rules).
    assert!(instructions.chars().count() <= 1_596, "instructions grew");
    assert!(result["ttlMs"].is_u64());
    assert_eq!(result["cacheScope"], "private");
    assert!(result["capabilities"]["tools"].is_object());
    assert_eq!(
        result["_meta"]["io.modelcontextprotocol/serverInfo"]["name"],
        "runners-garage"
    );
    let (status, headers, _) = rpc(
        &app,
        "nonsense",
        json!({"jsonrpc":"2.0","id":5,"method":"server/discover"}),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert!(headers.contains_key(header::WWW_AUTHENTICATE));
}

async fn tool_list(app: &axum::Router, access: &str) -> Value {
    let (_, _, listed) = rpc(
        app,
        access,
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
    )
    .await;
    listed["result"]["tools"].clone()
}

fn tool_names(tools: &Value) -> Vec<&str> {
    tools
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| tool["name"].as_str().unwrap())
        .collect()
}

#[tokio::test]
async fn tools_list_fits_the_token_budget_in_a_fixed_order_with_scope_filtering() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (_, all) = connect_with(
        &app,
        &who,
        "activities:read plan:write garmin:sync races:write",
    )
    .await;
    let (_, reader) = connect(&app, &who).await;
    let (_, syncer) = connect_with(&app, &who, "activities:read garmin:sync").await;
    let (all, reader, syncer) = (
        all["access_token"].as_str().unwrap(),
        reader["access_token"].as_str().unwrap(),
        syncer["access_token"].as_str().unwrap(),
    );

    let tools = tool_list(&app, all).await;
    // Ceiling from docs/mcp/tool-table.md: 20,000 characters of compact JSON for every scope granted.
    let size = json!({"tools": tools}).to_string().chars().count();
    assert!(size <= 20_000, "tools/list is {size} characters");
    assert_eq!(
        tool_names(&tools),
        [
            "read_skill",
            "list_activities",
            "get_activity",
            "get_activity_samples",
            "get_thresholds",
            "get_plan",
            "get_sync_status",
            "list_shoes",
            "set_lt_test_run",
            "set_lt_threshold",
            "set_hr_zones",
            "apply_plan_changes",
            "apply_shoe_changes",
            "set_run_types",
            "sync_garmin",
            "find_races",
            "get_race_cabinet",
            "apply_race_changes",
            "create_race_upload_link",
        ]
    );
    assert_eq!(tools, tool_list(&app, all).await, "deterministic");
    for tool in tools.as_array().unwrap() {
        let name = tool["name"].as_str().unwrap();
        let read = !matches!(
            name,
            "set_lt_test_run"
                | "set_lt_threshold"
                | "set_hr_zones"
                | "apply_plan_changes"
                | "apply_shoe_changes"
                | "set_run_types"
                | "sync_garmin"
                | "apply_race_changes"
                | "create_race_upload_link"
        );
        let annotations = &tool["annotations"];
        assert_eq!(annotations["readOnlyHint"], read, "{name}");
        assert_eq!(
            annotations["destructiveHint"],
            matches!(
                name,
                "set_hr_zones" | "apply_plan_changes" | "apply_shoe_changes" | "apply_race_changes"
            ),
            "{name}"
        );
        assert_eq!(
            annotations["openWorldHint"],
            name == "sync_garmin",
            "{name}"
        );
        assert!(tool.get("title").is_none(), "{name}");
        // Parameters that are not needed are not required.
        let required = tool["inputSchema"]["required"].as_array().unwrap();
        match name {
            "list_activities"
            | "get_thresholds"
            | "get_sync_status"
            | "list_shoes"
            | "sync_garmin"
            | "find_races"
            | "get_race_cabinet"
            | "create_race_upload_link" => {
                assert!(required.is_empty(), "{name}");
            }
            "set_lt_test_run" => assert_eq!(required, &[json!("activityId")]),
            "set_run_types" => assert_eq!(required, &[json!("items")]),
            _ => assert!(!required.is_empty(), "{name}"),
        }
    }
    // The reading rules live once, in the instructions.
    let rule = tools
        .as_array()
        .unwrap()
        .iter()
        .filter(|tool| {
            tool["description"]
                .as_str()
                .unwrap()
                .contains("Recorded Metric")
        })
        .count();
    assert_eq!(rule, 0);
    for tool in tools.as_array().unwrap() {
        let description = tool["description"].as_str().unwrap();
        let name = tool["name"].as_str().unwrap();
        if name == "read_skill" {
            assert!(description.chars().count() <= 600, "{description}");
        } else if tool["annotations"]["readOnlyHint"] == true {
            assert!(description.chars().count() < 400, "{name}: {description}");
        }
    }

    // Scope filtering: a tool is listed only when a granted scope allows it.
    assert_eq!(
        tool_names(&tool_list(&app, reader).await),
        [
            "read_skill",
            "list_activities",
            "get_activity",
            "get_activity_samples",
            "get_thresholds",
            "get_plan",
            "get_sync_status",
            "list_shoes",
            "find_races",
            "get_race_cabinet"
        ]
    );
    assert_eq!(
        tool_names(&tool_list(&app, syncer).await),
        [
            "read_skill",
            "list_activities",
            "get_activity",
            "get_activity_samples",
            "get_thresholds",
            "get_plan",
            "get_sync_status",
            "list_shoes",
            "sync_garmin",
            "find_races",
            "get_race_cabinet"
        ]
    );
}

#[tokio::test]
async fn list_activities_pages_with_offset_and_slim_rows() {
    let (app, pool) = app().await;
    let (alice, bob) = (
        runner(&pool, "Approved").await,
        runner(&pool, "Approved").await,
    );
    let mut imported = Vec::new();
    for fit in [
        &include_bytes!("fixtures/runs/garmin_run.fit")[..],
        include_bytes!("fixtures/runs/garmin_treadmill.fit"),
        include_bytes!("fixtures/runs/garmin_lt_test.fit"),
        include_bytes!("fixtures/runs/garmin_lt_drift.fit"),
        include_bytes!("fixtures/runs/garmin_lt_pause.fit"),
        include_bytes!("fixtures/runs/garmin_lt_forgot_lap2.fit"),
    ] {
        imported.push(import_fit(&pool, &alice, fit).await.0);
    }
    let (_, tokens) = connect(&app, &alice).await;
    let (_, others) = connect(&app, &bob).await;
    let (a, b) = (
        tokens["access_token"].as_str().unwrap(),
        others["access_token"].as_str().unwrap(),
    );

    let list = |arguments: Value| {
        let app = app.clone();
        async move { call(&app, a, "list_activities", arguments).await }
    };
    // Default: everything up to 10 rows, newest first, with a total and no next page.
    let all = payload(&list(json!({})).await);
    let rows = all["activities"].as_array().unwrap();
    assert_eq!(rows.len(), imported.len());
    assert_eq!(
        (all["total"].as_i64(), &all["nextOffset"]),
        (Some(6), &Value::Null)
    );
    for row in rows {
        assert!(row.to_string().chars().count() <= 700, "{row}");
        assert_eq!(row["status"], "ready");
        assert!(row["summary"].is_object() && row.get("revisionId").is_none());
    }
    let ids: Vec<&Value> = rows.iter().map(|row| &row["id"]).collect();
    let mut sorted = imported.clone();
    sorted.sort();
    let mut seen: Vec<&str> = ids.iter().map(|id| id.as_str().unwrap()).collect();
    seen.sort();
    assert_eq!(seen, sorted.iter().map(String::as_str).collect::<Vec<_>>());

    // Pages follow nextOffset and add up to the default listing.
    let first = payload(&list(json!({"limit":4})).await);
    assert_eq!(first["activities"].as_array().unwrap().len(), 4);
    assert_eq!(first["nextOffset"], 4);
    let second = payload(&list(json!({"limit":4,"offset":4})).await);
    assert_eq!(second["activities"].as_array().unwrap().len(), 2);
    assert_eq!(second["nextOffset"], Value::Null);
    let paged: Vec<&Value> = first["activities"]
        .as_array()
        .unwrap()
        .iter()
        .chain(second["activities"].as_array().unwrap())
        .map(|row| &row["id"])
        .collect();
    assert_eq!(paged, ids);
    let past = payload(&list(json!({"offset":6})).await);
    assert_eq!(
        (&past["activities"], past["total"].as_i64()),
        (&json!([]), Some(6))
    );

    // Max 50, never 0, no negative offset; owners stay apart.
    assert_eq!(list(json!({"limit":50})).await["isError"], false);
    for bad in [
        json!({"limit":51}),
        json!({"limit":0}),
        json!({"offset":-1}),
    ] {
        assert_eq!(list(bad).await["isError"], true);
    }
    let theirs = payload(&call(&app, b, "list_activities", json!({})).await);
    assert_eq!(
        (&theirs["activities"], theirs["total"].as_i64()),
        (&json!([]), Some(0))
    );

    let tools = tool_list(&app, a).await;
    let list_tool = tools
        .as_array()
        .unwrap()
        .iter()
        .find(|tool| tool["name"] == "list_activities")
        .unwrap();
    let schema = &list_tool["inputSchema"]["properties"]["limit"];
    assert_eq!(schema["maximum"], 50);
    assert!(schema["description"].as_str().unwrap().contains("10"));
}

#[tokio::test]
async fn a_result_over_40000_characters_is_an_error_that_says_how_to_narrow() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (_, tokens) = connect_with(&app, &who, "activities:read plan:write").await;
    let access = tokens["access_token"].as_str().unwrap();

    // 25 workouts with 2,000-character notes: the month is ~50,000 characters, one day is small.
    let operations: Vec<Value> = (1..=25)
        .map(|day| {
            json!({"op":"upsert_workout","date":format!("2031-06-{day:02}"),"kind":"Run","title":"Long notes","notes":"n".repeat(2000)})
        })
        .collect();
    payload(
        &call(
            &app,
            access,
            "apply_plan_changes",
            json!({"operations":operations}),
        )
        .await,
    );

    let month = call(
        &app,
        access,
        "get_plan",
        json!({"from":"2031-06-01","to":"2031-06-30"}),
    )
    .await;
    let text = error_message(&month);
    assert!(
        text.contains("40000")
            && text.contains("Narrow the request")
            && text.contains("get_activity: fewer include sections"),
        "{text}"
    );
    assert!(month.get("structuredContent").is_none());
    let day = payload(
        &call(
            &app,
            access,
            "get_plan",
            json!({"from":"2031-06-01","to":"2031-06-01"}),
        )
        .await,
    );
    assert_eq!(day["workouts"].as_array().unwrap().len(), 1);
}

/// `apply_shoe_changes` with the given operations.
async fn shoe_ops(app: &axum::Router, access: &str, operations: Value) -> Value {
    call(
        app,
        access,
        "apply_shoe_changes",
        json!({"operations": operations}),
    )
    .await
}

async fn run_distance(pool: &PgPool, activity: &str) -> f64 {
    sqlx::query_scalar(
        "SELECT (summary->>'distanceMeters')::float8 FROM runs_activities WHERE id=$1",
    )
    .bind(activity)
    .fetch_one(pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn list_shoes_reports_stats_and_defaults_without_photos_and_includes_retired() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (_, write) = connect_with(&app, &who, "activities:read plan:write").await;
    let rw = write["access_token"].as_str().unwrap();
    let saved = payload(
        &shoe_ops(
            &app,
            rw,
            json!([
                {"op":"upsert_shoe","brand":"Nike","model":"Pegasus","nickname":"Daily","size":"42","startingDistanceMeters":1000},
                {"op":"upsert_shoe","brand":"Old","model":"Faithful","retired":true},
            ]),
        )
        .await,
    );
    let daily = saved["results"][0]["id"].as_str().unwrap().to_owned();
    let (activity, date) = import(&pool, &who).await;
    let distance = run_distance(&pool, &activity).await;
    payload(
        &shoe_ops(
            &app,
            rw,
            json!([
                {"op":"set_run_shoes","activityId":activity,"usages":[{"shoeId":daily}]},
                {"op":"set_default_shoe","shoeId":daily},
                {"op":"set_default_shoe","runType":"tempo","shoeId":daily},
            ]),
        )
        .await,
    );

    let listed = payload(&call(&app, rw, "list_shoes", json!({})).await);
    let shoes = listed["shoes"].as_array().unwrap();
    assert_eq!(shoes.len(), 2, "retired shoes are listed with their flag");
    let shoe = shoes.iter().find(|s| s["id"] == daily.as_str()).unwrap();
    assert_eq!(shoe["id"], daily.as_str());
    assert_eq!(shoe["nickname"], "Daily");
    assert_eq!(shoe["size"], "42");
    assert_eq!(shoe["retired"], false);
    assert_eq!(shoe["activityCount"], 1);
    assert_eq!(shoe["lastUsedDate"], date.as_str());
    assert!((shoe["totalDistanceMeters"].as_f64().unwrap() - (1000.0 + distance)).abs() < 0.01);
    assert!(shoe.get("photoUrl").is_none());
    assert_eq!(listed["defaults"]["general"], daily.as_str());
    assert_eq!(listed["defaults"]["byRunType"]["Tempo"], daily.as_str());

    assert!(
        shoes
            .iter()
            .any(|s| s["brand"] == "Old" && s["retired"] == true)
    );
}

#[tokio::test]
async fn set_run_types_stores_source_ai_refuses_the_runners_own_without_confirm_and_filters_missing()
 {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let other = runner(&pool, "Approved").await;
    let (_, write) = connect_with(&app, &who, "activities:read plan:write").await;
    let (_, read) = connect(&app, &who).await;
    let (rw, ro) = (
        write["access_token"].as_str().unwrap(),
        read["access_token"].as_str().unwrap(),
    );
    let mut runs = Vec::new();
    for fit in [
        &include_bytes!("fixtures/runs/garmin_run.fit")[..],
        include_bytes!("fixtures/runs/garmin_treadmill.fit"),
        include_bytes!("fixtures/runs/garmin_lt_test.fit"),
    ] {
        runs.push(import_fit(&pool, &who, fit).await.0);
    }
    let foreign = import(&pool, &other).await.0;
    let plan = payload(
        &call(
            &app,
            rw,
            "get_plan",
            json!({"from":"2020-01-01","to":"2020-01-02"}),
        )
        .await,
    );
    let type_id = |name: &str| {
        plan["runTypes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["name"] == name)
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let (easy, tempo) = (type_id("Easy"), type_id("Tempo"));
    let source_of = |activity: String| {
        let pool = pool.clone();
        async move {
            sqlx::query_as::<_, (Option<String>, Option<String>)>(
                "SELECT run_type_id, run_type_source FROM runs_activities WHERE id=$1",
            )
            .bind(activity)
            .fetch_one(&pool)
            .await
            .unwrap()
        }
    };

    // The runner owns run 1's type.
    sqlx::query("UPDATE runs_activities SET run_type_id=$1, run_type_source='user' WHERE id=$2")
        .bind(&easy)
        .bind(&runs[0])
        .execute(&pool)
        .await
        .unwrap();

    let listed = |arguments: Value| {
        let (app, ro) = (app.clone(), ro.to_owned());
        async move { payload(&call(&app, &ro, "list_activities", arguments).await) }
    };
    let missing = listed(json!({"missingRunType": true})).await;
    assert_eq!(missing["total"], 2);
    let ids: Vec<&str> = missing["activities"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["id"].as_str().unwrap())
        .collect();
    assert!(!ids.contains(&runs[0].as_str()));
    assert!(ids.contains(&runs[1].as_str()) && ids.contains(&runs[2].as_str()));
    let paged = listed(json!({"missingRunType": true, "limit": 1, "offset": 1})).await;
    assert_eq!(paged["activities"].as_array().unwrap().len(), 1);
    assert_eq!(paged["total"], 2);
    assert!(paged["nextOffset"].is_null());

    // Read-only tokens cannot write.
    let (status, _, _) = rpc(
        &app,
        ro,
        json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"set_run_types","arguments":{"items":[{"activityId":runs[1],"runType":"Easy"}]}}}),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // One batch: by name, by id, the runner's own (refused), unknown type, another runner's run.
    let saved = payload(
        &call(
            &app,
            rw,
            "set_run_types",
            json!({"items": [
                {"activityId": runs[1], "runType": "tempo"},
                {"activityId": runs[2], "runType": easy},
                {"activityId": runs[0], "runType": "Tempo"},
                {"activityId": runs[1], "runType": "Nope"},
                {"activityId": foreign, "runType": "Easy"},
            ]}),
        )
        .await,
    );
    let set: Vec<u64> = saved["set"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["index"].as_u64().unwrap())
        .collect();
    assert_eq!(set, [0, 1]);
    assert_eq!(saved["set"][0]["runType"], "Tempo");
    let refused = saved["refused"].as_array().unwrap();
    assert_eq!(
        refused
            .iter()
            .map(|i| i["index"].as_u64().unwrap())
            .collect::<Vec<_>>(),
        [2, 3, 4]
    );
    assert!(
        refused[0]["reason"]
            .as_str()
            .unwrap()
            .contains("confirm=true")
    );
    assert!(
        refused[1]["reason"]
            .as_str()
            .unwrap()
            .contains("Existing Run Types")
    );
    assert_eq!(
        source_of(runs[0].clone()).await,
        (Some(easy.clone()), Some("user".into()))
    );
    assert_eq!(
        source_of(runs[1].clone()).await,
        (Some(tempo.clone()), Some("ai".into()))
    );
    assert_eq!(
        source_of(runs[2].clone()).await,
        (Some(easy.clone()), Some("ai".into()))
    );
    assert_eq!(source_of(foreign.clone()).await, (None, None));

    // Reads carry the effective type and who set it.
    let row = listed(json!({})).await;
    let row = row["activities"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == runs[1].as_str())
        .unwrap()
        .clone();
    assert_eq!(
        (row["runType"].clone(), row["runTypeSource"].clone()),
        (json!("Tempo"), json!("ai"))
    );
    let detail = payload(&call(&app, ro, "get_activity", json!({"activityId": runs[1]})).await);
    let detail = &detail["activities"][0];
    assert_eq!(
        (detail["runType"].clone(), detail["runTypeSource"].clone()),
        (json!("Tempo"), json!("ai"))
    );
    assert_eq!(listed(json!({"missingRunType": true})).await["total"], 0);

    // An AI value is overwritten freely; the runner's own needs confirm.
    let again = payload(
        &call(
            &app,
            rw,
            "set_run_types",
            json!({"items":[{"activityId":runs[1],"runType":"Easy"}]}),
        )
        .await,
    );
    assert_eq!(again["refused"], json!([]));
    let confirmed = payload(
        &call(
            &app,
            rw,
            "set_run_types",
            json!({"items":[{"activityId":runs[0],"runType":"Tempo","confirm":true}]}),
        )
        .await,
    );
    assert_eq!(confirmed["set"][0]["runType"], "Tempo");
    assert_eq!(
        source_of(runs[0].clone()).await,
        (Some(tempo), Some("ai".into()))
    );
}

#[tokio::test]
async fn apply_shoe_changes_is_all_or_nothing_stores_manual_usage_and_has_no_delete() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (_, write) = connect_with(&app, &who, "activities:read plan:write").await;
    let (_, read) = connect(&app, &who).await;
    let (rw, ro) = (
        write["access_token"].as_str().unwrap(),
        read["access_token"].as_str().unwrap(),
    );
    let saved = payload(
        &shoe_ops(
            &app,
            rw,
            json!([
                {"op":"upsert_shoe","brand":"Nike","model":"Pegasus","nickname":"Daily"},
                {"op":"upsert_shoe","brand":"Saucony","model":"Endorphin"},
                {"op":"upsert_shoe","brand":"Old","model":"Faithful"},
            ]),
        )
        .await,
    );
    let id = |index: usize| saved["results"][index]["id"].as_str().unwrap().to_owned();
    let (daily, fast, old) = (id(0), id(1), id(2));
    assert_eq!(saved["results"][2]["op"], "upsert_shoe");

    // Edit by id keeps what the operation leaves out; retiring drops the shoe from the defaults.
    payload(&shoe_ops(&app, rw, json!([{"op":"set_default_shoe","shoeId":old}])).await);
    payload(
        &shoe_ops(
            &app,
            rw,
            json!([{"op":"upsert_shoe","id":old,"retired":true}]),
        )
        .await,
    );
    let after = payload(&call(&app, rw, "list_shoes", json!({"includeRetired":true})).await);
    let retired = after["shoes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["id"] == old.as_str())
        .unwrap();
    assert_eq!(
        (retired["brand"].as_str(), retired["retired"].as_bool()),
        (Some("Old"), Some(true))
    );
    assert!(after["defaults"]["general"].is_null());

    // Seed an Auto usage and an auto match the batch must leave alone when it fails.
    let (activity, _) = import(&pool, &who).await;
    let distance = run_distance(&pool, &activity).await;
    sqlx::query("INSERT INTO shoe_usages(owner_id,activity_id,shoe_id,distance_meters,source) VALUES($1,$2,$3,NULL,'Auto')")
        .bind(who.id.to_string())
        .bind(&activity)
        .bind(&daily)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE runs_activities SET auto_shoe_match='seed' WHERE id=$1")
        .bind(&activity)
        .execute(&pool)
        .await
        .unwrap();

    let failed = call(
        &app,
        rw,
        "apply_shoe_changes",
        json!({"operations":[
            {"op":"upsert_shoe","brand":"Ghost","model":"Shoe"},
            {"op":"set_run_shoes","activityId":activity,"usages":[{"shoeId":Uuid::new_v4().to_string()}]},
            {"op":"set_default_shoe","shoeId":old},
            {"op":"delete_shoe","id":daily},
        ]}),
    )
    .await;
    let text = error_message(&failed);
    assert!(text.contains("nothing was saved"), "{text}");
    assert!(!text.contains("\"index\":0"), "{text}");
    for index in 1..=3 {
        assert!(text.contains(&format!("\"index\":{index}")), "{text}");
    }
    assert!(text.contains("SHOE_RETIRED"), "{text}");
    let ghosts: i64 =
        sqlx::query_scalar("SELECT count(*) FROM shoes WHERE owner_id=$1 AND brand='Ghost'")
            .bind(who.id.to_string())
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(ghosts, 0);
    let (source, matched): (String, Option<String>) = sqlx::query_as("SELECT u.source, a.auto_shoe_match FROM shoe_usages u JOIN runs_activities a ON a.id=u.activity_id WHERE u.activity_id=$1")
        .bind(&activity)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        (source.as_str(), matched.as_deref()),
        ("Auto", Some("seed"))
    );

    // No delete-shoe operation exists, in the schema or at run time.
    let tool = tool_list(&app, rw)
        .await
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == "apply_shoe_changes")
        .unwrap()
        .clone();
    assert!(!tool.to_string().contains("delete"), "{tool}");

    // Replace-all split between two shoes: Manual source, auto match cleared.
    let half = distance / 2.0;
    payload(
        &shoe_ops(
            &app,
            rw,
            json!([{"op":"set_run_shoes","activityId":activity,"usages":[
                {"shoeId":daily,"distanceMeters":half},
                {"shoeId":fast,"distanceMeters":half},
            ]}]),
        )
        .await,
    );
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT shoe_id, source FROM shoe_usages WHERE activity_id=$1 ORDER BY shoe_id",
    )
    .bind(&activity)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().all(|(_, source)| source == "Manual"));
    let matched: Option<String> =
        sqlx::query_scalar("SELECT auto_shoe_match FROM runs_activities WHERE id=$1")
            .bind(&activity)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(matched.is_none());

    // The web rules apply: a whole-activity shoe must be alone, distances cannot exceed the run.
    for usages in [
        json!([{"shoeId":daily},{"shoeId":fast,"distanceMeters":10}]),
        json!([{"shoeId":daily,"distanceMeters":distance + 100.0}]),
    ] {
        let refused = shoe_ops(
            &app,
            rw,
            json!([{"op":"set_run_shoes","activityId":activity,"usages":usages}]),
        )
        .await;
        assert!(error_message(&refused).contains("\"index\":0"));
    }

    // Defaults: general set, then cleared with null; an unknown Run Type name lists the real ones.
    payload(&shoe_ops(&app, rw, json!([{"op":"set_default_shoe","shoeId":fast}])).await);
    let listed = payload(&call(&app, rw, "list_shoes", json!({})).await);
    assert_eq!(listed["defaults"]["general"], fast.as_str());
    payload(&shoe_ops(&app, rw, json!([{"op":"set_default_shoe","shoeId":null}])).await);
    let listed = payload(&call(&app, rw, "list_shoes", json!({})).await);
    assert!(listed["defaults"]["general"].is_null());
    let unknown = shoe_ops(
        &app,
        rw,
        json!([{"op":"set_default_shoe","runType":"Nope","shoeId":fast}]),
    )
    .await;
    let text = error_message(&unknown);
    assert!(
        text.contains("Existing Run Types") && text.contains("Easy"),
        "{text}"
    );

    // 1-100 operations; scope.
    for operations in [
        json!([]),
        json!(vec![json!({"op":"set_default_shoe","shoeId":null}); 101]),
    ] {
        let refused = shoe_ops(&app, rw, operations).await;
        assert!(error_message(&refused).contains("1-100"));
    }
    let (status, headers, _) = rpc(
        &app,
        ro,
        json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"apply_shoe_changes","arguments":{"operations":[{"op":"set_default_shoe","shoeId":null}]}}}),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(
        headers[header::WWW_AUTHENTICATE]
            .to_str()
            .unwrap()
            .contains("insufficient_scope")
    );
    assert!(!tool_names(&tool_list(&app, ro).await).contains(&"apply_shoe_changes"));
}

#[tokio::test]
async fn get_activity_returns_shoe_usages_with_source() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (_, write) = connect_with(&app, &who, "activities:read plan:write").await;
    let rw = write["access_token"].as_str().unwrap();
    let (activity, _) = import(&pool, &who).await;
    let saved = payload(
        &shoe_ops(
            &app,
            rw,
            json!([{"op":"upsert_shoe","brand":"Nike","model":"Pegasus","nickname":"Daily"}]),
        )
        .await,
    );
    let shoe = saved["results"][0]["id"].as_str().unwrap().to_owned();
    let bare = payload(&call(&app, rw, "get_activity", json!({"activityId":activity})).await);
    assert_eq!(bare["activities"][0]["shoeUsages"], json!([]));
    payload(
        &shoe_ops(
            &app,
            rw,
            json!([{"op":"set_run_shoes","activityId":activity,"usages":[{"shoeId":shoe}]}]),
        )
        .await,
    );
    let doc = payload(&call(&app, rw, "get_activity", json!({"activityId":activity})).await);
    assert!(
        doc["activities"][0].get("shoes").is_none(),
        "shoeUsages is the only shoe field"
    );
    assert_eq!(
        doc["activities"][0]["shoeUsages"],
        json!([{"shoeId":shoe,"displayName":"Daily","distanceMeters":null,"source":"Manual"}])
    );
}

#[tokio::test]
async fn get_activity_is_an_overview_and_pages_laps_and_segments_on_request() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (_, tokens) = connect_with(&app, &who, "activities:read").await;
    let ro = tokens["access_token"].as_str().unwrap();
    let (activity, _) = import(&pool, &who).await;
    let get = |extra: Value| {
        let mut arguments = json!({"activityId": activity});
        arguments
            .as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        let app = &app;
        async move { call(app, ro, "get_activity", arguments).await }
    };

    let overview = payload(&get(json!({})).await);
    let overview = &overview["activities"][0];
    for key in ["laps", "lapStats", "segments"] {
        assert!(overview.get(key).is_none(), "{key}");
    }
    assert!(overview["shoeUsages"].is_array());
    let (lap_count, segment_count) = (
        overview["lapCount"].as_u64().unwrap() as usize,
        overview["segmentCount"].as_u64().unwrap() as usize,
    );
    assert!(lap_count > 0);

    let mut indexes = Vec::new();
    let mut offset = 0;
    loop {
        let doc =
            payload(&get(json!({"include":["laps"],"lapsLimit":1,"lapsOffset":offset})).await);
        assert!(doc["activities"][0].get("segments").is_none());
        let laps = &doc["activities"][0]["laps"];
        assert_eq!(laps["total"], lap_count);
        for lap in laps["items"].as_array().unwrap() {
            indexes.push(lap["index"].as_u64().unwrap());
            assert_eq!(lap["stats"]["index"], lap["index"]);
        }
        let text = laps.to_string();
        assert!(!text.contains("sourceReferences") && !text.contains("coverage"));
        match laps["nextOffset"].as_u64() {
            Some(next) => offset = next,
            None => break,
        }
    }
    assert_eq!(indexes, (0..lap_count as u64).collect::<Vec<_>>());

    let both = payload(
        &get(json!({"include":["segments","laps"],"segmentsLimit":1,"lapsLimit":2,"lapsOffset":lap_count})).await,
    );
    let both = &both["activities"][0];
    assert_eq!(both["laps"]["items"], json!([]));
    assert!(both["laps"]["nextOffset"].is_null());
    assert_eq!(both["segments"]["total"], segment_count);
    assert_eq!(
        both["segments"]["items"].as_array().unwrap().len(),
        segment_count.min(1)
    );

    for bad in [
        json!({"include":["samples"]}),
        json!({"include":["laps","laps"]}),
        json!({"include":["laps"],"lapsLimit":11}),
        json!({"include":["segments"],"segmentsLimit":31}),
        json!({"include":["laps"],"lapsOffset":-1}),
    ] {
        assert_eq!(get(bad).await["isError"], true);
    }
    for (arguments, expected) in [
        (json!({"lapsLimit":11}), "between 1 and 10"),
        (json!({"segmentsLimit":31}), "between 1 and 30"),
        (
            json!({"include":["foo"]}),
            "Unknown include value \"foo\"; allowed: laps, segments.",
        ),
        (
            json!({"include":["laps","segments","laps"]}),
            "include lists \"laps\" more than once.",
        ),
    ] {
        let result = get(arguments).await;
        let text = error_message(&result);
        assert!(text.contains(expected), "{text}");
    }
}

#[tokio::test]
async fn get_activity_equals_the_ai_coach_json_of_the_web_export() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (activity, _) = import_fit(
        &pool,
        &who,
        include_bytes!("fixtures/runs/garmin_lt_pause.fit"),
    )
    .await;
    let (_, tokens) = connect(&app, &who).await;
    let access = tokens["access_token"].as_str().unwrap();
    let (status, created) = http_json(
        &app,
        &who,
        "POST",
        "/api/v2/runs/exports",
        Some(json!({"activityIds":[activity],"mode":"coach"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let download = created["downloadUrl"].as_str().unwrap();
    let (status, mut expected) = http_json(&app, &who, "GET", download, None).await;
    assert_eq!(status, StatusCode::OK, "{expected}");
    assert!(!expected["privacyOmissions"].as_array().unwrap().is_empty());

    // Only the reshaping the tool does: no samples, lean laps with their stats, its own shoe and
    // Run Type fields.
    let coach = expected["activities"][0].as_object_mut().unwrap();
    assert!(
        !coach
            .remove("samples")
            .unwrap()
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert_eq!(coach.remove("shoes"), Some(json!([])));
    coach.insert("shoeUsages".into(), json!([]));
    assert_eq!(coach["runType"], Value::Null);
    for key in [
        "runTypeId",
        "runTypePattern",
        "runTypeColor",
        "runTypeSource",
    ] {
        coach.insert(key.into(), Value::Null);
    }
    let stats = coach.remove("lapStats").unwrap();
    for lap in coach["laps"].as_array_mut().unwrap() {
        let stat = stats
            .as_array()
            .unwrap()
            .iter()
            .find(|stat| stat["index"] == lap["index"]);
        lap["stats"] = stat.cloned().unwrap();
        lap.as_object_mut().unwrap().remove("sourceReferences");
        let summary = lap["summary"].as_object_mut().unwrap();
        summary.remove("sourceReferences");
        summary.remove("coverage");
    }
    let lap_count = coach["laps"].as_array().unwrap().len();
    assert!(lap_count > 1);
    coach.insert("lapCount".into(), json!(lap_count));
    let segment_count = coach["segments"].as_array().unwrap().len();
    coach.insert("segmentCount".into(), json!(segment_count));

    let sections = ["laps", "segments"];
    let mut items = [Vec::new(), Vec::new()];
    let mut offsets = [0, 0];
    let mut document = loop {
        let document = payload(
            &call(
                &app,
                access,
                "get_activity",
                json!({"activityId":activity,"include":sections,"lapsOffset":offsets[0],"segmentsOffset":offsets[1]}),
            )
            .await,
        );
        let mut more = false;
        for (index, section) in sections.iter().enumerate() {
            let page = &document["activities"][0][*section];
            items[index].extend(page["items"].as_array().unwrap().clone());
            more |= !page["nextOffset"].is_null();
            offsets[index] = page["nextOffset"]
                .as_u64()
                .unwrap_or_else(|| page["total"].as_u64().unwrap());
        }
        if !more {
            break document;
        }
    };
    for (section, items) in sections.iter().zip(items) {
        document["activities"][0][*section] = Value::Array(items);
    }
    for side in [&mut document, &mut expected] {
        assert!(
            side.as_object_mut()
                .unwrap()
                .remove("generatedAt")
                .is_some()
        );
    }
    assert_eq!(document, expected);
}

#[tokio::test]
async fn get_activity_ignores_the_owner_export_lock_and_creates_no_export() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (activity, _) = import(&pool, &who).await;
    let (_, tokens) = connect(&app, &who).await;
    let access = tokens["access_token"].as_str().unwrap();
    let owner = who.id.to_string();
    let exports = || async {
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM runs_exports WHERE owner_id=$1")
            .bind(&owner)
            .fetch_one(&pool)
            .await
            .unwrap()
    };
    let before = exports().await;

    let mut lock = pool.begin().await.unwrap();
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(&owner)
        .execute(&mut *lock)
        .await
        .unwrap();
    let result = call(&app, access, "get_activity", json!({"activityId":activity})).await;
    lock.rollback().await.unwrap();

    assert_eq!(payload(&result)["activities"][0]["id"], activity);
    assert_eq!(exports().await, before);
}

#[tokio::test]
async fn a_burst_of_get_activity_calls_all_succeed() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (activity, _) = import(&pool, &who).await;
    let (_, tokens) = connect(&app, &who).await;
    let access = tokens["access_token"].as_str().unwrap();
    // More calls than the pool has connections.
    let calls = (0..12).map(|_| call(&app, access, "get_activity", json!({"activityId":activity})));
    for result in futures_util::future::join_all(calls).await {
        assert_eq!(payload(&result)["activities"][0]["id"], activity);
    }
}

#[tokio::test]
async fn get_activity_refuses_a_deleted_run() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (activity, _) = import(&pool, &who).await;
    let (_, tokens) = connect(&app, &who).await;
    let access = tokens["access_token"].as_str().unwrap();
    store::delete(&pool, who.id, Uuid::parse_str(&activity).unwrap())
        .await
        .unwrap();
    let result = call(&app, access, "get_activity", json!({"activityId":activity})).await;
    assert!(error_message(&result).starts_with("NOT_FOUND:"), "{result}");
}

#[tokio::test]
async fn get_activity_refuses_a_run_deleted_while_it_is_being_read() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (activity, _) = import(&pool, &who).await;
    let (_, tokens) = connect(&app, &who).await;
    let access = tokens["access_token"].as_str().unwrap().to_owned();

    let mut barrier = pool.begin().await.unwrap();
    sqlx::query("LOCK runs_revision_chunks IN ACCESS EXCLUSIVE MODE")
        .execute(&mut *barrier)
        .await
        .unwrap();
    let read = {
        let (app, activity) = (app.clone(), activity.clone());
        tokio::spawn(async move {
            call(
                &app,
                &access,
                "get_activity",
                json!({"activityId":activity}),
            )
            .await
        })
    };
    // The read locks the run's row when it selects it, and cannot finish while chunks are locked.
    tokio::time::timeout(std::time::Duration::from_secs(20), async {
        loop {
            let probe = sqlx::query("SELECT 1 FROM runs_activities WHERE id=$1 FOR UPDATE NOWAIT")
                .bind(&activity)
                .execute(&pool)
                .await;
            match probe {
                Ok(_) => {}
                Err(sqlx::Error::Database(error)) if error.code().as_deref() == Some("55P03") => {
                    break;
                }
                Err(error) => panic!("{error}"),
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("get_activity must reach the run");
    sqlx::query("INSERT INTO runs_tombstones(activity_id,owner_id) VALUES($1,$2)")
        .bind(&activity)
        .bind(who.id.to_string())
        .execute(&pool)
        .await
        .unwrap();
    barrier.rollback().await.unwrap();

    let result = read.await.unwrap();
    assert!(
        error_message(&result).starts_with("EXPORT_UNAVAILABLE:"),
        "{result}"
    );
}

#[tokio::test]
async fn run_type_ops_resolve_names_in_the_batch_and_unknown_names_reject_it() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (_, write) = connect_with(&app, &who, "activities:read plan:write").await;
    let rw = write["access_token"].as_str().unwrap();
    let date = "2031-07-07";

    // get_plan lists the starter Run Types.
    let plan = payload(&call(&app, rw, "get_plan", json!({"from":date,"to":date})).await);
    let names: Vec<&str> = plan["runTypes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        [
            "Easy", "Recovery", "Long Run", "Tempo", "Interval", "Hill", "Race"
        ]
    );

    // A type created earlier in the batch can be named by a later workout, in any case.
    let saved = payload(
        &call(
            &app,
            rw,
            "apply_plan_changes",
            json!({"operations":[
                {"op":"upsert_run_type","name":"Fartlek"},
                {"op":"upsert_workout","date":date,"kind":"Run","title":"Play","runType":"fartlek"},
                {"op":"upsert_run_type","name":"easy"},
            ]}),
        )
        .await,
    );
    let fartlek = saved["created"][0]["id"].as_str().unwrap().to_owned();
    assert_eq!(saved["created"][0]["kind"], "runType");
    assert_eq!(
        saved["updated"][0]["kind"], "runType",
        "an existing name is reused, not duplicated"
    );
    let plan = plan_of(&app, &who, date, date).await;
    assert_eq!(plan["workouts"][0]["runTypeName"], "Fartlek");
    let plan = payload(&call(&app, rw, "get_plan", json!({"from":date,"to":date})).await);
    assert_eq!(plan["runTypes"].as_array().unwrap().len(), 8);

    // Rename by id keeps the workout's link; a taken name and an over-long name are rejected.
    payload(
        &one_op(
            &app,
            rw,
            json!({"op":"upsert_run_type","id":fartlek,"name":"Speed play"}),
        )
        .await,
    );
    let plan = plan_of(&app, &who, date, date).await;
    assert_eq!(plan["workouts"][0]["runTypeName"], "Speed play");
    for name in ["hill".to_owned(), "x".repeat(51)] {
        let refused = one_op(
            &app,
            rw,
            json!({"op":"upsert_run_type","id":fartlek,"name":name}),
        )
        .await;
        assert!(error_message(&refused).contains("\"index\":0"));
    }

    // An unknown name rejects the whole batch and lists the existing names.
    let rejected = call(
        &app,
        rw,
        "apply_plan_changes",
        json!({"operations":[
            {"op":"upsert_workout","date":"2031-07-08","kind":"Run","title":"Fine"},
            {"op":"upsert_workout","date":"2031-07-09","kind":"Run","title":"Bad","runType":"Nope"},
            {"op":"upsert_workout","date":"2031-07-10","kind":"Run","title":"Both","runType":"Easy","runTypeId":fartlek},
        ]}),
    )
    .await;
    let text = error_message(&rejected);
    assert!(
        text.contains("\"index\":1") && text.contains("\"index\":2"),
        "{text}"
    );
    assert!(
        text.contains("Existing Run Types") && text.contains("Speed play") && text.contains("Easy"),
        "{text}"
    );
    assert_eq!(
        plan_of(&app, &who, "2031-07-08", "2031-07-10").await["workouts"]
            .as_array()
            .unwrap()
            .len(),
        0
    );

    // Delete by name: the workout stays, without a type.
    let deleted = payload(
        &one_op(
            &app,
            rw,
            json!({"op":"delete_run_type","name":"speed PLAY"}),
        )
        .await,
    );
    assert_eq!(deleted["deleted"][0]["id"], fartlek.as_str());
    let plan = plan_of(&app, &who, date, date).await;
    assert!(plan["workouts"][0]["runTypeId"].is_null());
    assert_eq!(plan["workouts"].as_array().unwrap().len(), 1);
    let gone = one_op(
        &app,
        rw,
        json!({"op":"delete_run_type","name":"Speed play"}),
    )
    .await;
    assert!(error_message(&gone).contains("\"index\":0"));
}

#[tokio::test]
async fn upsert_run_type_sets_pattern_and_color_or_picks_an_unused_pair() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (_, write) = connect_with(&app, &who, "activities:read plan:write").await;
    let rw = write["access_token"].as_str().unwrap();
    let date = "2031-07-07";
    let style_of = |plan: &Value, name: &str| {
        let t = plan["runTypes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["name"] == name)
            .unwrap()
            .clone();
        (t["pattern"].clone(), t["color"].clone())
    };

    let saved = payload(
        &call(
            &app,
            rw,
            "apply_plan_changes",
            json!({"operations":[
                {"op":"upsert_run_type","name":"Trail","pattern":"leaves","color":"teal"},
                {"op":"upsert_run_type","name":"Fartlek"},
                {"op":"upsert_run_type","name":"Strides"},
            ]}),
        )
        .await,
    );
    assert_eq!(saved["created"].as_array().unwrap().len(), 3);
    let plan = payload(&call(&app, rw, "get_plan", json!({"from":date,"to":date})).await);
    assert_eq!(style_of(&plan, "Trail"), (json!("leaves"), json!("teal")));
    // Starter types use hills/sage, peaks/sky, ...; an unstyled new type gets a pair nobody has.
    let pairs: std::collections::HashSet<String> = plan["runTypes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| format!("{}/{}", t["pattern"], t["color"]))
        .collect();
    assert_eq!(
        pairs.len(),
        plan["runTypes"].as_array().unwrap().len(),
        "every type has its own pair"
    );

    // Restyling an existing type by name keeps its casing; the style changes.
    payload(
        &one_op(
            &app,
            rw,
            json!({"op":"upsert_run_type","name":"easy","pattern":"cloud"}),
        )
        .await,
    );
    let plan = payload(&call(&app, rw, "get_plan", json!({"from":date,"to":date})).await);
    assert_eq!(style_of(&plan, "Easy"), (json!("cloud"), json!("sage")));

    // Values outside the sets reject the operation.
    for bad in [json!({"pattern":"spiral"}), json!({"color":"neon"})] {
        let mut op = json!({"op":"upsert_run_type","name":"Bad"});
        op.as_object_mut()
            .unwrap()
            .extend(bad.as_object().unwrap().clone());
        let refused = one_op(&app, rw, op).await;
        assert!(error_message(&refused).contains("\"index\":0"));
    }
}

async fn skill_catalog(app: &axum::Router, access: &str) -> (Value, Vec<String>) {
    let tools = tool_list(app, access).await;
    let tool = tools[0].clone();
    assert_eq!(tool["name"], "read_skill");
    let handles = tool["inputSchema"]["properties"]["handle"]["enum"]
        .as_array()
        .unwrap()
        .iter()
        .map(|handle| handle.as_str().unwrap().to_owned())
        .collect();
    (tool, handles)
}

#[tokio::test]
async fn read_skill_lists_and_serves_only_the_skills_the_token_can_use() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (_, reader) = connect(&app, &who).await;
    let (_, writer) = connect_with(&app, &who, "activities:read plan:write").await;
    let (reader, writer) = (
        reader["access_token"].as_str().unwrap(),
        writer["access_token"].as_str().unwrap(),
    );

    let (tool, handles) = skill_catalog(&app, reader).await;
    assert_eq!(handles, ["analyze-run"]);
    assert_eq!(tool["annotations"]["readOnlyHint"], true);
    assert_eq!(tool["inputSchema"]["required"], json!(["handle"]));
    let description = tool["description"].as_str().unwrap();
    assert!(description.contains("analyze-run: "), "{description}");
    for hidden in ["plan-training", "lt-test", "shoes"] {
        assert!(!description.contains(hidden), "{hidden}");
    }

    let (tool, handles) = skill_catalog(&app, writer).await;
    assert_eq!(
        handles,
        ["analyze-run", "plan-training", "lt-test", "shoes"]
    );
    let description = tool["description"].as_str().unwrap();
    assert!(description.chars().count() <= 600, "{description}");
    for handle in &handles {
        assert!(description.contains(&format!("{handle}: ")), "{handle}");
    }

    let (_, racer) = connect_with(&app, &who, "activities:read races:write").await;
    let racer = racer["access_token"].as_str().unwrap();
    let (_, race_handles) = skill_catalog(&app, racer).await;
    assert_eq!(race_handles, ["analyze-run", "races"]);

    for (token, handles) in [
        (reader, vec!["analyze-run"]),
        (writer, handles.iter().map(String::as_str).collect()),
        (racer, vec!["races"]),
    ] {
        for handle in handles {
            let result = call(&app, token, "read_skill", json!({"handle": handle})).await;
            assert_eq!(result["isError"], false, "{handle}: {result}");
            let text = result["content"][0]["text"].as_str().unwrap();
            assert_eq!(result["content"].as_array().unwrap().len(), 1);
            let header = format!("{handle} (Runner's Garage {})", env!("CARGO_PKG_VERSION"));
            assert!(
                text.starts_with(&format!("{header}\n\n# ")),
                "{handle}: {text}"
            );
            assert!(
                !text.contains("scopes:") && !text.contains("when:"),
                "front matter leaked"
            );
            assert!(text.chars().count() <= 4_100, "{handle} is too long");
        }
    }

    // An unavailable or unknown handle is a tool error that lists what the token can read.
    for handle in ["plan-training", "nope"] {
        let result = call(&app, reader, "read_skill", json!({"handle": handle})).await;
        assert_eq!(result["isError"], true, "{handle}");
        let text = result["content"][0]["text"].as_str().unwrap();
        assert!(text.contains("Available: analyze-run."), "{text}");
        assert!(!text.contains("lt-test"), "{text}");
    }
    let result = call(&app, writer, "read_skill", json!({})).await;
    assert_eq!(result["isError"], true);
}

#[tokio::test]
async fn a_token_without_read_scope_cannot_read_skills() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (_, syncer) = connect_with(&app, &who, "garmin:sync").await;
    let (status, headers, _) = rpc(
        &app,
        syncer["access_token"].as_str().unwrap(),
        json!({"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"read_skill","arguments":{"handle":"analyze-run"}}}),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(headers.contains_key(header::WWW_AUTHENTICATE));
}

#[tokio::test]
async fn activity_tool_descriptions_say_what_local_date_means() {
    let (app, pool) = app().await;
    let who = runner(&pool, "Approved").await;
    let (_, reader) = connect(&app, &who).await;
    let tools = tool_list(&app, reader["access_token"].as_str().unwrap()).await;
    for name in ["list_activities", "get_activity"] {
        let tool = tools
            .as_array()
            .unwrap()
            .iter()
            .find(|tool| tool["name"] == name)
            .unwrap();
        let description = tool["description"].as_str().unwrap();
        assert!(
            description.contains("localDate") && description.contains("local calendar date"),
            "{name}: {description}"
        );
    }
}
