use crate::{
    app::AppState,
    auth::AuthenticatedUser,
    error::ApiError,
    races::{
        database,
        files::{self, FileChange, IMAGE_BODY_LIMIT, RaceFiles, UPLOAD_BODY_LIMIT},
    },
};
use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, Multipart, Path, Query, Request, State, rejection::JsonRejection},
    http::StatusCode,
    response::Response,
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/api/v2/race-entries/{id}/files",
            post(add).layer(DefaultBodyLimit::max(UPLOAD_BODY_LIMIT)),
        )
        .route(
            "/api/v2/race-files/{id}",
            get(fetch).patch(change).delete(remove),
        )
        .route(
            "/api/v2/race-images",
            post(add_image).layer(DefaultBodyLimit::max(IMAGE_BODY_LIMIT)),
        )
        .route("/api/v2/race-images/{id}", get(image))
        // No session: the token is the permission.
        .route(
            "/api/v2/race-uploads/{token}",
            post(upload_by_link).layer(DefaultBodyLimit::max(UPLOAD_BODY_LIMIT)),
        )
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

async fn add(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Extension(store): Extension<RaceFiles>,
    Path(entry_id): Path<String>,
    multipart: Multipart,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let file = files::add_entry_file(
        &state.db,
        &store,
        &user_id.to_string(),
        &entry_id,
        multipart,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(file)))
}

#[derive(Deserialize)]
struct Fetch {
    original: Option<u8>,
    download: Option<u8>,
}

async fn fetch(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Extension(store): Extension<RaceFiles>,
    Path(id): Path<String>,
    Query(query): Query<Fetch>,
) -> Result<Response, ApiError> {
    files::file_response(
        &state.db,
        &store,
        &user_id.to_string(),
        &id,
        query.original == Some(1),
        query.download == Some(1),
    )
    .await
}

async fn change(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(id): Path<String>,
    body: Result<Json<FileChange>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let Json(body) = body.map_err(|_| {
        ApiError::new(
            StatusCode::BAD_REQUEST,
            "INVALID_RACE_FILE",
            "Request body is not valid for a file.",
        )
    })?;
    let mut tx = state.db.begin().await.map_err(database)?;
    let file = files::change_file(&mut tx, &user_id.to_string(), &id, body).await?;
    tx.commit().await.map_err(database)?;
    Ok(Json(file))
}

async fn remove(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Extension(store): Extension<RaceFiles>,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let mut tx = state.db.begin().await.map_err(database)?;
    files::delete_file(&mut tx, &user_id.to_string(), &id).await?;
    tx.commit().await.map_err(database)?;
    store.kick();
    Ok(StatusCode::NO_CONTENT)
}

async fn add_image(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Extension(store): Extension<RaceFiles>,
    multipart: Multipart,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let image =
        files::upload_image(&state.db, &store, Some(&user_id.to_string()), multipart).await?;
    Ok((
        StatusCode::CREATED,
        Json(json!({
            "id": image.id,
            "url": format!("/api/v2/race-images/{}", image.id),
            "width": image.width,
            "height": image.height,
        })),
    ))
}

async fn image(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Extension(store): Extension<RaceFiles>,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    files::viewer_image_response(&state.db, &store, &user_id.to_string(), &id).await
}

async fn upload_by_link(
    State(state): State<AppState>,
    Extension(store): Extension<RaceFiles>,
    Path(token): Path<String>,
    request: Request,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let stored = files::use_link(&state.db, &store, &token, request).await?;
    Ok((StatusCode::CREATED, Json(stored)))
}
