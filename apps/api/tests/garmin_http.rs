use axum::{
    Router,
    body::{Body, to_bytes},
    extract::State,
    http::{HeaderMap, Request, StatusCode, header},
    routing::post,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{Duration, Utc};
use garmin_fit_extractor_api::{
    app::{AppState, router},
    auth::{AuthState, hash_token},
    config::GarminConfig,
    db, garmin,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{
    io::Write,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
};
use tower::ServiceExt;
use uuid::Uuid;

const GOOD_KEY: &str = "good-personal-api-key-1234567890";
const OTHER_KEY: &str = "other-personal-api-key-0987654321";

/// Stub Garmin token endpoint: accepts the two known keys, counts calls, answers a 24h JWT.
struct Stub {
    base_url: String,
    calls: Arc<AtomicUsize>,
    last_token: Arc<Mutex<String>>,
}

async fn stub() -> Stub {
    let calls = Arc::new(AtomicUsize::new(0));
    let last_token = Arc::new(Mutex::new(String::new()));
    async fn token(
        State((calls, last)): State<(Arc<AtomicUsize>, Arc<Mutex<String>>)>,
        headers: HeaderMap,
    ) -> (StatusCode, String) {
        let n = calls.fetch_add(1, Ordering::SeqCst);
        let auth = headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        if auth != format!("ApiKey {GOOD_KEY}") && auth != format!("ApiKey {OTHER_KEY}") {
            return (StatusCode::UNAUTHORIZED, "bad key".into());
        }
        let exp = (Utc::now() + Duration::hours(24)).timestamp();
        let payload = URL_SAFE_NO_PAD.encode(json!({ "exp": exp, "n": n }).to_string());
        let jwt = format!("eyJhbGciOiJub25lIn0.{payload}.signature{n}");
        *last.lock().unwrap() = jwt.clone();
        (StatusCode::OK, jwt)
    }
    let app = Router::new()
        .route(
            "/personalapitoken-service/personal-api/personal-api-key/token",
            post(token),
        )
        .with_state((calls.clone(), last_token.clone()));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    Stub {
        base_url,
        calls,
        last_token,
    }
}

async fn setup(configured: bool, base_url: &str) -> (Router, AppState, PgPool) {
    let url = std::env::var("TEST_DATABASE_URL").expect("dedicated disposable TEST_DATABASE_URL");
    let pool = db::connect(&url).await.unwrap();
    let garmin = GarminConfig {
        encryption_key: configured.then_some([7u8; 32]),
        base_url: base_url.to_owned(),
        ..GarminConfig::default()
    };
    let state = AppState {
        db: pool.clone(),
        auth: Arc::new(AuthState::new(None).with_garmin(garmin)),
        app_origin: None,
    };
    (
        router(state.clone(), PathBuf::from("nonexistent-test-static")),
        state,
        pool,
    )
}

async fn user(pool: &PgPool, status: &str) -> (String, String) {
    let id = Uuid::new_v4().to_string();
    let token = Uuid::new_v4().to_string();
    let now = db::created_at_now();
    sqlx::query("INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,$1,$2,$3,$3,$4)")
        .bind(&id).bind(format!("{id}@example.test")).bind(&now).bind(status)
        .execute(pool).await.unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&token)).bind(&id).bind(&now).execute(pool).await.unwrap();
    (id, token)
}

/// Returns status and the raw body so tests can assert no secret leaks.
async fn send(
    app: &Router,
    method: &str,
    token: &str,
    payload: Option<Value>,
) -> (StatusCode, String) {
    let mut request = Request::builder()
        .method(method)
        .uri("/api/v2/garmin/connection")
        .header(header::COOKIE, format!("garmin_fit_session={token}"));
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
    (status, String::from_utf8(bytes.to_vec()).unwrap())
}

fn in_days(days: i64) -> String {
    (Utc::now().date_naive() + Duration::days(days)).to_string()
}

