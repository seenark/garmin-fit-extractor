use axum::{
    body::{Body, to_bytes},
    http::{HeaderMap, Request, StatusCode, header},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use garmin_fit_extractor_api::{
    app::{AppState, router},
    auth::{AuthState, hash_token},
    db,
    runs::{jobs, store},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use std::{path::PathBuf, sync::Arc};
use tower::ServiceExt;
use uuid::Uuid;

const ORIGIN: &str = "https://runner.test";
const RESOURCE: &str = "https://runner.test/mcp";
const CALLBACK: &str = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER: &str = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

struct Runner {
    id: Uuid,
    cookie: String,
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
    assert_eq!(directory, expected, "verify disposable database first");
    verification.close().await;
    let pool = db::connect(&url).await.unwrap();
    let app = router(
        AppState {
            db: pool.clone(),
            auth: Arc::new(AuthState::new(None)),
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

async fn register(app: &axum::Router, redirect: &str) -> (StatusCode, Value) {
    let (status, _, body) = send(
        app,
        Request::post("/oauth/register")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({"client_name":"Claude","redirect_uris":[redirect],"token_endpoint_auth_method":"none","grant_types":["authorization_code","refresh_token"],"response_types":["code"]}).to_string(),
            ))
            .unwrap(),
    )
    .await;
    (status, json_of(&body))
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

/// Consent page, approval, and the code from the callback redirect.
async fn authorize(app: &axum::Router, who: &Runner, client_id: &str, resource: &str) -> String {
    let (status, _, page) = send(
        app,
        Request::get(authorize_url(client_id, resource, "activities:read"))
            .header(header::COOKIE, &who.cookie)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let page = String::from_utf8(page).unwrap();
    assert!(
        page.contains("อนุญาต") && page.contains("activities:read"),
        "Thai consent"
    );
    let token = page
        .split("name=\"request\" value=\"")
        .nth(1)
        .and_then(|rest| rest.split('"').next())
        .expect("request token in consent form");
    let (status, headers, _) = send(
        app,
        Request::post("/oauth/authorize")
            .header(header::COOKIE, &who.cookie)
            .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
            .body(Body::from(format!("request={token}&decision=approve")))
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

/// Registers a client, signs in and returns (client_id, token response).
async fn connect(app: &axum::Router, who: &Runner) -> (String, Value) {
    let (_, client) = register(app, CALLBACK).await;
    let client_id = client["client_id"].as_str().unwrap().to_owned();
    let code = authorize(app, who, &client_id, RESOURCE).await;
    let (status, tokens) = token_request(app, code_body(&client_id, &code, VERIFIER, "")).await;
    assert_eq!(status, StatusCode::OK, "{tokens}");
    (client_id, tokens)
}

async fn rpc(app: &axum::Router, access: &str, body: Value) -> (StatusCode, HeaderMap, Value) {
    let (status, headers, bytes) = send(
        app,
        Request::post("/mcp")
            .header(header::AUTHORIZATION, format!("Bearer {access}"))
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::ACCEPT, "application/json, text/event-stream")
            .body(Body::from(body.to_string()))
            .unwrap(),
    )
    .await;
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
    static IMPORTING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _slot = IMPORTING.lock().await;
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
        assert!(challenge.contains("scope=\"activities:read\""));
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
            json!(["activities:read", "plan:write", "garmin:sync"])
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
    assert_eq!(
        document["registration_endpoint"],
        format!("{ORIGIN}/oauth/register")
    );
    assert_eq!(document["token_endpoint"], format!("{ORIGIN}/oauth/token"));
    assert_eq!(
        document["token_endpoint_auth_methods_supported"],
        json!(["none"])
    );
}

#[tokio::test]
async fn registration_allows_claude_and_loopback_callbacks_only() {
    let (app, _) = app().await;
    let (status, client) = register(&app, CALLBACK).await;
    assert_eq!(status, StatusCode::CREATED);
    assert!(client["client_id"].as_str().unwrap().starts_with("rg_"));
    assert_eq!(client["token_endpoint_auth_method"], "none");
    assert_eq!(client["redirect_uris"], json!([CALLBACK]));
    assert_eq!(
        register(&app, "http://127.0.0.1:3118/callback").await.0,
        StatusCode::CREATED
    );
    for evil in [
        "https://evil.example/api/mcp/auth_callback",
        "https://claude.ai.evil.example/api/mcp/auth_callback",
        "http://claude.ai/api/mcp/auth_callback",
        "https://claude.ai/other",
    ] {
        let (status, error) = register(&app, evil).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{evil}");
        assert_eq!(error["error"], "invalid_redirect_uri");
    }
    let (status, _, body) = send(
        &app,
        Request::post("/oauth/register")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({"redirect_uris":[CALLBACK],"token_endpoint_auth_method":"client_secret_basic"}).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(json_of(&body)["error"], "invalid_client_metadata");
}

#[tokio::test]
async fn authorization_enforces_pkce_resource_status_and_single_use() {
    let (app, pool) = app().await;
    let alice = runner(&pool, "Approved").await;
    let (_, client) = register(&app, CALLBACK).await;
    let client_id = client["client_id"].as_str().unwrap();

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
    let code = authorize(&app, &alice, client_id, RESOURCE).await;
    let wrong = "A".repeat(43);
    let (status, error) = token_request(&app, code_body(client_id, &code, &wrong, "")).await;
    assert_eq!(
        (status, &error["error"]),
        (StatusCode::BAD_REQUEST, &json!("invalid_grant"))
    );
    let (status, _) = token_request(&app, code_body(client_id, &code, VERIFIER, "")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "code is single use");

    // Wrong resource at the token endpoint.
    let code = authorize(&app, &alice, client_id, RESOURCE).await;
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
    // The rotated access token still reaches MCP, and the old one is still valid until it expires.
    let (status, _, _) = rpc(
        &app,
        rotated["access_token"].as_str().unwrap(),
        json!({"jsonrpc":"2.0","id":1,"method":"ping"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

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

    let (status, headers, init) = rpc(
        &app,
        a,
        json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"claude-ai","version":"1"}}}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        headers[header::CONTENT_TYPE]
            .to_str()
            .unwrap()
            .starts_with("application/json")
    );
    assert_eq!(init["result"]["protocolVersion"], "2025-06-18");
    assert!(init["result"]["capabilities"]["tools"].is_object());
    let (_, _, init) = rpc(
        &app,
        a,
        json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"1999-01-01"}}),
    )
    .await;
    assert_eq!(init["result"]["protocolVersion"], "2025-11-25");
    let (status, _, empty) = send(
        &app,
        Request::post("/mcp")
            .header(header::AUTHORIZATION, format!("Bearer {a}"))
            .body(Body::from(
                json!({"jsonrpc":"2.0","method":"notifications/initialized"}).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!((status, empty.len()), (StatusCode::ACCEPTED, 0));

    let (_, _, listed) = rpc(
        &app,
        a,
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
    )
    .await;
    let tools = listed["result"]["tools"].as_array().unwrap();
    let names: Vec<_> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert_eq!(
        names,
        [
            "list_activities",
            "get_activity",
            "get_thresholds",
            "get_plan"
        ]
    );
    for tool in tools {
        assert_eq!(tool["annotations"]["readOnlyHint"], true);
        assert_eq!(tool["inputSchema"]["type"], "object");
        let description = tool["description"].as_str().unwrap();
        assert!(description.contains("Low Confidence") && description.contains("Recorded Metric"));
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

    // get_activity: schema 2.1.0, samples only on request, never someone else's run.
    let lean = payload(&call(&app, a, "get_activity", json!({"activityId":activity})).await);
    assert_eq!(lean["schemaVersion"], "2.1.0");
    assert_eq!(lean["activities"][0]["id"], activity);
    assert!(lean["activities"][0].get("samples").is_none());
    assert!(lean["activities"][0]["laps"].is_array());
    let full = payload(
        &call(
            &app,
            a,
            "get_activity",
            json!({"activityId":activity,"includeSamples":true}),
        )
        .await,
    );
    assert!(
        full["activities"][0]["samples"]
            .as_array()
            .is_some_and(|s| !s.is_empty())
    );
    let denied = call(&app, b, "get_activity", json!({"activityId":activity})).await;
    assert_eq!(denied["isError"], true);
    assert!(!denied.to_string().contains("schemaVersion"));

    // get_thresholds and get_plan
    let thresholds = payload(&call(&app, a, "get_thresholds", json!({})).await);
    assert!(thresholds.get("latest").is_some() && thresholds["trend"].is_object());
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
