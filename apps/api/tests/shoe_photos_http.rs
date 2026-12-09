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

struct Runner {
    token: String,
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
    assert_eq!(
        directory, expected,
        "verify disposable database before migrations"
    );
    verification.close().await;
    let pool = db::connect(&url).await.unwrap();
    let app = router(
        AppState {
            db: pool.clone(),
            auth: Arc::new(AuthState::new(None)),
            app_origin: None,
        },
        PathBuf::from("nonexistent-test-static"),
    );
    (app, pool)
}

async fn runner(pool: &PgPool) -> Runner {
    let id = Uuid::new_v4();
    let token = Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO users(id,google_subject,email,created_at,updated_at,status) VALUES($1,$2,$3,$4,$4,'Approved')",
    )
    .bind(id.to_string())
    .bind(format!("shoe-photos-http:{id}"))
    .bind(format!("{id}@example.test"))
    .bind(db::created_at_now())
    .execute(pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,$3,'2099-01-01T00:00:00.000Z')")
        .bind(hash_token(&token)).bind(id.to_string()).bind(db::created_at_now()).execute(pool).await.unwrap();
    Runner { token }
}

async fn send(
    app: &axum::Router,
    method: &str,
    path: &str,
    who: &Runner,
    payload: Option<Value>,
) -> (StatusCode, Value) {
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::COOKIE, format!("garmin_fit_session={}", who.token));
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
    let bytes = to_bytes(response.into_body(), 10 * 1024 * 1024)
        .await
        .unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn raw(
    app: &axum::Router,
    method: &str,
    path: &str,
    who: &Runner,
    content_type: Option<&str>,
    payload: Vec<u8>,
) -> (StatusCode, Option<String>, Vec<u8>) {
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::COOKIE, format!("garmin_fit_session={}", who.token));
    if let Some(c) = content_type {
        request = request.header(header::CONTENT_TYPE, c);
    }
    let response = app
        .clone()
        .oneshot(request.body(Body::from(payload)).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let ct = response
        .headers()
        .get(header::CONTENT_TYPE)
        .map(|v| v.to_str().unwrap().to_owned());
    let bytes = to_bytes(response.into_body(), 10 * 1024 * 1024)
        .await
        .unwrap();
    (status, ct, bytes.to_vec())
}

async fn new_shoe(app: &axum::Router, who: &Runner) -> String {
    let (status, shoe) = send(
        app,
        "POST",
        "/api/v2/shoes",
        who,
        Some(json!({"brand":"Nike","model":"Pegasus"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{shoe}");
    shoe["id"].as_str().unwrap().to_owned()
}

fn jpeg() -> Vec<u8> {
    let mut b = vec![0xFF, 0xD8, 0xFF, 0xE0];
    b.extend_from_slice(&[0; 32]);
    b
}
fn webp() -> Vec<u8> {
    let mut b = b"RIFF\x20\0\0\0WEBP".to_vec();
    b.extend_from_slice(&[0; 32]);
    b
}

#[tokio::test]
async fn photo_type_is_checked_by_header_and_magic_bytes() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let id = new_shoe(&app, &me).await;
    let path = format!("/api/v2/shoes/{id}/photo");
    for (ct, bytes) in [
        (Some("image/png"), jpeg()),
        (Some("image/jpeg"), webp()),
        (Some("image/jpeg"), b"<svg/>".to_vec()),
        (None, jpeg()),
    ] {
        let (status, _, _) = raw(&app, "PUT", &path, &me, ct, bytes).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
    let (status, ..) = raw(&app, "GET", &path, &me, None, vec![]).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (_, shoes) = send(&app, "GET", "/api/v2/shoes", &me, None).await;
    assert!(shoes["shoes"][0]["photoUrl"].is_null());
}

#[tokio::test]
async fn photo_roundtrip_with_cap_and_list_url() {
    let (app, pool) = app().await;
    let me = runner(&pool).await;
    let id = new_shoe(&app, &me).await;
    let path = format!("/api/v2/shoes/{id}/photo");

    let mut big = jpeg();
    big.resize(300 * 1024 + 1, 0);
    let (status, ..) = raw(&app, "PUT", &path, &me, Some("image/jpeg"), big).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    let mut max = jpeg();
    max.resize(300 * 1024, 1);
    let (status, ..) = raw(&app, "PUT", &path, &me, Some("image/jpeg"), max).await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, _, _) = raw(&app, "PUT", &path, &me, Some("image/webp"), webp()).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, ct, bytes) = raw(&app, "GET", &path, &me, None, vec![]).await;
    assert_eq!(
        (status, ct.as_deref(), bytes),
        (StatusCode::OK, Some("image/webp"), webp())
    );

    let (_, shoes) = send(&app, "GET", "/api/v2/shoes", &me, None).await;
    let url = shoes["shoes"][0]["photoUrl"].as_str().unwrap();
    assert!(url.starts_with(&format!("{path}?v=")), "{url}");

    let (status, ..) = raw(&app, "DELETE", &path, &me, None, vec![]).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, ..) = raw(&app, "GET", &path, &me, None, vec![]).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (_, shoes) = send(&app, "GET", "/api/v2/shoes", &me, None).await;
    assert!(shoes["shoes"][0]["photoUrl"].is_null());
}

#[tokio::test]
async fn photo_is_owner_only() {
    let (app, pool) = app().await;
    let (owner, other) = (runner(&pool).await, runner(&pool).await);
    let id = new_shoe(&app, &owner).await;
    let path = format!("/api/v2/shoes/{id}/photo");
    let (status, ..) = raw(&app, "PUT", &path, &owner, Some("image/jpeg"), jpeg()).await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    for (method, ct, payload) in [
        ("GET", None, vec![]),
        ("PUT", Some("image/jpeg"), jpeg()),
        ("DELETE", None, vec![]),
    ] {
        let (status, ..) = raw(&app, method, &path, &other, ct, payload).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{method}");
    }
    let (status, _, bytes) = raw(&app, "GET", &path, &owner, None, vec![]).await;
    assert_eq!((status, bytes), (StatusCode::OK, jpeg()));
}
