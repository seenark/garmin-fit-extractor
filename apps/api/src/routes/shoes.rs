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
use std::collections::HashMap;
use uuid::Uuid;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/shoes", get(list).post(create))
        .route("/api/v2/shoes/{id}", get(detail).put(update).delete(remove))
        .route("/api/v2/runs/{id}/shoes", put(set_usages))
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

const MAX_TEXT_CHARS: usize = 100;
const MAX_SIZE_CHARS: usize = 50;
const MAX_STARTING_METERS: f64 = 100_000_000.0;

fn invalid(message: &'static str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, "INVALID_SHOE_REQUEST", message)
}
fn not_found() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "NOT_FOUND", "Shoe was not found.")
}
fn database(_: sqlx::Error) -> ApiError {
    ApiError::database_error()
}
fn body<T>(result: Result<Json<T>, JsonRejection>) -> Result<T, ApiError> {
    result
        .map(|Json(value)| value)
        .map_err(|_| invalid("Request body is not valid for a shoe."))
}
fn uuid(text: &str) -> Result<String, ApiError> {
    Uuid::parse_str(text)
        .map(|u| u.to_string())
        .map_err(|_| not_found())
}
fn text(
    value: Option<String>,
    max: usize,
    message: &'static str,
) -> Result<Option<String>, ApiError> {
    match value.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty()) {
        Some(v) if v.chars().count() > max => Err(invalid(message)),
        other => Ok(other),
    }
}

/// What the runner sees on a chip: the nickname when set, else "brand model". Needs alias `s`.
pub const DISPLAY_NAME_SQL: &str = "COALESCE(s.nickname, s.brand||' '||s.model)";

/// A usage's distance; a whole-activity usage (NULL) counts the activity's own distance. Needs aliases `u`, `a`.
const USAGE_DISTANCE_SQL: &str =
    "COALESCE(u.distance_meters,(a.summary->>'distanceMeters')::float8)";

fn shoe_select() -> String {
    format!(
        "SELECT s.id, s.brand, s.model, s.nickname, {DISPLAY_NAME_SQL} AS display_name, s.size, s.starting_distance_meters, s.retired_at IS NOT NULL AS retired, to_char(s.retired_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS retired_on, \
    CASE WHEN s.photo IS NOT NULL THEN floor(extract(epoch FROM s.updated_at)*1000)::bigint END AS photo_ver, \
    s.starting_distance_meters + COALESCE(t.used,0) AS total, COALESCE(t.cnt,0) AS cnt, t.last_used \
    FROM shoes s LEFT JOIN (SELECT u.shoe_id, \
        sum({USAGE_DISTANCE_SQL})::float8 AS used, count(*) AS cnt, max(a.local_date)::text AS last_used \
        FROM shoe_usages u JOIN runs_activities a ON a.id=u.activity_id AND a.owner_id=u.owner_id \
        WHERE u.owner_id=$1 AND NOT EXISTS(SELECT 1 FROM runs_tombstones x WHERE x.activity_id=a.id) GROUP BY u.shoe_id) t ON t.shoe_id=s.id \
    WHERE s.owner_id=$1"
    )
}

fn shoe_json(row: &sqlx::postgres::PgRow) -> Value {
    json!({
        "id": row.get::<String, _>("id"),
        "displayName": row.get::<String, _>("display_name"),
        "brand": row.get::<String, _>("brand"),
        "model": row.get::<String, _>("model"),
        "nickname": row.get::<Option<String>, _>("nickname"),
        "size": row.get::<Option<String>, _>("size"),
        "startingDistanceMeters": row.get::<f64, _>("starting_distance_meters"),
        "retired": row.get::<bool, _>("retired"),
        "retiredAt": row.get::<Option<String>, _>("retired_on"),
        "totalDistanceMeters": row.get::<f64, _>("total"),
        "activityCount": row.get::<i64, _>("cnt"),
        "lastUsedDate": row.get::<Option<String>, _>("last_used"),
        "photoUrl": row.get::<Option<i64>, _>("photo_ver").map(|v| format!("/api/v2/shoes/{}/photo?v={v}", row.get::<String, _>("id"))),
    })
}

