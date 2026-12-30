use crate::{auth::AuthState, error::ApiError, races::files::RaceFiles, routes};
use axum::{
    Router,
    extract::State,
    http::{HeaderValue, header},
    middleware::map_response,
    response::{Json, Response},
    routing::get,
};
use serde::Serialize;
use sqlx::PgPool;
use std::path::PathBuf;
use std::sync::Arc;
use tower_http::{
    compression::CompressionLayer,
    services::{ServeDir, ServeFile},
    set_header::SetResponseHeader,
    trace::TraceLayer,
};
#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub auth: Arc<AuthState>,
    pub app_origin: Option<String>,
}

/// Path of the Protomaps `.pmtiles` file (`GARMIN_FIT_MAP_TILES`). `None` or a missing file turns
/// Map Context off; it never stops the API from starting.
#[derive(Clone)]
pub struct MapTiles(pub Option<PathBuf>);

/// What a server may have besides its database. Each part is off by default.
#[derive(Clone, Default)]
pub struct Services {
    pub map_tiles: Option<PathBuf>,
    pub race_files: RaceFiles,
}

pub fn router(state: AppState, static_dir: PathBuf) -> Router {
    router_with(state, static_dir, Services::default())
}

pub fn router_with(state: AppState, static_dir: PathBuf, services: Services) -> Router {
    let Services {
        map_tiles,
        race_files,
    } = services;
    // ServeFile answers Range requests, which PMTiles needs; a missing file is a plain 404.
    let tiles = SetResponseHeader::overriding(
        ServeFile::new(map_tiles.clone().unwrap_or_default()),
        header::CACHE_CONTROL,
        HeaderValue::from_static("public, max-age=86400"),
    );
    let static_files = SetResponseHeader::overriding(
        ServeDir::new(static_dir.clone()).fallback(ServeFile::new(static_dir.join("index.html"))),
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-cache"),
    );
    // The admin PWA is its own build, copied to <static_dir>/admin; its SPA fallback stays inside /admin.
    let admin_dir = static_dir.join("admin");
    let admin_files = SetResponseHeader::overriding(
        ServeDir::new(admin_dir.clone()).fallback(ServeFile::new(admin_dir.join("index.html"))),
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-cache"),
    );
    Router::new()
        .merge(routes::router(state.clone()))
        .nest_service("/admin/assets", hashed_assets(admin_dir.join("assets")))
        .nest_service("/admin", admin_files)
        .nest_service("/assets", hashed_assets(static_dir.join("assets")))
        .route("/healthz", get(health))
        .fallback_service(static_files)
        .layer(axum::Extension(MapTiles(map_tiles)))
        .layer(axum::Extension(race_files))
        .layer(CompressionLayer::new().gzip(true).br(true))
        // Added after the compression layer on purpose: the archive is ~850 MB and read by byte range,
        // so it must be served raw instead of being compressed per request.
        .route_service("/map/tiles.pmtiles", tiles)
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

// Vite content-hashes these files, so they never change under one URL. No SPA fallback: a missing asset is a 404.
fn hashed_assets(dir: PathBuf) -> Router {
    Router::new()
        .fallback_service(ServeDir::new(dir))
        .layer(map_response(|mut response: Response| async move {
            if response.status().is_success() {
                response.headers_mut().insert(
                    header::CACHE_CONTROL,
                    HeaderValue::from_static("public, max-age=31536000, immutable"),
                );
            }
            response
        }))
}

#[derive(Serialize)]
struct Health {
    status: &'static str,
}

async fn health(State(state): State<AppState>) -> Result<Json<Health>, ApiError> {
    sqlx::query("SELECT 1")
        .execute(&state.db)
        .await
        .map_err(|error| {
            tracing::error!(%error, "health database check failed");
            ApiError::service_unavailable()
        })?;
    Ok(Json(Health { status: "ok" }))
}
