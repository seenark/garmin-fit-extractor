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
        taken()
    } else {
        database(error)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NameBody {
    name: String,
}
/// Trimmed name, 1-50 characters; the one rule for the web API and MCP.
pub fn clean_name(name: &str) -> Result<String, ApiError> {
    let name = name.trim().to_owned();
    if name.is_empty() || name.chars().count() > MAX_RUN_TYPE_CHARS {
        return Err(invalid("name is required, at most 50 characters."));
    }
    Ok(name)
}
fn name(payload: Result<Json<NameBody>, JsonRejection>) -> Result<String, ApiError> {
    let Json(NameBody { name }) =
        payload.map_err(|_| invalid("Request body must be {\"name\": string}."))?;
    clean_name(&name)
}
fn id(text: &str) -> Result<String, ApiError> {
    Uuid::parse_str(text)
        .map(|u| u.to_string())
        .map_err(|_| not_found())
}
fn json_of(row: &sqlx::postgres::PgRow) -> Value {
    json!({"id": row.get::<String, _>("id"), "name": row.get::<String, _>("name"), "position": row.get::<i32, _>("position")})
}

/// A name is taken when another Run Type of the owner has it, ignoring case.
async fn name_taken(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    name: &str,
    except: Option<&str>,
) -> Result<bool, ApiError> {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM run_types WHERE owner_id=$1 AND lower(name)=lower($2) AND id IS DISTINCT FROM $3)")
        .bind(owner)
        .bind(name)
        .bind(except)
        .fetch_one(conn)
        .await
        .map_err(database)
}
fn taken() -> ApiError {
    ApiError::new(
        StatusCode::CONFLICT,
        "RUN_TYPE_NAME_TAKEN",
        "A Run Type with that name already exists.",
    )
}

#[derive(Clone, serde::Serialize)]
pub struct RunType {
    pub id: String,
    pub name: String,
    pub position: i32,
}

/// The Run Type named `name` (ignoring case); the error lists the existing names.
pub fn find_by_name<'a>(types: &'a [RunType], name: &str) -> Result<&'a RunType, String> {
    types
        .iter()
        .find(|t| t.name.to_lowercase() == name.to_lowercase())
        .ok_or_else(|| {
            let known: Vec<&str> = types.iter().map(|t| t.name.as_str()).collect();
            format!(
                "Unknown runType {name:?}. Existing Run Types: {}.",
                known.join(", ")
            )
        })
}

/// The owner's Run Types in display order, for lists and name lookups.
pub async fn list_in(conn: &mut sqlx::PgConnection, owner: &str) -> Result<Vec<RunType>, ApiError> {
    let rows = sqlx::query(
        "SELECT id, name, position FROM run_types WHERE owner_id=$1 ORDER BY position, id",
    )
    .bind(owner)
    .fetch_all(conn)
    .await
    .map_err(database)?;
    Ok(rows
        .iter()
        .map(|r| RunType {
            id: r.get("id"),
            name: r.get("name"),
            position: r.get("position"),
        })
        .collect())
}

/// Appends a Run Type. `name` is already cleaned.
pub async fn create_in(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    name: &str,
) -> Result<Value, ApiError> {
    if name_taken(conn, owner, name, None).await? {
        return Err(taken());
    }
    let row = sqlx::query(
        "INSERT INTO run_types(id, owner_id, name, position) VALUES($1, $2, $3, COALESCE((SELECT max(position)+1 FROM run_types WHERE owner_id=$2), 1)) RETURNING id, name, position",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(owner)
    .bind(name)
    .fetch_one(conn)
    .await
    .map_err(name_write)?;
    Ok(json_of(&row))
}

/// Renames a Run Type. `name` is already cleaned.
pub async fn rename_in(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    item: &str,
    name: &str,
) -> Result<Value, ApiError> {
    if name_taken(conn, owner, name, Some(item)).await? {
        return Err(taken());
    }
    let row = sqlx::query(
        "UPDATE run_types SET name=$3 WHERE id=$1 AND owner_id=$2 RETURNING id, name, position",
    )
    .bind(item)
    .bind(owner)
    .bind(name)
    .fetch_optional(conn)
    .await
    .map_err(name_write)?
    .ok_or_else(not_found)?;
    Ok(json_of(&row))
}

/// Deletes a Run Type: workouts keep existing without one, Default Shoes for it go, and Auto
/// Shoe Usages of its matched activities fall back to the general default.
pub async fn delete_in(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    item: &str,
) -> Result<(), ApiError> {
    let done = sqlx::query("DELETE FROM run_types WHERE id=$1 AND owner_id=$2")
        .bind(item)
        .bind(owner)
        .execute(&mut *conn)
        .await
        .map_err(database)?;
    if done.rows_affected() == 0 {
        return Err(not_found());
    }
    crate::plan_match::reconcile(conn, owner)
        .await
        .map_err(database)
}

async fn list(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    let mut conn = state.db.acquire().await.map_err(database)?;
    Ok(Json(
        json!({"items": list_in(&mut conn, &user_id.to_string()).await?}),
    ))
}

async fn create(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    payload: Result<Json<NameBody>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let name = name(payload)?;
    let mut conn = state.db.acquire().await.map_err(database)?;
    let created = create_in(&mut conn, &user_id.to_string(), &name).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

async fn rename(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(item): Path<String>,
    payload: Result<Json<NameBody>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let (item, name) = (id(&item)?, name(payload)?);
    let mut conn = state.db.acquire().await.map_err(database)?;
    Ok(Json(
        rename_in(&mut conn, &user_id.to_string(), &item, &name).await?,
    ))
}

async fn remove(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(item): Path<String>,
) -> Result<StatusCode, ApiError> {
    let item = id(&item)?;
    let mut tx = state.db.begin().await.map_err(database)?;
    delete_in(&mut tx, &user_id.to_string(), &item).await?;
    tx.commit().await.map_err(database)?;
    Ok(StatusCode::NO_CONTENT)
}