async fn fetch_shoe(pool: &sqlx::PgPool, owner: &str, id: &str) -> Result<Value, ApiError> {
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "{} AND s.id=$2",
        shoe_select()
    )))
    .bind(owner)
    .bind(id)
    .fetch_optional(pool)
    .await
    .map_err(database)?
    .ok_or_else(not_found)?;
    Ok(shoe_json(&row))
}

/// Every shoe of the owner with stats, oldest first.
pub async fn list_in(pool: &sqlx::PgPool, owner: &str) -> Result<Vec<Value>, ApiError> {
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "{} ORDER BY s.created_at, s.id",
        shoe_select()
    )))
    .bind(owner)
    .fetch_all(pool)
    .await
    .map_err(database)?;
    Ok(rows.iter().map(shoe_json).collect())
}

async fn list(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    Ok(Json(
        json!({ "shoes": list_in(&state.db, &user_id.to_string()).await? }),
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ShoeBody {
    brand: String,
    model: String,
    nickname: Option<String>,
    size: Option<String>,
    starting_distance_meters: Option<f64>,
    /// Absent leaves the Retired state alone.
    retired: Option<bool>,
}
struct Shoe {
    brand: String,
    model: String,
    nickname: Option<String>,
    size: Option<String>,
    starting: f64,
}
fn validate(b: ShoeBody) -> Result<Shoe, ApiError> {
    let starting = b.starting_distance_meters.unwrap_or(0.0);
    if !(0.0..=MAX_STARTING_METERS).contains(&starting) {
        return Err(invalid("startingDistanceMeters must be 0–100000000."));
    }
    Ok(Shoe {
        brand: text(
            Some(b.brand),
            MAX_TEXT_CHARS,
            "brand is required, at most 100 characters.",
        )?
        .ok_or_else(|| invalid("brand is required, at most 100 characters."))?,
        model: text(
            Some(b.model),
            MAX_TEXT_CHARS,
            "model is required, at most 100 characters.",
        )?
        .ok_or_else(|| invalid("model is required, at most 100 characters."))?,
        nickname: text(
            b.nickname,
            MAX_TEXT_CHARS,
            "nickname is at most 100 characters.",
        )?,
        size: text(b.size, MAX_SIZE_CHARS, "size is at most 50 characters.")?,
        starting,
    })
}

/// The one shoe write: creates (`id` None) or updates, returns the id. The caller owns the transaction.
pub async fn write_shoe(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    id: Option<&str>,
    b: ShoeBody,
) -> Result<String, ApiError> {
    let retired = b.retired;
    let s = validate(b)?;
    let Some(id) = id else {
        let id = Uuid::now_v7().to_string();
        sqlx::query("INSERT INTO shoes(id,owner_id,brand,model,nickname,size,starting_distance_meters,retired_at) VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $8::bool THEN now() END)")
            .bind(&id).bind(owner).bind(s.brand).bind(s.model).bind(s.nickname).bind(s.size).bind(s.starting).bind(retired.unwrap_or(false))
            .execute(conn).await.map_err(database)?;
        return Ok(id);
    };
    // retired absent keeps the state; true stamps the time once; false clears it.
    let changed = sqlx::query("UPDATE shoes SET brand=$3,model=$4,nickname=$5,size=$6,starting_distance_meters=$7,retired_at=CASE WHEN $8::bool IS NULL THEN retired_at WHEN $8 THEN COALESCE(retired_at,now()) END,updated_at=now() WHERE id=$1 AND owner_id=$2")
        .bind(id).bind(owner).bind(s.brand).bind(s.model).bind(s.nickname).bind(s.size).bind(s.starting).bind(retired)
        .execute(&mut *conn).await.map_err(database)?;
    if changed.rows_affected() == 0 {
        return Err(not_found());
    }
    // A Retired Shoe cannot stay a default.
    sqlx::query("DELETE FROM default_shoes WHERE shoe_id=$1 AND owner_id=$2 AND EXISTS(SELECT 1 FROM shoes WHERE id=$1 AND retired_at IS NOT NULL)")
        .bind(id).bind(owner).execute(conn).await.map_err(database)?;
    Ok(id.to_owned())
}

async fn create(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    payload: Result<Json<ShoeBody>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let b = body(payload)?;
    let owner = user_id.to_string();
    let mut conn = state.db.acquire().await.map_err(database)?;
    let id = write_shoe(&mut conn, &owner, None, b).await?;
    Ok((
        StatusCode::CREATED,
        Json(fetch_shoe(&state.db, &owner, &id).await?),
    ))
}

async fn update(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(id): Path<String>,
    payload: Result<Json<ShoeBody>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let id = uuid(&id)?;
    let b = body(payload)?;
    let owner = user_id.to_string();
    let mut conn = state.db.acquire().await.map_err(database)?;
    write_shoe(&mut conn, &owner, Some(&id), b).await?;
    Ok(Json(fetch_shoe(&state.db, &owner, &id).await?))
}

/// The shoe with its stats and activities, newest first. `usageCount` is what deleting the shoe removes.
async fn detail(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let id = uuid(&id)?;
    let owner = user_id.to_string();
    let mut shoe = fetch_shoe(&state.db, &owner, &id).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!("SELECT a.id, a.start_time, a.local_date::text AS local_date, \
        jsonb_build_object('distanceMeters', a.summary->'distanceMeters', 'averagePaceSecondsPerKm', a.summary->'averagePaceSecondsPerKm', 'averageHeartRateBpm', a.summary->'averageHeartRateBpm')::text AS summary, \
        {USAGE_DISTANCE_SQL} AS used \
        FROM shoe_usages u JOIN runs_activities a ON a.id=u.activity_id AND a.owner_id=u.owner_id \
        WHERE u.owner_id=$1 AND u.shoe_id=$2 AND NOT EXISTS(SELECT 1 FROM runs_tombstones x WHERE x.activity_id=a.id) \
        ORDER BY a.start_order DESC, a.id DESC")))
        .bind(&owner).bind(&id).fetch_all(&state.db).await.map_err(database)?;
    let mut activities = rows.iter().map(|r| json!({
        "id": r.get::<String, _>("id"),
        "startTime": r.get::<String, _>("start_time"),
        "localDate": r.get::<Option<String>, _>("local_date"),
        "summary": serde_json::from_str::<Value>(&r.get::<String, _>("summary")).unwrap_or(Value::Null),
        "distanceMeters": r.get::<Option<f64>, _>("used"),
    })).collect::<Vec<_>>();
    super::runs::add_run_icons(&state.db, &owner, &mut activities).await?;
    shoe["usageCount"] = shoe["activityCount"].clone();
    shoe["activities"] = Value::Array(activities);
    Ok(Json(shoe))
}

/// Deletes the shoe; its Shoe Usages go with it (FK cascade). Reports how many were removed.
async fn remove(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let id = uuid(&id)?;
    let owner = user_id.to_string();
    let mut tx = state.db.begin().await.map_err(database)?;
    let removed: i64 =
        sqlx::query_scalar("SELECT count(*) FROM shoe_usages WHERE owner_id=$1 AND shoe_id=$2")
            .bind(&owner)
            .bind(&id)
            .fetch_one(&mut *tx)
            .await
            .map_err(database)?;
    let deleted = sqlx::query("DELETE FROM shoes WHERE id=$1 AND owner_id=$2")
        .bind(&id)
        .bind(&owner)
        .execute(&mut *tx)
        .await
        .map_err(database)?;
    if deleted.rows_affected() == 0 {
        return Err(not_found());
    }
    tx.commit().await.map_err(database)?;
    Ok(Json(json!({ "removedUsages": removed })))
}

/// Shoe Usages (shoeId, displayName, distanceMeters, source) of the given activities, keyed by activity id.
pub async fn usages_by_activity(
    pool: &sqlx::PgPool,
    owner: &str,
    ids: &[String],
) -> Result<HashMap<String, Vec<Value>>, ApiError> {
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!("SELECT u.activity_id, s.id, {DISPLAY_NAME_SQL} AS name, u.distance_meters, u.source FROM shoe_usages u JOIN shoes s ON s.id=u.shoe_id WHERE u.owner_id=$1 AND u.activity_id=ANY($2) ORDER BY u.created_at, s.id")))
        .bind(owner).bind(ids).fetch_all(pool).await.map_err(database)?;
    let mut map: HashMap<String, Vec<Value>> = HashMap::new();
    for r in &rows {
        map.entry(r.get("activity_id")).or_default().push(json!({
            "shoeId": r.get::<String, _>("id"),
            "displayName": r.get::<String, _>("name"),
            "distanceMeters": r.get::<Option<f64>, _>("distance_meters"),
            "source": r.get::<String, _>("source"),
        }));
    }
    Ok(map)
}

