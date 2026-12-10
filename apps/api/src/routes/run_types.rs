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

/// The paper-cut patterns and colours a Run Type may carry; the web table in `lib/run-type-style.ts` mirrors them.
pub const PATTERNS: [&str; 12] = [
    "hills", "peaks", "waves", "zigzag", "dunes", "steps", "pulse", "leaves", "circles", "stripes",
    "cloud", "track",
];
pub const COLORS: [&str; 10] = [
    "sage", "sky", "sand", "clay", "rose", "plum", "teal", "ink", "sun", "moss",
];

fn one_of(
    value: Option<String>,
    set: &[&str],
    message: &'static str,
) -> Result<Option<String>, ApiError> {
    match value {
        Some(v) if !set.contains(&v.as_str()) => Err(invalid(message)),
        v => Ok(v),
    }
}
/// A pattern and colour from the fixed sets; `None` keeps the stored value or lets the server choose.
pub fn clean_style(
    pattern: Option<String>,
    color: Option<String>,
) -> Result<(Option<String>, Option<String>), ApiError> {
    Ok((
        one_of(
            pattern,
            &PATTERNS,
            "pattern must be one of the listed patterns.",
        )?,
        one_of(color, &COLORS, "color must be one of the listed colors.")?,
    ))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/run-types", get(list).post(create))
        .route("/api/v2/run-types/{id}", put(update).delete(remove))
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
struct CreateBody {
    name: String,
    pattern: Option<String>,
    color: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UpdateBody {
    name: Option<String>,
    pattern: Option<String>,
    color: Option<String>,
}
/// Trimmed name, 1-50 characters; the one rule for the web API and MCP.
pub fn clean_name(name: &str) -> Result<String, ApiError> {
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
    json!({"id": row.get::<String, _>("id"), "name": row.get::<String, _>("name"), "position": row.get::<i32, _>("position"), "pattern": row.get::<String, _>("pattern"), "color": row.get::<String, _>("color")})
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
    pub pattern: String,
    pub color: String,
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
        "SELECT id, name, position, pattern, color FROM run_types WHERE owner_id=$1 ORDER BY position, id",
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
            pattern: r.get("pattern"),
            color: r.get("color"),
        })
        .collect())
}

/// Appends a Run Type. `name` is already cleaned and the style checked; a missing pattern or colour
/// comes from the first pattern+colour pair no other Run Type of the owner uses.
pub async fn create_in(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    name: &str,
    pattern: Option<&str>,
    color: Option<&str>,
) -> Result<Value, ApiError> {
    if name_taken(conn, owner, name, None).await? {
        return Err(taken());
    }
    let row = sqlx::query(
        "INSERT INTO run_types(id, owner_id, name, position, pattern, color)
         SELECT $1, $2, $3, COALESCE((SELECT max(position)+1 FROM run_types WHERE owner_id=$2), 1),
                COALESCE($4, u.pattern), COALESCE($5, u.color)
         FROM (SELECT pattern, color FROM unused_run_type_pair($2)
               UNION ALL SELECT pattern, color FROM run_type_pair((SELECT count(*)::int FROM run_types WHERE owner_id=$2) % 60)
               LIMIT 1) u
         RETURNING id, name, position, pattern, color",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(owner)
    .bind(name)
    .bind(pattern)
    .bind(color)
    .fetch_one(conn)
    .await
    .map_err(name_write)?;
    Ok(json_of(&row))
}

/// Updates a Run Type; each `None` keeps the stored value. `name` is already cleaned and the style checked.
pub async fn update_in(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    item: &str,
    name: Option<&str>,
    pattern: Option<&str>,
    color: Option<&str>,
) -> Result<Value, ApiError> {
    if let Some(name) = name
        && name_taken(conn, owner, name, Some(item)).await?
    {
        return Err(taken());
    }
    let row = sqlx::query(
        "UPDATE run_types SET name=COALESCE($3, name), pattern=COALESCE($4, pattern), color=COALESCE($5, color) WHERE id=$1 AND owner_id=$2 RETURNING id, name, position, pattern, color",
    )
    .bind(item)
    .bind(owner)
    .bind(name)
    .bind(pattern)
    .bind(color)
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
    payload: Result<Json<CreateBody>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let Json(body) = payload.map_err(|_| {
        invalid(
            "Request body must be {\"name\": string, \"pattern\"?: string, \"color\"?: string}.",
        )
    })?;
    let name = clean_name(&body.name)?;
    let (pattern, color) = clean_style(body.pattern, body.color)?;
    let mut conn = state.db.acquire().await.map_err(database)?;
    let created = create_in(
        &mut conn,
        &user_id.to_string(),
        &name,
        pattern.as_deref(),
        color.as_deref(),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(created)))
}

async fn update(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(item): Path<String>,
    payload: Result<Json<UpdateBody>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let item = id(&item)?;
    let Json(body) = payload.map_err(|_| {
        invalid(
            "Request body must be {\"name\"?: string, \"pattern\"?: string, \"color\"?: string}.",
        )
    })?;
    let name = body.name.as_deref().map(clean_name).transpose()?;
    let (pattern, color) = clean_style(body.pattern, body.color)?;
    if name.is_none() && pattern.is_none() && color.is_none() {
        return Err(invalid("Send at least one of name, pattern or color."));
    }
    let mut conn = state.db.acquire().await.map_err(database)?;
    Ok(Json(
        update_in(
            &mut conn,
            &user_id.to_string(),
            &item,
            name.as_deref(),
            pattern.as_deref(),
            color.as_deref(),
        )
        .await?,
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
