use crate::{
    app::AppState,
    auth::AuthenticatedUser,
    error::ApiError,
    races::{
        cabinets, database,
        entries::{self, EntryBody, Target, invalid},
        files::RaceFiles,
        stored_id,
    },
};
use axum::{
    Extension, Json, Router,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    routing::get,
};
use serde_json::{Map, Value, json};
use sqlx::PgConnection;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/race-entries", get(list).post(create))
        .route(
            "/api/v2/race-entries/{id}",
            get(detail).patch(update).delete(remove),
        )
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

const BAD_BODY: &str = "Request body is not valid for a race entry.";

fn entry_body(fields: Map<String, Value>) -> Result<EntryBody, ApiError> {
    serde_json::from_value(Value::Object(fields)).map_err(|_| invalid(BAD_BODY))
}

async fn list(
    State(state): State<AppState>,
    Extension(files): Extension<RaceFiles>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    let mut conn = state.db.acquire().await.map_err(database)?;
    Ok(Json(
        my_races(&mut conn, &files, &user_id.to_string()).await?,
    ))
}

/// The runner's own races page, here and over MCP.
pub async fn my_races(
    conn: &mut PgConnection,
    files: &RaceFiles,
    owner: &str,
) -> Result<Value, ApiError> {
    let (mine, bests) = entries::owned(conn, owner).await?;
    Ok(json!({
        "entries": mine,
        "unlinkedRaces": entries::unlinked_races(conn, owner).await?,
        "pbs": bests.iter().map(|b| b.json()).collect::<Vec<_>>(),
        "usage": files.usage(conn, owner).await?,
        "cabinet": cabinets::mine(conn, owner).await?,
    }))
}

async fn save(
    state: &AppState,
    owner: &str,
    target: Target,
    body: EntryBody,
) -> Result<Value, ApiError> {
    let mut tx = state.db.begin().await.map_err(database)?;
    let id = entries::save(&mut tx, owner, target, body).await?;
    let view = entries::owner_view(&mut tx, owner, &id).await?;
    tx.commit().await.map_err(database)?;
    Ok(view)
}

async fn create(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    payload: Result<Json<Map<String, Value>>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let Json(mut fields) = payload.map_err(|_| invalid(BAD_BODY))?;
    let Some(Value::String(event_id)) = fields.remove("eventId") else {
        return Err(invalid("eventId is required."));
    };
    let body = entry_body(fields)?;
    let view = save(&state, &user_id.to_string(), Target::New { event_id }, body).await?;
    Ok((StatusCode::CREATED, Json(view)))
}

async fn detail(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(entry): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let mut conn = state.db.acquire().await.map_err(database)?;
    Ok(Json(
        entries::owner_view(
            &mut conn,
            &user_id.to_string(),
            &stored_id(&entry, entries::not_found)?,
        )
        .await?,
    ))
}

async fn update(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(entry): Path<String>,
    payload: Result<Json<Map<String, Value>>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let Json(fields) = payload.map_err(|_| invalid(BAD_BODY))?;
    let body = entry_body(fields)?;
    let target = Target::Existing(stored_id(&entry, entries::not_found)?);
    Ok(Json(
        save(&state, &user_id.to_string(), target, body).await?,
    ))
}

async fn remove(
    State(state): State<AppState>,
    Extension(files): Extension<RaceFiles>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(entry): Path<String>,
) -> Result<StatusCode, ApiError> {
    let mut tx = state.db.begin().await.map_err(database)?;
    let entry = stored_id(&entry, entries::not_found)?;
    entries::remove(&mut tx, &user_id.to_string(), &entry).await?;
    tx.commit().await.map_err(database)?;
    files.kick();
    Ok(StatusCode::NO_CONTENT)
}