/// Shoe Usages of one activity for the detail response: shoe, display name, distance (null = whole), source.
pub async fn usages_json(
    pool: &sqlx::PgPool,
    owner: &str,
    activity: &str,
) -> Result<Value, ApiError> {
    let mut map = usages_by_activity(pool, owner, &[activity.to_owned()]).await?;
    Ok(Value::Array(map.remove(activity).unwrap_or_default()))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct UsagesBody {
    usages: Vec<UsageBody>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct UsageBody {
    shoe_id: String,
    /// Absent or null = the whole activity.
    distance_meters: Option<f64>,
}

/// Replace-all: `usages` become the activity's Shoe Usages, stored as Manual, and Auto recomputation
/// ends for the activity. The caller owns the transaction.
pub async fn write_usages(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    activity: &str,
    usages: &[UsageBody],
) -> Result<(), ApiError> {
    let shoe_ids = usages
        .iter()
        .map(|u| uuid(&u.shoe_id))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| invalid("shoeId must be one of your shoes."))?;
    let mut seen = shoe_ids.clone();
    seen.sort();
    seen.dedup();
    if seen.len() != shoe_ids.len() {
        return Err(invalid("A shoe can be used at most once per activity."));
    }
    let whole = usages.iter().any(|u| u.distance_meters.is_none());
    if whole && usages.len() > 1 {
        return Err(invalid("A whole-activity shoe must be the only shoe."));
    }
    if usages.iter().any(|u| {
        u.distance_meters
            .is_some_and(|d| !d.is_finite() || d <= 0.0)
    }) {
        return Err(invalid("distanceMeters must be greater than 0."));
    }
    let distance: Option<f64> = sqlx::query_scalar("SELECT (a.summary->>'distanceMeters')::float8 FROM runs_activities a WHERE a.owner_id=$1 AND a.id=$2 AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=a.id) FOR UPDATE")
        .bind(owner).bind(activity).fetch_optional(&mut *conn).await.map_err(database)?
        .ok_or_else(ApiError::not_found)?;
    let fixed: f64 = usages.iter().filter_map(|u| u.distance_meters).sum();
    // Lap sums rounded in the browser may overshoot the recorded distance by a metre.
    if fixed > distance.unwrap_or(0.0) + 1.0 {
        return Err(invalid(
            "Shoe distances add up to more than the activity distance.",
        ));
    }
    let owned: i64 =
        sqlx::query_scalar("SELECT count(*) FROM shoes WHERE owner_id=$1 AND id=ANY($2)")
            .bind(owner)
            .bind(&shoe_ids)
            .fetch_one(&mut *conn)
            .await
            .map_err(database)?;
    if owned != shoe_ids.len() as i64 {
        return Err(invalid("shoeId must be one of your shoes."));
    }
    sqlx::query("DELETE FROM shoe_usages WHERE owner_id=$1 AND activity_id=$2")
        .bind(owner)
        .bind(activity)
        .execute(&mut *conn)
        .await
        .map_err(database)?;
    for (shoe, usage) in shoe_ids.iter().zip(usages) {
        sqlx::query("INSERT INTO shoe_usages(owner_id,activity_id,shoe_id,distance_meters,source) VALUES($1,$2,$3,$4,'Manual')")
            .bind(owner).bind(activity).bind(shoe).bind(usage.distance_meters)
            .execute(&mut *conn).await.map_err(database)?;
    }
    // Any Manual write (even clearing) ends Auto recomputation for this activity.
    sqlx::query("UPDATE runs_activities SET auto_shoe_match=NULL WHERE owner_id=$1 AND id=$2")
        .bind(owner)
        .bind(activity)
        .execute(conn)
        .await
        .map_err(database)?;
    Ok(())
}

async fn set_usages(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(activity): Path<String>,
    payload: Result<Json<UsagesBody>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let activity = Uuid::parse_str(&activity)
        .map_err(|_| ApiError::not_found())?
        .to_string();
    let usages = body(payload)?.usages;
    let owner = user_id.to_string();
    let mut tx = state.db.begin().await.map_err(database)?;
    write_usages(&mut tx, &owner, &activity, &usages).await?;
    tx.commit().await.map_err(database)?;
    Ok(Json(
        json!({ "shoeUsages": usages_json(&state.db, &owner, &activity).await? }),
    ))
}
