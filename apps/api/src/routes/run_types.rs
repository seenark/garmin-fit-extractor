use crate::{app::AppState, auth::AuthenticatedUser, error::ApiError};
use axum::{
    Json, Router,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    routing::{get, put},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

pub const MAX_RUN_TYPE_CHARS: usize = 50;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/run-types", get(list).post(create))
        .route("/api/v2/run-types/{id}", put(rename).delete(remove))
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

fn invalid(message: &'static str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, "INVALID_RUN_TYPE", message)
}
fn not_found() -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "NOT_FOUND",
        "Run Type was not found.",
    )
}
fn database(_: sqlx::Error) -> ApiError {
    ApiError::new(
        StatusCode::INTERNAL_SERVER_ERROR,
        "DATABASE_ERROR",
        "Run Types could not be saved.",
    )
}
fn name_write(error: sqlx::Error) -> ApiError {
    if error
        .as_database_error()
        .is_some_and(|d| d.is_unique_violation())
    {
        ApiError::new(
            StatusCode::CONFLICT,
            "RUN_TYPE_NAME_TAKEN",
            "A Run Type with that name already exists.",
        )
    } else {
        database(error)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NameBody {
    name: String,
}
fn name(payload: Result<Json<NameBody>, JsonRejection>) -> Result<String, ApiError> {
    let Json(NameBody { name }) =
        payload.map_err(|_| invalid("Request body must be {\"name\": string}."))?;
    let name = name.trim().to_owned();
    if name.is_empty() || name.chars().count() > MAX_RUN_TYPE_CHARS {
        return Err(invalid("name is required, at most 50 characters."));
    }
    Ok(name)
}
fn id(text: &str) -> Result<String, ApiError> {
    Uuid::parse_str(text)
        .map(|u| u.to_string())
        .map_err(|_| not_found())
}
fn json_of(row: &sqlx::postgres::PgRow) -> Value {
    json!({"id": row.get::<String, _>("id"), "name": row.get::<String, _>("name"), "position": row.get::<i32, _>("position")})
}

async fn list(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    let rows = sqlx::query(
        "SELECT id, name, position FROM run_types WHERE owner_id=$1 ORDER BY position, id",
    )
    .bind(user_id.to_string())
    .fetch_all(&state.db)
    .await
    .map_err(database)?;
    Ok(Json(
        json!({"items": rows.iter().map(json_of).collect::<Vec<_>>()}),
    ))
}

async fn create(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    payload: Result<Json<NameBody>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let name = name(payload)?;
    let row = sqlx::query(
        "INSERT INTO run_types(id, owner_id, name, position) VALUES($1, $2, $3, COALESCE((SELECT max(position)+1 FROM run_types WHERE owner_id=$2), 1)) RETURNING id, name, position",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(user_id.to_string())
    .bind(name)
    .fetch_one(&state.db)
    .await
    .map_err(name_write)?;
    Ok((StatusCode::CREATED, Json(json_of(&row))))
}

async fn rename(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(item): Path<String>,
    payload: Result<Json<NameBody>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let (item, name) = (id(&item)?, name(payload)?);
    let row = sqlx::query(
        "UPDATE run_types SET name=$3 WHERE id=$1 AND owner_id=$2 RETURNING id, name, position",
    )
    .bind(item)
    .bind(user_id.to_string())
    .bind(name)
    .fetch_optional(&state.db)
    .await
    .map_err(name_write)?
    .ok_or_else(not_found)?;
    Ok(Json(json_of(&row)))
}

async fn remove(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(item): Path<String>,
) -> Result<StatusCode, ApiError> {
    let done = sqlx::query("DELETE FROM run_types WHERE id=$1 AND owner_id=$2")
        .bind(id(&item)?)
        .bind(user_id.to_string())
        .execute(&state.db)
        .await
        .map_err(database)?;
    if done.rows_affected() == 0 {
        return Err(not_found());
    }
    Ok(StatusCode::NO_CONTENT)
}