fn put(key: &str, days: i64) -> Option<Value> {
    Some(json!({ "apiKey": key, "keyExpiresOn": in_days(days) }))
}

#[derive(Clone, Default)]
struct LogBuffer(Arc<Mutex<Vec<u8>>>);
impl Write for LogBuffer {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}
impl<'a> tracing_subscriber::fmt::MakeWriter<'a> for LogBuffer {
    type Writer = LogBuffer;
    fn make_writer(&'a self) -> Self::Writer {
        self.clone()
    }
}

#[tokio::test]
async fn valid_key_is_saved_encrypted_and_never_echoed_or_logged() {
    let logs = LogBuffer::default();
    // current-thread test runtime: the guard covers every task spawned by oneshot.
    let _guard = tracing::subscriber::set_default(
        tracing_subscriber::fmt()
            .with_max_level(tracing::Level::TRACE)
            .with_writer(logs.clone())
            .finish(),
    );
    let stub = stub().await;
    let (app, state, pool) = setup(true, &stub.base_url).await;
    let (id, token) = user(&pool, "Approved").await;

    assert_eq!(
        send(&app, "GET", &token, None).await.1,
        r#"{"daysLeft":null,"keyExpiresOn":null,"status":"none"}"#
    );

    let (status, body) = send(&app, "PUT", &token, put(GOOD_KEY, 90)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let json: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(
        (json["status"].as_str(), json["daysLeft"].as_i64()),
        (Some("connected"), Some(90))
    );
    let (status, get_body) = send(&app, "GET", &token, None).await;
    assert_eq!(status, StatusCode::OK);

    let jwt = stub.last_token.lock().unwrap().clone();
    for text in [
        &body,
        &get_body,
        &String::from_utf8(logs.0.lock().unwrap().clone()).unwrap(),
    ] {
        assert!(
            !text.contains(GOOD_KEY) && !text.contains(&jwt),
            "secret leaked: {text}"
        );
    }

    let row: (Vec<u8>, Vec<u8>) = sqlx::query_as(
        "SELECT key_ciphertext, key_nonce FROM garmin_connections WHERE owner_id=$1",
    )
    .bind(&id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(
        !row.0
            .windows(GOOD_KEY.len())
            .any(|w| w == GOOD_KEY.as_bytes())
    );
    assert_eq!(
        garmin::decrypt(&state, &id, &row.0, &row.1).unwrap(),
        GOOD_KEY
    );
    assert!(
        garmin::decrypt(&state, "someone-else", &row.0, &row.1).is_err(),
        "AAD binds to the owner"
    );

    // Saving cached the token; access_token reuses it without another exchange.
    let calls = stub.calls.load(Ordering::SeqCst);
    assert_eq!(garmin::access_token(&state, &id).await.unwrap(), jwt);
    assert_eq!(stub.calls.load(Ordering::SeqCst), calls);
    // A stale cache (inside the 5 minute margin) triggers a fresh exchange.
    sqlx::query("UPDATE garmin_connections SET token_expires_at=$2 WHERE owner_id=$1")
        .bind(&id)
        .bind(Utc::now().timestamp() + 60)
        .execute(&pool)
        .await
        .unwrap();
    assert_ne!(garmin::access_token(&state, &id).await.unwrap(), jwt);
    assert_eq!(stub.calls.load(Ordering::SeqCst), calls + 1);
}

#[tokio::test]
async fn rejected_key_returns_400_and_changes_nothing() {
    let stub = stub().await;
    let (app, _, pool) = setup(true, &stub.base_url).await;
    let (id, token) = user(&pool, "Approved").await;

    let (status, body) = send(&app, "PUT", &token, put("wrong-key-value-abcdef", 90)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body.contains("GARMIN_KEY_REJECTED") && !body.contains("wrong-key-value-abcdef"));
    let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM garmin_connections WHERE owner_id=$1")
        .bind(&id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(rows, 0);

    // A rejected replacement leaves the existing connection untouched.
    assert_eq!(
        send(&app, "PUT", &token, put(GOOD_KEY, 90)).await.0,
        StatusCode::OK
    );
    assert_eq!(
        send(&app, "PUT", &token, put("wrong-key-value-abcdef", 30))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let json: Value = serde_json::from_str(&send(&app, "GET", &token, None).await.1).unwrap();
    assert_eq!(json["daysLeft"], 90);
}

#[tokio::test]
async fn replace_expiry_status_and_delete() {
    let stub = stub().await;
    let (app, _, pool) = setup(true, &stub.base_url).await;
    let (id, token) = user(&pool, "Approved").await;

    for (days, expected) in [(13, "expiring"), (14, "connected"), (0, "expiring")] {
        let (status, body) = send(&app, "PUT", &token, put(GOOD_KEY, days)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let json: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(
            (json["status"].as_str(), json["daysLeft"].as_i64()),
            (Some(expected), Some(days))
        );
    }
    // Replace with a different key; the expired state is reached when the stored date passes.
    assert_eq!(
        send(&app, "PUT", &token, put(OTHER_KEY, 30)).await.0,
        StatusCode::OK
    );
    sqlx::query(
        "UPDATE garmin_connections SET key_expires_on = current_date - 1 WHERE owner_id=$1",
    )
    .bind(&id)
    .execute(&pool)
    .await
    .unwrap();
    let json: Value = serde_json::from_str(&send(&app, "GET", &token, None).await.1).unwrap();
    assert_eq!(json["status"], "expired");

    for bad in [
        Some(json!({ "apiKey": GOOD_KEY, "keyExpiresOn": in_days(-1) })),
        Some(json!({ "apiKey": GOOD_KEY, "keyExpiresOn": "not-a-date" })),
        Some(json!({ "apiKey": "  ", "keyExpiresOn": in_days(30) })),
        Some(json!({ "apiKey": GOOD_KEY })),
    ] {
        assert_eq!(
            send(&app, "PUT", &token, bad).await.0,
            StatusCode::BAD_REQUEST
        );
    }

    assert_eq!(
        send(&app, "DELETE", &token, None).await.0,
        StatusCode::NO_CONTENT
    );
    assert!(send(&app, "GET", &token, None).await.1.contains("\"none\""));
}

#[tokio::test]
async fn owners_are_isolated_and_unapproved_users_refused() {
    let stub = stub().await;
    let (app, _, pool) = setup(true, &stub.base_url).await;
    let (_, alice) = user(&pool, "Approved").await;
    let (_, bob) = user(&pool, "Approved").await;
    let (_, pending) = user(&pool, "Pending").await;

    assert_eq!(
        send(&app, "PUT", &alice, put(GOOD_KEY, 90)).await.0,
        StatusCode::OK
    );
    assert!(send(&app, "GET", &bob, None).await.1.contains("\"none\""));
    assert_eq!(
        send(&app, "DELETE", &bob, None).await.0,
        StatusCode::NO_CONTENT
    );
    assert!(
        send(&app, "GET", &alice, None)
            .await
            .1
            .contains("\"connected\"")
    );

    for method in ["GET", "PUT", "DELETE"] {
        let (status, body) = send(&app, method, &pending, put(GOOD_KEY, 90)).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{method}");
        assert!(body.contains("ACCOUNT_NOT_APPROVED"));
    }
    assert_eq!(
        send(&app, "GET", "no-such-session", None).await.0,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn missing_encryption_key_answers_503_without_calling_garmin() {
    let stub = stub().await;
    let (app, _, pool) = setup(false, &stub.base_url).await;
    let (_, token) = user(&pool, "Approved").await;
    for method in ["GET", "PUT", "DELETE"] {
        let (status, body) = send(&app, method, &token, put(GOOD_KEY, 90)).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{method}");
        assert!(body.contains("GARMIN_NOT_CONFIGURED"));
    }
    assert_eq!(stub.calls.load(Ordering::SeqCst), 0);
}
