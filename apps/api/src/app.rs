use crate::{auth::AuthState, error::ApiError, routes};
use axum::{
    Router,
    extract::State,
    http::{HeaderValue, header},
    response::Json,
    routing::get,
};
use serde::Serialize;
use sqlx::PgPool;
use std::path::PathBuf;
use std::sync::Arc;
use tower_http::{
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

pub fn router(state: AppState, static_dir: PathBuf) -> Router {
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
        .nest_service("/admin", admin_files)
        .route("/healthz", get(health))
        .fallback_service(static_files)
        .layer(TraceLayer::new_for_http())
        .with_state(state)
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
