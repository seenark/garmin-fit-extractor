//! `/api/v2/runs/{id}/race`: the Race Event of one of the runner's runs, which they may confirm or turn down.
use crate::{
    app::AppState,
    auth::AuthenticatedUser,
    error::ApiError,
    races::{database, matching},
    routes::activity_run_type::Source,
};
use axum::{
    Json, Router,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    routing::get,
};
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/api/v2/runs/{id}/race",
            get(show).put(confirm).delete(reject),
        )
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

fn invalid() -> ApiError {
    ApiError::new(
        StatusCode::BAD_REQUEST,
        "INVALID_RACE_MATCH",
        "Request body must be {\"eventId\": string, \"distanceId\"?: string | null, \"replace\"?: boolean}.",
    )
}
fn uuid(text: &str) -> Result<String, ApiError> {
    Uuid::parse_str(text)
        .map(|u| u.to_string())
        .map_err(|_| ApiError::not_found())
}

async fn answer(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    activity: String,
) -> Result<Json<Value>, ApiError> {
    matching::race(conn, owner, std::slice::from_ref(&activity))
        .await?
        .remove(&activity)
        .map(Json)
        .ok_or_else(ApiError::not_found)
}

async fn show(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(activity): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let activity = uuid(&activity)?;
    let mut conn = state.db.acquire().await.map_err(database)?;
    answer(&mut conn, &user_id.to_string(), activity).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Body {
    event_id: String,
    distance_id: Option<String>,
    #[serde(default)]
    replace: bool,
}

async fn confirm(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(activity): Path<String>,
    payload: Result<Json<Body>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let activity = uuid(&activity)?;
    let Json(body) = payload.map_err(|_| invalid())?;
    let event = uuid(&body.event_id)?;
    let distance = body.distance_id.as_deref().map(uuid).transpose()?;
    let owner = user_id.to_string();
    let mut tx = state.db.begin().await.map_err(database)?;
    matching::confirm(
        &mut tx,
        &owner,
        &activity,
        &event,
        distance.as_deref(),
        body.replace,
        Source::User,
    )
    .await?;
    let answer = answer(&mut tx, &owner, activity).await?;
    tx.commit().await.map_err(database)?;
    Ok(answer)
}

async fn reject(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(activity): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let activity = uuid(&activity)?;
    let owner = user_id.to_string();
    let mut tx = state.db.begin().await.map_err(database)?;
    matching::reject(&mut tx, &owner, &activity).await?;
    let answer = answer(&mut tx, &owner, activity).await?;
    tx.commit().await.map_err(database)?;
    Ok(answer)
}
