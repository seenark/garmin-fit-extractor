use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use garmin_fit_extractor_api::{
    app::{AppState, router},
    auth::{AuthState, hash_token},
    db,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{path::PathBuf, sync::Arc};
use tower::ServiceExt;
use uuid::Uuid;

const VERSION: &str = "2026-12-31";

async fn app() -> (axum::Router, PgPool) {
    let url = std::env::var("TEST_DATABASE_URL").expect("dedicated disposable TEST_DATABASE_URL");
    let pool = db::connect(&url).await.unwrap();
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

/// An Approved user with a session; `version` is the accepted policy version (None = never accepted).
async fn user(pool: &PgPool, version: Option<&str>) -> (Uuid, String, String) {
    let id = Uuid::new_v4();
    let token = Uuid::new_v4().to_string();
    let email = format!("{id}@Example.test");
    let now = db::created_at_now();
    sqlx::query("INSERT INTO users(id,google_subject,email,created_at,updated_at,status,privacy_version) VALUES($1,$1,$2,$3,$3,'Approved',$4)")
        .bind(id.to_string())
        .bind(&email)
        .bind(&now)
        .bind(version)
        .execute(pool)
        .await
        .unwrap();
    sign_in(pool, id, &token).await;
    (id, token, email)
}

async fn sign_in(pool: &PgPool, id: Uuid, token: &str) {
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(token))
        .bind(id.to_string())
        .bind(db::created_at_now())
        .execute(pool)
        .await
        .unwrap();
}

async fn send(
    app: &axum::Router,
    method: &str,
    path: &str,
    token: &str,
    body: Option<Value>,
) -> (StatusCode, axum::http::HeaderMap, Value) {
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::COOKIE, format!("garmin_fit_session={token}"));
    let body = match body {
        Some(value) => {
            request = request.header(header::CONTENT_TYPE, "application/json");
            Body::from(value.to_string())
        }
        None => Body::empty(),
    };
    let response = app
        .clone()
        .oneshot(request.body(body).unwrap())
        .await
        .unwrap();
    let (status, headers) = (response.status(), response.headers().clone());
    let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    (
        status,
        headers,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn login_needs_the_current_policy_version_before_any_google_redirect() {
    let (app, _) = app().await;
    for path in [
        "/api/v1/auth/login",
        "/api/v1/auth/login?consent=2000-01-01",
        "/api/v1/auth/login?consent=",
    ] {
        let (status, headers, body) = send(&app, "GET", path, "", None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{path}");
        assert_eq!(body["error"]["code"], "PRIVACY_CONSENT_REQUIRED", "{path}");
        assert!(headers.get(header::LOCATION).is_none(), "{path}");
    }
    // With consent the request moves on to Google, which this app does not configure.
    let (status, _, body) = send(
        &app,
        "GET",
        &format!("/api/v1/auth/login?consent={VERSION}"),
        "",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["code"], "AUTH_NOT_CONFIGURED");
}

#[tokio::test]
async fn login_refuses_consent_carried_by_a_cross_site_link() {
    let (app, _) = app().await;
    let path = format!("/api/v1/auth/login?consent={VERSION}");
    for site in ["cross-site", "same-site"] {
        let response = app
            .clone()
            .oneshot(
                Request::get(&path)
                    .header("sec-fetch-site", site)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{site}");
        assert!(response.headers().get(header::LOCATION).is_none(), "{site}");
        let body = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
        let body: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(body["error"]["code"], "PRIVACY_CONSENT_REQUIRED", "{site}");
    }
    for site in ["same-origin", "none"] {
        let response = app
            .clone()
            .oneshot(
                Request::get(&path)
                    .header("sec-fetch-site", site)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE, "{site}");
    }
}

#[tokio::test]
async fn user_without_consent_is_blocked_until_they_accept_the_current_version() {
    let (app, pool) = app().await;
    for stale in [None, Some("2000-01-01"), Some("2026-12-30")] {
        let (id, token, _) = user(&pool, stale).await;

        let (status, _, me) = send(&app, "GET", "/api/v1/auth/me", &token, None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(me["user"]["privacyConsentRequired"], true);
        assert_eq!(me["user"]["privacyVersion"], json!(stale));

        for path in ["/api/v2/runs", "/api/v2/garmin/connection"] {
            let (status, _, body) = send(&app, "GET", path, &token, None).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{path}");
            assert_eq!(body["error"]["code"], "PRIVACY_CONSENT_REQUIRED", "{path}");
        }

        let (status, _, body) = send(
            &app,
            "POST",
            "/api/v1/auth/privacy/accept",
            &token,
            Some(json!({"version": "2000-01-01"})),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"]["code"], "PRIVACY_CONSENT_REQUIRED");
        assert_eq!(
            send(&app, "GET", "/api/v2/runs", &token, None).await.0,
            StatusCode::FORBIDDEN
        );

        let (status, _, me) = send(
            &app,
            "POST",
            "/api/v1/auth/privacy/accept",
            &token,
            Some(json!({"version": VERSION})),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(me["user"]["privacyConsentRequired"], false);
        assert_eq!(
            send(&app, "GET", "/api/v2/runs", &token, None).await.0,
            StatusCode::OK
        );
        let (version, accepted_at): (String, Option<String>) =
            sqlx::query_as("SELECT privacy_version, privacy_accepted_at FROM users WHERE id = $1")
                .bind(id.to_string())
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(version, VERSION);
        assert!(accepted_at.is_some());
    }
}

#[tokio::test]
async fn consent_required_user_can_still_log_out() {
    let (app, pool) = app().await;
    let (_, token, _) = user(&pool, None).await;
    let (status, _, _) = send(&app, "POST", "/api/v1/auth/logout", &token, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(
        send(&app, "GET", "/api/v1/auth/me", &token, None).await.2["user"],
        Value::Null
    );
}

#[tokio::test]
async fn self_delete_needs_the_email_and_removes_everything_but_the_audit_row() {
    let (app, pool) = app().await;
    // Required users may delete too: withdrawing consent is deleting the account.
    for version in [Some(VERSION), None] {
        let (id, token, email) = user(&pool, version).await;
        let (status, _, body) = send(
            &app,
            "DELETE",
            "/api/v1/auth/account",
            &token,
            Some(json!({"confirmEmail": "someone@else.test"})),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"]["code"], "CONFIRM_EMAIL_MISMATCH");
        let still: i64 = sqlx::query_scalar("SELECT count(*) FROM users WHERE id = $1")
            .bind(id.to_string())
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(still, 1);

        // Case-insensitive: the stored email has an upper-case E.
        let (status, headers, _) = send(
            &app,
            "DELETE",
            "/api/v1/auth/account",
            &token,
            Some(json!({"confirmEmail": email.to_lowercase()})),
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        let cookie = headers[header::SET_COOKIE].to_str().unwrap();
        assert!(
            cookie.starts_with("garmin_fit_session=;") && cookie.contains("Max-Age=0"),
            "{cookie}"
        );

        for table in ["users", "sessions"] {
            let column = if table == "users" { "id" } else { "user_id" };
            let left: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
                "SELECT count(*) FROM {table} WHERE {column} = $1"
            )))
            .bind(id.to_string())
            .fetch_one(&pool)
            .await
            .unwrap();
            assert_eq!(left, 0, "{table}");
        }
        let (actor, audit_email, to): (String, String, String) = sqlx::query_as(
            "SELECT admin_username, user_email, to_status FROM admin_audit_log WHERE user_id = $1",
        )
        .bind(id.to_string())
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(
            (actor.as_str(), audit_email, to.as_str()),
            ("self", email, "Deleted")
        );
        assert_eq!(
            send(&app, "GET", "/api/v1/auth/me", &token, None).await.2["user"],
            Value::Null
        );
    }
}

#[tokio::test]
async fn a_user_created_without_a_policy_version_has_access() {
    let (app, pool) = app().await;
    let (id, token) = (Uuid::new_v4(), Uuid::new_v4().to_string());
    sqlx::query("INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,$1,$2,$3,$3,'Approved')")
        .bind(id.to_string())
        .bind(format!("{id}@example.test"))
        .bind(db::created_at_now())
        .execute(&pool)
        .await
        .unwrap();
    sign_in(&pool, id, &token).await;
    let (_, _, me) = send(&app, "GET", "/api/v1/auth/me", &token, None).await;
    assert_eq!(me["user"]["privacyConsentRequired"], false, "{me}");
    assert_eq!(me["user"]["privacyVersion"], VERSION);
    assert_eq!(
        send(&app, "GET", "/api/v2/runs", &token, None).await.0,
        StatusCode::OK
    );
}
