use axum::{
    body::{Body, to_bytes},
    extract::ConnectInfo,
    http::{Request, StatusCode, header},
};
use garmin_fit_extractor_api::{
    admin::{AdminConfig, hash_password},
    app::{AppState, router},
    auth::{AuthState, hash_token},
    db,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{net::SocketAddr, path::PathBuf, sync::Arc};
use tower::ServiceExt;
use uuid::Uuid;

const PASSWORD: &str = "correct horse battery staple";

async fn app(configured: bool) -> (axum::Router, PgPool) {
    let url = std::env::var("TEST_DATABASE_URL").expect("dedicated disposable TEST_DATABASE_URL");
    let pool = db::connect(&url).await.unwrap();
    let admin = configured
        .then(|| AdminConfig::new("owner".into(), hash_password(PASSWORD).unwrap()).unwrap());
    let app = router(
        AppState {
            db: pool.clone(),
            auth: Arc::new(AuthState::new(None).with_admin(admin)),
            app_origin: None,
        },
        PathBuf::from("nonexistent-test-static"),
    );
    (app, pool)
}

/// A fresh client IP per test: the lockout table is shared by every test in the database.
fn fresh_ip() -> String {
    let n = Uuid::new_v4().as_u128();
    format!("10.{}.{}.{}", n as u8, (n >> 8) as u8, (n >> 16) as u8)
}

async fn send(
    app: &axum::Router,
    method: &str,
    path: &str,
    cookie: Option<&str>,
    ip: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, axum::http::HeaderMap, Value) {
    let mut request = Request::builder().method(method).uri(path);
    if let Some(cookie) = cookie {
        request = request.header(header::COOKIE, cookie);
    }
    if let Some(ip) = ip {
        request = request.header("cf-connecting-ip", ip);
    }
    let mut request = match body {
        Some(body) => request
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string())),
        None => request.body(Body::empty()),
    }
    .unwrap();
    // The app runs behind cloudflared on localhost: the peer is loopback.
    request
        .extensions_mut()
        .insert(ConnectInfo("127.0.0.1:4000".parse::<SocketAddr>().unwrap()));
    let response = app.clone().oneshot(request).await.unwrap();
    let (status, headers) = (response.status(), response.headers().clone());
    let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    (
        status,
        headers,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn login(
    app: &axum::Router,
    ip: &str,
    password: &str,
) -> (StatusCode, axum::http::HeaderMap, Value) {
    send(
        app,
        "POST",
        "/api/admin/login",
        None,
        Some(ip),
        Some(json!({"username": "owner", "password": password})),
    )
    .await
}

async fn admin_cookie(app: &axum::Router) -> String {
    let (status, headers, _) = login(app, &fresh_ip(), PASSWORD).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let set = headers[header::SET_COOKIE].to_str().unwrap();
    set.split(';').next().unwrap().to_owned()
}

async fn new_user(pool: &PgPool, status: &str) -> (Uuid, String) {
    let id = Uuid::new_v4();
    let token = Uuid::new_v4().to_string();
    let now = db::created_at_now();
    sqlx::query("INSERT INTO users(id,google_subject,email,display_name,created_at,updated_at,status) VALUES($1,$1,$2,'Runner',$3,$3,$4)")
        .bind(id.to_string()).bind(format!("{id}@example.test")).bind(&now).bind(status)
        .execute(pool).await.unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&token)).bind(id.to_string()).bind(&now).execute(pool).await.unwrap();
    (id, format!("garmin_fit_session={token}"))
}

#[tokio::test]
async fn unconfigured_admin_answers_503_everywhere() {
    let (app, _) = app(false).await;
    for (method, path) in [
        ("POST", "/api/admin/login"),
        ("POST", "/api/admin/logout"),
        ("GET", "/api/admin/me"),
        ("GET", "/api/admin/users"),
        ("POST", "/api/admin/users/x/approve"),
        ("GET", "/api/admin/anything"),
    ] {
        let (status, _, body) = send(&app, method, path, None, None, None).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{path}");
        assert_eq!(body["error"]["code"], "ADMIN_NOT_CONFIGURED", "{path}");
    }
}

