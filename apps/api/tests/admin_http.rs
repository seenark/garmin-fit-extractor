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
use sqlx::{AssertSqlSafe, PgPool};
use std::{net::SocketAddr, path::PathBuf, sync::Arc};
use tower::ServiceExt;
use uuid::Uuid;

const PASSWORD: &str = "correct horse battery staple";

async fn app(configured: bool) -> (axum::Router, PgPool) {
    app_with_origin(configured, None).await
}

async fn app_with_origin(configured: bool, origin: Option<&str>) -> (axum::Router, PgPool) {
    let url = std::env::var("TEST_DATABASE_URL").expect("dedicated disposable TEST_DATABASE_URL");
    let pool = db::connect(&url).await.unwrap();
    let admin = configured
        .then(|| AdminConfig::new("owner".into(), hash_password(PASSWORD).unwrap()).unwrap());
    let app = router(
        AppState {
            db: pool.clone(),
            auth: Arc::new(AuthState::new(None).with_admin(admin)),
            app_origin: origin.map(str::to_owned),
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
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .header("sec-fetch-site", "same-origin");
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
    // cloudflared on the host reaches the container through the bridge gateway or loopback.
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
async fn cf_connecting_ip_is_ignored_unless_the_peer_is_a_trusted_proxy() {
    let (app, _) = app(true).await;
    // A public (untrusted) peer cannot pick its own lockout bucket by spoofing the header.
    let n = Uuid::new_v4().as_u128();
    let peer: SocketAddr = format!("203.0.{}.{}:1", n as u8, (n >> 8) as u8)
        .parse()
        .unwrap();
    let spoof = |ip: String| {
        let app = app.clone();
        async move {
            let mut request = Request::post("/api/admin/login")
                .header("sec-fetch-site", "same-origin")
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
async fn a_trusted_proxy_peer_names_the_client_through_cf_connecting_ip() {
    let (app, _) = app(true).await;
    // The Docker bridge gateway is the peer behind docker-proxy; each real client has its own bucket.
    let gateway: SocketAddr = "192.168.16.1:5000".parse().unwrap();
    let attempt = |ip: String| {
        let app = app.clone();
        async move {
            let mut request = Request::post("/api/admin/login")
                .header("sec-fetch-site", "same-origin")
                .header(header::CONTENT_TYPE, "application/json")
                .header("cf-connecting-ip", ip)
                .body(Body::from(
                    json!({"username": "owner", "password": "nope"}).to_string(),
                ))
                .unwrap();
            request.extensions_mut().insert(ConnectInfo(gateway));
            app.oneshot(request).await.unwrap().status()
        }
    };
    let victim = fresh_ip();
    for _ in 0..5 {
        assert_eq!(attempt(victim.clone()).await, StatusCode::UNAUTHORIZED);
    }
    assert_eq!(attempt(victim).await, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(attempt(fresh_ip()).await, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn parallel_wrong_passwords_never_exceed_five_checks() {
    let (app, pool) = app(true).await;
    let ip = fresh_ip();
    let results = futures_util::future::join_all((0..24).map(|_| login(&app, &ip, "nope"))).await;
    let checked = results
        .iter()
        .filter(|(status, ..)| *status == StatusCode::UNAUTHORIZED)
        .count();
    assert!(checked <= 5, "{checked} password checks ran");
    // Busy (429 ADMIN_BUSY) requests are not counted. Sequential tries fill the rest of the window.
    let mut total = checked;
    loop {
        let (status, _, body) = login(&app, &ip, "nope").await;
        if status == StatusCode::TOO_MANY_REQUESTS {
            assert_eq!(body["error"]["code"], "ADMIN_LOCKED");
            break;
        }
        total += 1;
    }
    assert_eq!(total, 5, "exactly five checks per window");
    let counted: i32 =
        sqlx::query_scalar("SELECT failures FROM admin_login_attempts WHERE ip = $1")
            .bind(&ip)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(counted > 5);
    let (_, _, body) = login(&app, &ip, PASSWORD).await;
    assert_eq!(body["error"]["code"], "ADMIN_LOCKED");
}

#[tokio::test]
async fn cross_site_admin_writes_are_rejected() {
    let origin = "https://fit.example.test";
    let (app, pool) = app_with_origin(true, Some(origin)).await;
    let (id, _) = new_user(&pool, "Pending").await;
    let (status, headers, _) = login(&app, &fresh_ip(), PASSWORD).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let set = headers[header::SET_COOKIE].to_str().unwrap();
    assert!(set.starts_with("__Host-garmin_fit_admin="), "{set}");
    for flag in ["Secure", "HttpOnly", "SameSite=Strict", "Path=/;"] {
        assert!(set.contains(flag), "{flag} missing in {set}");
    }
    let cookie = set.split(';').next().unwrap();
    let path = format!("/api/admin/users/{id}/approve");
    let post = |site: Option<&'static str>, origin: Option<&'static str>| {
        let app = app.clone();
        let (cookie, path) = (cookie.to_owned(), path.clone());
        async move {
            let mut request = Request::post(path).header(header::COOKIE, cookie);
            if let Some(site) = site {
                request = request.header("sec-fetch-site", site);
            }
            if let Some(origin) = origin {
                request = request.header(header::ORIGIN, origin);
            }
            let mut request = request.body(Body::empty()).unwrap();
            request
                .extensions_mut()
                .insert(ConnectInfo("127.0.0.1:4000".parse::<SocketAddr>().unwrap()));
            app.oneshot(request).await.unwrap().status()
        }
    };
    for (site, origin) in [
        (Some("same-site"), None),
        (Some("cross-site"), Some("https://evil.example.test")),
        (None, Some("https://evil.example.test")),
        (None, None),
    ] {
        assert_eq!(
            post(site, origin).await,
            StatusCode::FORBIDDEN,
            "{site:?} {origin:?}"
        );
    }
    let status: String = sqlx::query_scalar("SELECT status FROM users WHERE id = $1")
        .bind(id.to_string())
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(status, "Pending");
    assert_eq!(
        post(None, Some("https://fit.example.test")).await,
        StatusCode::OK
    );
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
    assert_eq!(
        keys,
        [
            "createdAt",
            "displayName",
            "email",
            "id",
            "raceEditor",
            "status"
        ]
    );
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

async fn runs(app: &axum::Router, cookie: &str) -> StatusCode {
    send(app, "GET", "/api/v2/runs", Some(cookie), None, None)
        .await
        .0
}

async fn seed_owned_rows(pool: &PgPool, id: Uuid) {
    let (uid, now) = (id.to_string(), db::created_at_now());
    for table in ["oauth_access_tokens", "oauth_refresh_tokens"] {
        sqlx::query(AssertSqlSafe(format!("INSERT INTO {table}(token_hash,client_id,user_id,scope,resource,created_at,expires_at) VALUES($1,'c',$2,'activities:read','r',$3,'2099-01-01T00:00:00.000Z')")))
            .bind(format!("{table}-{id}")).bind(&uid).bind(&now).execute(pool).await.unwrap();
    }
    sqlx::query("INSERT INTO user_hr_zones(owner_id,boundaries_bpm) VALUES($1,'{100,120,140}')")
        .bind(&uid)
        .execute(pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO planned_workouts(id,owner_id,date,kind,title,author) VALUES($1,$2,'2026-01-01','Run','Easy','User')")
        .bind(Uuid::new_v4().to_string()).bind(&uid).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO runs_sources(id,owner_id,sha256,size_bytes,bytes,integrity) VALUES($1,$2,$3,1,'\\x00','verified')")
        .bind(Uuid::new_v4().to_string()).bind(&uid).bind(vec![0u8; 32]).execute(pool).await.unwrap();
}

async fn count_for(pool: &PgPool, table: &str, column: &str, id: Uuid) -> i64 {
    sqlx::query_scalar(AssertSqlSafe(format!(
        "SELECT count(*) FROM {table} WHERE {column} = $1"
    )))
    .bind(id.to_string())
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn audit_of(pool: &PgPool, id: Uuid) -> Vec<(String, String, String)> {
    sqlx::query_as("SELECT admin_username, from_status, to_status FROM admin_audit_log WHERE user_id = $1 ORDER BY id")
        .bind(id.to_string()).fetch_all(pool).await.unwrap()
}

#[tokio::test]
async fn suspend_revokes_sessions_and_tokens_at_once_and_reactivate_needs_a_new_login() {
    let (app, pool) = app(true).await;
    let (id, user_cookie) = new_user(&pool, "Approved").await;
    seed_owned_rows(&pool, id).await;
    let admin = admin_cookie(&app).await;
    let bearer = format!("{id}-bearer");
    sqlx::query("INSERT INTO oauth_access_tokens(token_hash,client_id,user_id,scope,resource,created_at,expires_at) VALUES($1,'c',$2,'s','r',$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&bearer)).bind(id.to_string()).bind(db::created_at_now()).execute(&pool).await.unwrap();
    assert!(
        db::find_access_token(&pool, &bearer)
            .await
            .unwrap()
            .is_some()
    );
    assert_eq!(runs(&app, &user_cookie).await, StatusCode::OK);

    let path = format!("/api/admin/users/{id}/suspend");
    let (status, _, body) = send(&app, "POST", &path, Some(&admin), None, None).await;
    assert_eq!(
        (status, body["status"].as_str()),
        (StatusCode::OK, Some("Suspended"))
    );
    assert_eq!(
        runs(&app, &user_cookie).await,
        StatusCode::UNAUTHORIZED,
        "session is gone"
    );
    assert!(
        db::find_access_token(&pool, &bearer)
            .await
            .unwrap()
            .is_none()
    );
    for table in [
        "sessions",
        "oauth_access_tokens",
        "oauth_refresh_tokens",
        "oauth_authorization_codes",
    ] {
        assert_eq!(count_for(&pool, table, "user_id", id).await, 0, "{table}");
    }
    assert_eq!(
        count_for(&pool, "user_hr_zones", "owner_id", id).await,
        1,
        "data stays"
    );
    assert_eq!(
        send(&app, "POST", &path, Some(&admin), None, None).await.0,
        StatusCode::CONFLICT
    );

    let path = format!("/api/admin/users/{id}/reactivate");
    let (status, _, body) = send(&app, "POST", &path, Some(&admin), None, None).await;
    assert_eq!(
        (status, body["status"].as_str()),
        (StatusCode::OK, Some("Approved"))
    );
    assert_eq!(
        runs(&app, &user_cookie).await,
        StatusCode::UNAUTHORIZED,
        "old cookie stays dead"
    );
    assert!(
        db::find_access_token(&pool, &bearer)
            .await
            .unwrap()
            .is_none()
    );
    assert_eq!(
        send(&app, "POST", &path, Some(&admin), None, None).await.0,
        StatusCode::CONFLICT
    );

    let token = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&token)).bind(id.to_string()).bind(db::created_at_now()).execute(&pool).await.unwrap();
    assert_eq!(
        runs(&app, &format!("garmin_fit_session={token}")).await,
        StatusCode::OK
    );
    assert_eq!(
        audit_of(&pool, id).await,
        vec![
            ("owner".into(), "Approved".into(), "Suspended".into()),
            ("owner".into(), "Suspended".into(), "Approved".into()),
        ]
    );
}

#[tokio::test]
async fn delete_needs_the_exact_email_and_leaves_no_row_in_any_user_table() {
    let (app, pool) = app(true).await;
    let (id, _) = new_user(&pool, "Approved").await;
    seed_owned_rows(&pool, id).await;
    let (other, _) = new_user(&pool, "Approved").await;
    seed_owned_rows(&pool, other).await;
    let admin = admin_cookie(&app).await;
    let path = format!("/api/admin/users/{id}");

    let (status, _, body) = send(
        &app,
        "DELETE",
        &path,
        Some(&admin),
        None,
        Some(json!({"confirmEmail": "nope@example.test"})),
    )
    .await;
    assert_eq!(
        (status, body["error"]["code"].as_str()),
        (StatusCode::BAD_REQUEST, Some("CONFIRM_EMAIL_MISMATCH"))
    );
    assert_eq!(count_for(&pool, "users", "id", id).await, 1);
    assert_eq!(
        send(
            &app,
            "DELETE",
            &path,
            None,
            None,
            Some(json!({"confirmEmail": "x"}))
        )
        .await
        .0,
        StatusCode::UNAUTHORIZED
    );

    // Every table with an owner/user column must reference users with ON DELETE CASCADE,
    // so a future table without it fails here instead of leaking a deleted user's rows.
    let columns: Vec<(String, String)> = sqlx::query_as(
        "SELECT table_name, column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND column_name IN ('owner_id', 'user_id')
           AND table_name <> 'admin_audit_log' ORDER BY 1",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert!(columns.len() >= 15, "{columns:?}");
    // Composite FKs through runs_activities etc. cascade transitively, so close over the FK graph.
    let edges: Vec<(String, String)> = sqlx::query_as(
        "SELECT conrelid::regclass::text, confrelid::regclass::text FROM pg_constraint
         WHERE contype = 'f' AND confdeltype = 'c'",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    let mut covered = vec!["users".to_owned()];
    while let Some((child, _)) = edges
        .iter()
        .find(|(c, p)| covered.contains(p) && !covered.contains(c))
    {
        covered.push(child.clone());
    }
    for (table, column) in &columns {
        assert!(
            covered.contains(table),
            "{table}.{column} is not reachable from users by ON DELETE CASCADE"
        );
    }

    let upper = json!({"confirmEmail": format!("{id}@EXAMPLE.test")});
    assert_eq!(
        send(&app, "DELETE", &path, Some(&admin), None, Some(upper))
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    for (table, column) in &columns {
        assert_eq!(
            count_for(&pool, table, column, id).await,
            0,
            "{table}.{column}"
        );
    }
    assert_eq!(count_for(&pool, "users", "id", id).await, 0);
    assert_eq!(
        count_for(&pool, "user_hr_zones", "owner_id", other).await,
        1,
        "others untouched"
    );
    assert_eq!(
        audit_of(&pool, id).await,
        vec![("owner".into(), "Approved".into(), "Deleted".into())]
    );
    let again = json!({"confirmEmail": "x"});
    assert_eq!(
        send(&app, "DELETE", &path, Some(&admin), None, Some(again))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn audit_pages_newest_first_and_exposes_no_run_data() {
    let (app, pool) = app(true).await;
    let (id, _) = new_user(&pool, "Pending").await;
    seed_owned_rows(&pool, id).await;
    let admin = admin_cookie(&app).await;
    for action in ["approve", "suspend", "reactivate"] {
        let path = format!("/api/admin/users/{id}/{action}");
        assert_eq!(
            send(&app, "POST", &path, Some(&admin), None, None).await.0,
            StatusCode::OK
        );
    }
    assert_eq!(
        send(&app, "GET", "/api/admin/audit", None, None, None)
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );

    // The audit table is shared with concurrent tests: page by id, then pick this user's rows.
    let (status, _, page) = send(
        &app,
        "GET",
        "/api/admin/audit?limit=1",
        Some(&admin),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(page["entries"].as_array().unwrap().len(), 1);
    let before = page["nextBefore"].as_str().unwrap();
    let (_, _, next) = send(
        &app,
        "GET",
        &format!("/api/admin/audit?limit=1&before={before}"),
        Some(&admin),
        None,
        None,
    )
    .await;
    assert!(next["entries"][0]["id"].as_str().unwrap() < before);

    let (_, _, all) = send(
        &app,
        "GET",
        "/api/admin/audit?limit=200",
        Some(&admin),
        None,
        None,
    )
    .await;
    let mine: Vec<_> = all["entries"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["userId"] == id.to_string())
        .collect();
    let steps: Vec<_> = mine
        .iter()
        .map(|e| {
            (
                e["fromStatus"].as_str().unwrap(),
                e["toStatus"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        steps,
        [
            ("Suspended", "Approved"),
            ("Approved", "Suspended"),
            ("Pending", "Approved")
        ]
    );
    assert_eq!(mine[0]["adminUsername"], "owner");
    assert!(mine[0]["createdAt"].is_string());

    let (_, _, users) = send(&app, "GET", "/api/admin/users", Some(&admin), None, None).await;
    let mut keys: Vec<_> = users["users"][0]
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect();
    keys.sort();
    assert_eq!(
        keys,
        [
            "createdAt",
            "displayName",
            "email",
            "id",
            "raceEditor",
            "status"
        ]
    );
}
