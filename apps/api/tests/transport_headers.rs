use std::{io::Read, path::PathBuf, str::FromStr, sync::Arc};

use axum::{
    body::{Body, to_bytes},
    http::{Request, header},
};
use garmin_fit_extractor_api::{
    app::{AppState, router},
    auth::AuthState,
};
use sqlx::postgres::PgPoolOptions;
use tower::ServiceExt;
use uuid::Uuid;

const ASSET: &str = "export const answer = 42;\n";

fn static_dir() -> PathBuf {
    let dir =
        std::env::temp_dir().join(format!("garmin-fit-extractor-transport-{}", Uuid::now_v7()));
    std::fs::create_dir_all(dir.join("assets")).unwrap();
    std::fs::write(dir.join("index.html"), "<main>FIT app</main>").unwrap();
    std::fs::write(dir.join("sw.js"), "self.skipWaiting();").unwrap();
    std::fs::write(dir.join("assets/x.js"), ASSET.repeat(200)).unwrap();
    dir
}

// Static and /healthz routes never touch the pool, so a lazy one needs no database.
fn app() -> axum::Router {
    let db = PgPoolOptions::new().connect_lazy_with(
        sqlx::postgres::PgConnectOptions::from_str("postgres://localhost/unused").unwrap(),
    );
    router(
        AppState {
            db,
            auth: Arc::new(AuthState::new(None)),
            app_origin: None,
        },
        static_dir(),
    )
}

async fn get(uri: &str, encoding: Option<&str>) -> axum::response::Response {
    let mut request = Request::get(uri);
    if let Some(encoding) = encoding {
        request = request.header(header::ACCEPT_ENCODING, encoding);
    }
    app()
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap()
}

fn header_of(response: &axum::response::Response, name: header::HeaderName) -> &str {
    response.headers().get(name).unwrap().to_str().unwrap()
}

#[tokio::test]
async fn compresses_static_assets_with_br_and_gzip() {
    let expected = ASSET.repeat(200).into_bytes();
    for encoding in ["br", "gzip"] {
        let response = get("/assets/x.js", Some(encoding)).await;
        assert_eq!(header_of(&response, header::CONTENT_ENCODING), encoding);
        let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        assert!(body.len() < expected.len());
        let mut decoded = Vec::new();
        if encoding == "br" {
            brotli::Decompressor::new(&body[..], 4096)
                .read_to_end(&mut decoded)
                .unwrap();
        } else {
            flate2::read::GzDecoder::new(&body[..])
                .read_to_end(&mut decoded)
                .unwrap();
        }
        assert_eq!(decoded, expected);
    }
}

#[tokio::test]
async fn caches_hashed_assets_forever_and_everything_else_revalidates() {
    let asset = get("/assets/x.js", None).await;
    assert_eq!(
        header_of(&asset, header::CACHE_CONTROL),
        "public, max-age=31536000, immutable"
    );
    assert_eq!(
        header_of(&get("/", None).await, header::CACHE_CONTROL),
        "no-cache"
    );
    assert_eq!(
        header_of(&get("/sw.js", None).await, header::CACHE_CONTROL),
        "no-cache"
    );
    let missing = get("/assets/missing.js", None).await;
    assert_eq!(missing.status(), 404);
    assert!(missing.headers().get(header::CACHE_CONTROL).is_none());
}

#[tokio::test]
async fn compressed_api_json_decodes_to_the_same_body_and_keeps_cache_control() {
    // Unknown API routes return the JSON error envelope without touching the database.
    let plain = get("/api/v1/nope", None).await;
    let plain_cache = plain.headers().get(header::CACHE_CONTROL).cloned();
    let plain_body = to_bytes(plain.into_body(), usize::MAX).await.unwrap();

    let gz = get("/api/v1/nope", Some("gzip")).await;
    assert_eq!(
        gz.headers().get(header::CACHE_CONTROL).cloned(),
        plain_cache
    );
    assert_eq!(header_of(&gz, header::CONTENT_ENCODING), "gzip");
    let body = to_bytes(gz.into_body(), usize::MAX).await.unwrap();
    let mut decoded = Vec::new();
    flate2::read::GzDecoder::new(&body[..])
        .read_to_end(&mut decoded)
        .unwrap();
    assert_eq!(decoded, plain_body.to_vec());
}
