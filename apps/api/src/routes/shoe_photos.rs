use crate::{app::AppState, auth::AuthenticatedUser, error::ApiError};
use axum::{
    Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use uuid::Uuid;

const MAX_PHOTO_BYTES: usize = 300 * 1024;

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/api/v2/shoes/{id}/photo",
            get(fetch).put(store).delete(remove),
        )
        .layer(DefaultBodyLimit::max(MAX_PHOTO_BYTES))
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            header::CACHE_CONTROL,
            HeaderValue::from_static("private, no-store"),
        ))
}

fn not_found() -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "NOT_FOUND",
        "Shoe photo was not found.",
    )
}
fn invalid(message: &'static str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, "INVALID_SHOE_PHOTO", message)
}
fn database(_: sqlx::Error) -> ApiError {
    ApiError::database_error()
}
fn shoe_id(text: &str) -> Result<String, ApiError> {
    Uuid::parse_str(text)
        .map(|u| u.to_string())
        .map_err(|_| not_found())
}

/// The content type the bytes really are, or None when they are neither JPEG nor WebP.
fn sniff(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

async fn store(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(id): Path<String>,
    headers: HeaderMap,
    bytes: Bytes,
) -> Result<StatusCode, ApiError> {
    let id = shoe_id(&id)?;
    let declared = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|v| {
            v.split(';')
                .next()
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase()
        });
    let actual = sniff(&bytes);
    match (declared.as_deref(), actual) {
        (Some(d), Some(a)) if d == a => {}
        _ => return Err(invalid("Photo must be a JPEG or WebP image.")),
    }
    let changed = sqlx::query(
        "UPDATE shoes SET photo=$3, photo_content_type=$4, updated_at=now() WHERE id=$1 AND owner_id=$2",
    )
    .bind(&id)
    .bind(user_id.to_string())
    .bind(bytes.as_ref())
    .bind(actual)
    .execute(&state.db)
    .await
    .map_err(database)?
    .rows_affected();
    if changed == 0 {
        return Err(not_found());
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn remove(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let changed = sqlx::query(
        "UPDATE shoes SET photo=NULL, photo_content_type=NULL, updated_at=now() WHERE id=$1 AND owner_id=$2",
    )
    .bind(shoe_id(&id)?)
    .bind(user_id.to_string())
    .execute(&state.db)
    .await
    .map_err(database)?
    .rows_affected();
    if changed == 0 {
        return Err(not_found());
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn fetch(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let row: Option<(Vec<u8>, String)> = sqlx::query_as(
        "SELECT photo, photo_content_type FROM shoes WHERE id=$1 AND owner_id=$2 AND photo IS NOT NULL",
    )
    .bind(shoe_id(&id)?)
    .bind(user_id.to_string())
    .fetch_optional(&state.db)
    .await
    .map_err(database)?;
    let (photo, content_type) = row.ok_or_else(not_found)?;
    Ok(([(header::CONTENT_TYPE, content_type)], photo).into_response())
}