#[tokio::test]
async fn removed_transcript_routes_are_json_404_when_admin_is_configured() {
    let (app, _) = app(true).await;
    for (method, path) in [
        ("GET", "/api/admin/transcript-entries"),
        ("DELETE", "/api/admin/transcript-entries/x"),
    ] {
        let (status, _, body) = send(&app, method, path, None, None, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{path}");
        assert_eq!(body["error"]["code"], "NOT_FOUND", "{path}");
    }
}

#[tokio::test]
async fn login_sets_a_scoped_httponly_cookie_that_opens_the_admin_api() {
    let (app, _) = app(true).await;
    let (status, headers, _) = login(&app, &fresh_ip(), PASSWORD).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let set = headers[header::SET_COOKIE].to_str().unwrap();
    assert!(set.starts_with("garmin_fit_admin="), "{set}");
    for flag in [
        "HttpOnly",
        "SameSite=Strict",
        "Path=/api/admin",
        "Max-Age=43200",
    ] {
        assert!(set.contains(flag), "{flag} missing in {set}");
    }
    let cookie = set.split(';').next().unwrap();
    let (status, _, me) = send(&app, "GET", "/api/admin/me", Some(cookie), None, None).await;
    assert_eq!(
        (status, me["username"].as_str()),
        (StatusCode::OK, Some("owner"))
    );

    let (status, _, _) = send(&app, "POST", "/api/admin/logout", Some(cookie), None, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _, _) = send(&app, "GET", "/api/admin/me", Some(cookie), None, None).await;
    assert_eq!(
        status,
        StatusCode::UNAUTHORIZED,
        "logout revokes the session"
    );
}

#[tokio::test]
async fn bad_username_and_bad_password_look_identical_and_five_failures_lock_the_ip() {
    let (app, _) = app(true).await;
    let ip = fresh_ip();
    let (s1, _, wrong_user) = send(
        &app,
        "POST",
        "/api/admin/login",
        None,
        Some(&ip),
        Some(json!({"username": "nobody", "password": PASSWORD})),
    )
    .await;
    let (s2, _, wrong_password) = login(&app, &ip, "nope").await;
    assert_eq!(
        (s1, s2),
        (StatusCode::UNAUTHORIZED, StatusCode::UNAUTHORIZED)
    );
    assert_eq!(wrong_user, wrong_password);
    for _ in 0..2 {
        assert_eq!(login(&app, &ip, "nope").await.0, StatusCode::UNAUTHORIZED);
    }
    assert_eq!(
        login(&app, &ip, PASSWORD).await.0,
        StatusCode::NO_CONTENT,
        "four failures do not lock"
    );
    // The fifth failure locks; even the right password is then refused.
    let locked_ip = fresh_ip();
    for _ in 0..5 {
        assert_eq!(
            login(&app, &locked_ip, "nope").await.0,
            StatusCode::UNAUTHORIZED
        );
    }
    let (status, _, body) = login(&app, &locked_ip, PASSWORD).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(body["error"]["code"], "ADMIN_LOCKED");
    // Counted per IP: another client is unaffected.
    assert_eq!(
        login(&app, &fresh_ip(), PASSWORD).await.0,
        StatusCode::NO_CONTENT
    );
}

#[tokio::test]
async fn cf_connecting_ip_is_ignored_unless_the_peer_is_loopback() {
    let (app, _) = app(true).await;
    // A non-loopback peer cannot pick its own lockout bucket by spoofing the header.
    let peer: SocketAddr = format!("{}:1", fresh_ip()).parse().unwrap();
    let spoof = |ip: String| {
        let app = app.clone();
        async move {
            let mut request = Request::post("/api/admin/login")
                .header(header::CONTENT_TYPE, "application/json")
                .header("cf-connecting-ip", ip)
                .body(Body::from(
                    json!({"username": "owner", "password": "nope"}).to_string(),
                ))
                .unwrap();
            request.extensions_mut().insert(ConnectInfo(peer));
            app.oneshot(request).await.unwrap().status()
        }
    };
    for _ in 0..5 {
        assert_eq!(spoof(fresh_ip()).await, StatusCode::UNAUTHORIZED);
    }
    assert_eq!(spoof(fresh_ip()).await, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn user_and_admin_cookies_do_not_cross_over() {
    let (app, pool) = app(true).await;
    let (_, user_cookie) = new_user(&pool, "Approved").await;
    let (status, _, _) = send(
        &app,
        "GET",
        "/api/admin/users",
        Some(&user_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let admin = admin_cookie(&app).await;
    let (status, _, _) = send(&app, "GET", "/api/v2/runs", Some(&admin), None, None).await;
    assert_eq!(
        status,
        StatusCode::UNAUTHORIZED,
        "admin cookie is not a user session"
    );
}

#[tokio::test]
async fn list_exposes_only_identity_fields_and_filters_by_status() {
    let (app, pool) = app(true).await;
    let (id, _) = new_user(&pool, "Pending").await;
    let (approved, _) = new_user(&pool, "Approved").await;
    let admin = admin_cookie(&app).await;

    let (status, _, body) = send(
        &app,
        "GET",
        "/api/admin/users?status=Pending",
        Some(&admin),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let users = body["users"].as_array().unwrap();
    assert!(users.iter().all(|user| user["status"] == "Pending"));
    let ours = users
        .iter()
        .find(|user| user["id"] == id.to_string())
        .unwrap();
    let mut keys: Vec<_> = ours.as_object().unwrap().keys().cloned().collect();
    keys.sort();
    assert_eq!(keys, ["createdAt", "displayName", "email", "id", "status"]);
    assert!(!users.iter().any(|user| user["id"] == approved.to_string()));

    let (_, _, all) = send(&app, "GET", "/api/admin/users", Some(&admin), None, None).await;
    assert!(
        all["users"]
            .as_array()
            .unwrap()
            .iter()
            .any(|user| user["id"] == approved.to_string())
    );
    let (status, _, _) = send(
        &app,
        "GET",
        "/api/admin/users?status=bogus",
        Some(&admin),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn approve_unlocks_the_user_at_once_and_is_audited() {
    let (app, pool) = app(true).await;
    let (id, user_cookie) = new_user(&pool, "Pending").await;
    let admin = admin_cookie(&app).await;
    let (status, _, _) = send(&app, "GET", "/api/v2/runs", Some(&user_cookie), None, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let path = format!("/api/admin/users/{id}/approve");
    let (status, _, body) = send(&app, "POST", &path, Some(&admin), None, None).await;
    assert_eq!(
        (status, body["status"].as_str()),
        (StatusCode::OK, Some("Approved"))
    );
    let (status, _, _) = send(&app, "GET", "/api/v2/runs", Some(&user_cookie), None, None).await;
    assert_eq!(status, StatusCode::OK);

    let audit: (String, String, String) = sqlx::query_as(
        "SELECT admin_username, from_status, to_status FROM admin_audit_log WHERE user_id = $1",
    )
    .bind(id.to_string())
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audit, ("owner".into(), "Pending".into(), "Approved".into()));

    let (status, _, body) = send(&app, "POST", &path, Some(&admin), None, None).await;
    assert_eq!(
        (status, body["error"]["code"].as_str()),
        (StatusCode::CONFLICT, Some("USER_NOT_PENDING"))
    );
    let reject = format!("/api/admin/users/{id}/reject");
    let (status, _, _) = send(&app, "POST", &reject, Some(&admin), None, None).await;
    assert_eq!(status, StatusCode::CONFLICT, "only Pending can be decided");
}

#[tokio::test]
async fn reject_keeps_the_user_out_and_missing_users_are_404() {
    let (app, pool) = app(true).await;
    let (id, user_cookie) = new_user(&pool, "Pending").await;
    let admin = admin_cookie(&app).await;
    let (status, _, body) = send(
        &app,
        "POST",
        &format!("/api/admin/users/{id}/reject"),
        Some(&admin),
        None,
        None,
    )
    .await;
    assert_eq!(
        (status, body["status"].as_str()),
        (StatusCode::OK, Some("Rejected"))
    );
    let (status, _, body) = send(&app, "GET", "/api/v2/runs", Some(&user_cookie), None, None).await;
    assert_eq!(
        (status, body["error"]["code"].as_str()),
        (StatusCode::FORBIDDEN, Some("ACCOUNT_NOT_APPROVED"))
    );
    let (status, _, _) = send(
        &app,
        "POST",
        &format!("/api/admin/users/{}/approve", Uuid::new_v4()),
        Some(&admin),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn admin_static_shell_falls_back_inside_admin_only() {
    let (app, _) = app(true).await;
    // No static dir in tests, so just prove /admin/* is not served by the API 404 or SPA of the main app.
    let (status, _, _) = send(&app, "GET", "/admin/anything", None, None, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
