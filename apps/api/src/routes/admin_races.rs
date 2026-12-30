//! The Admin's race tools: the moderation routes plus adding and changing events and their covers.
//! Merged inside `admin::router`, behind its same-origin guard. Nothing here reads entries or files.

use axum::{
    Extension, Json, Router,
    extract::{
        DefaultBodyLimit, Multipart, Path, State, multipart::MultipartRejection,
        rejection::JsonRejection,
    },
    http::StatusCode,
    response::Response,
    routing::{get, post},
};
use serde_json::{Map, Value};

use crate::{
    admin::AdminSession,
    app::AppState,
    error::ApiError,
    races::{
        database,
        events::{self, Actor, Edit, EventBody},
        files::{self, RaceFiles},
        moderation,
    },
    routes::{
        race_events::change_json,
        race_moderation::{self, answer, body},
    },
};

pub fn router() -> Router<AppState> {
    race_moderation::routes::<AdminSession>("/api/admin/races")
        .route(
            "/api/admin/races/events",
            get(race_moderation::list::<AdminSession>).post(add),
        )
        .route(
            "/api/admin/races/events/{id}",
            get(race_moderation::review::<AdminSession>)
                .patch(update)
                .delete(remove),
        )
        .route(
            "/api/admin/races/images",
            post(upload).layer(DefaultBodyLimit::max(files::IMAGE_BODY_LIMIT)),
        )
        .route("/api/admin/races/images/{id}", get(image))
        .layer(
            tower_http::set_header::SetResponseHeaderLayer::if_not_present(
                axum::http::header::CACHE_CONTROL,
                axum::http::HeaderValue::from_static("private, no-store"),
            ),
        )
}

async fn add(
    _session: AdminSession,
    State(state): State<AppState>,
    payload: Result<Json<EventBody>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let event = body(payload)?;
    let mut tx = state.db.begin().await.map_err(database)?;
    let event = events::add(&mut tx, &Actor::Admin, event).await?;
    tx.commit().await.map_err(database)?;
    Ok((
        StatusCode::CREATED,
        answer(&Actor::Admin, events::event_json(&event)),
    ))
}

async fn change(
    state: &AppState,
    id: &str,
    version: Option<i32>,
    edit: Edit,
) -> Result<Json<Value>, ApiError> {
    let mut tx = state.db.begin().await.map_err(database)?;
    // Test Account events do not exist for the Admin.
    moderation::moderated(&mut tx, id).await?;
    let change = events::change(&mut tx, &Actor::Admin, id, version, edit).await?;
    tx.commit().await.map_err(database)?;
    Ok(answer(&Actor::Admin, change_json(change).0))
}

async fn update(
    _session: AdminSession,
    State(state): State<AppState>,
    Path(id): Path<String>,
    payload: Result<Json<Map<String, Value>>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let mut fields = body(payload)?;
    let version = fields
        .remove("version")
        .and_then(|v| v.as_i64())
        .and_then(|v| i32::try_from(v).ok())
        .ok_or_else(events::invalid_request)?;
    change(&state, &id, Some(version), Edit::Fields(fields)).await
}

async fn remove(
    _session: AdminSession,
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    change(&state, &id, None, Edit::Delete).await
}

async fn upload(
    _session: AdminSession,
    State(state): State<AppState>,
    Extension(store): Extension<RaceFiles>,
    multipart: Result<Multipart, MultipartRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let multipart = multipart.map_err(|_| ApiError::invalid_multipart())?;
    let image = files::upload_image(&state.db, &store, None, multipart).await?;
    Ok((
        StatusCode::CREATED,
        Json(serde_json::json!({
            "id": image.id,
            "url": format!("/api/admin/races/images/{}", image.id),
            "width": image.width,
            "height": image.height,
        })),
    ))
}

async fn image(
    _session: AdminSession,
    State(state): State<AppState>,
    Extension(store): Extension<RaceFiles>,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    files::image_response(&state.db, &store, &id).await
}
