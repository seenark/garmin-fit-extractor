use crate::{
    app::AppState,
    auth::AuthenticatedUser,
    error::ApiError,
    races::{
        cabinets::{self, CabinetBody},
        database,
        files::RaceFiles,
    },
};
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State, rejection::JsonRejection},
    routing::get,
};
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/race-cabinet", get(mine).patch(update))
        .route("/api/v2/race-cabinets", get(list))
        .route("/api/v2/race-cabinets/{id}", get(view))
        .route("/api/v2/race-cabinets/{id}/entries/{entry}", get(entry))
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

async fn mine(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    let mut conn = state.db.acquire().await.map_err(database)?;
    Ok(Json(cabinets::mine(&mut conn, &user_id.to_string()).await?))
}

async fn update(
    State(state): State<AppState>,
    Extension(files): Extension<RaceFiles>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    payload: Result<Json<CabinetBody>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let Json(body) =
        payload.map_err(|_| cabinets::invalid("Request body is not valid for a race cabinet."))?;
    let mut tx = state.db.begin().await.map_err(database)?;
    let cabinet = cabinets::update(&mut tx, &user_id.to_string(), body).await?;
    tx.commit().await.map_err(database)?;
    // A replaced picture leaves bytes to delete.
    files.kick();
    Ok(Json(cabinet))
}

#[derive(Deserialize)]
struct Search {
    q: Option<String>,
    cursor: Option<String>,
}

async fn list(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Query(Search { q, cursor }): Query<Search>,
) -> Result<Json<Value>, ApiError> {
    let mut conn = state.db.acquire().await.map_err(database)?;
    Ok(Json(
        cabinets::list(
            &mut conn,
            &user_id.to_string(),
            q.as_deref(),
            cursor.as_deref(),
        )
        .await?,
    ))
}

async fn view(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(cabinet): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let cabinet = Uuid::parse_str(&cabinet)
        .map_err(|_| cabinets::not_found())?
        .to_string();
    let mut conn = state.db.acquire().await.map_err(database)?;
    Ok(Json(
        cabinets::view(&mut conn, &user_id.to_string(), &cabinet).await?,
    ))
}

async fn entry(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path((cabinet, entry)): Path<(String, String)>,
) -> Result<Json<Value>, ApiError> {
    let id = |text: &str| {
        Uuid::parse_str(text)
            .map(|u| u.to_string())
            .map_err(|_| cabinets::entry_not_found())
    };
    let mut conn = state.db.acquire().await.map_err(database)?;
    Ok(Json(
        cabinets::entry_view(
            &mut conn,
            &user_id.to_string(),
            &id(&cabinet)?,
            &id(&entry)?,
        )
        .await?,
    ))
}
