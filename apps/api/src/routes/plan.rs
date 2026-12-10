use super::run_types;
use crate::{app::AppState, auth::AuthenticatedUser, error::ApiError};
use axum::{
    Json, Router,
    extract::{Path, Query, State, rejection::JsonRejection},
    http::StatusCode,
    routing::{get, post},
};
use chrono::NaiveDate;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/plan", get(list))
        .route("/api/v2/plan/workouts", post(create_workout))
        .route(
            "/api/v2/plan/workouts/{id}",
            axum::routing::put(update_workout).delete(delete_workout),
        )
        .route(
            "/api/v2/plan/workouts/{id}/match",
            axum::routing::put(set_match),
        )
        .route("/api/v2/plan/phases", post(create_phase))
        .route(
            "/api/v2/plan/phases/{id}",
            axum::routing::put(update_phase).delete(delete_phase),
        )
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

/// Plan limits, public so the MCP tools can mirror them.
pub const MAX_RANGE_DAYS: i64 = 400;
pub const MAX_TARGET_DURATION_SECONDS: i32 = 86_400;
pub const MAX_TARGET_DISTANCE_METERS: i32 = 1_000_000;
pub const MAX_TITLE_CHARS: usize = 200;
pub const MAX_NAME_CHARS: usize = 100;
pub const MAX_LABEL_CHARS: usize = 100;
const MAX_REF_CHARS: usize = 100;
pub const MAX_NOTES_CHARS: usize = 2000;

/// Live (not tombstoned) Run Activities of `a` falling in the Monday-start week `w.week`, by local date.
const WEEK_RUNS: &str = "FROM runs_activities a WHERE a.owner_id=$1 AND a.local_date >= w.week AND a.local_date < w.week + 7 AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=a.id)";
const WORKOUT_SELECT: &str = "SELECT p.id, p.date::text AS date, p.kind, p.slot, p.title, p.purpose, p.run_type_id, rt.name AS run_type_name, rt.color AS run_type_color, p.target_duration_seconds, p.target_distance_meters, p.intensity, p.notes, p.author, p.completed_manually, p.matched_run_activity_id, p.match_source, a.start_time AS match_start, (a.summary->>'distanceMeters')::float8 AS match_distance, (a.summary->>'timerTimeSeconds')::float8 AS match_timer FROM planned_workouts p LEFT JOIN runs_activities a ON a.id=p.matched_run_activity_id AND a.owner_id=p.owner_id LEFT JOIN run_types rt ON rt.id=p.run_type_id AND rt.owner_id=p.owner_id";
const PHASE_COLUMNS: &str =
    "id, name, start_date::text AS start_date, end_date::text AS end_date, notes, author";

fn invalid(message: &'static str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, "INVALID_PLAN_REQUEST", message)
}
fn not_found() -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "NOT_FOUND",
        "Plan item was not found.",
    )
}
fn database(_: sqlx::Error) -> ApiError {
    ApiError::new(
        StatusCode::INTERNAL_SERVER_ERROR,
        "DATABASE_ERROR",
        "The plan could not be saved.",
    )
}
fn database_read(_: sqlx::Error) -> ApiError {
    ApiError::new(
        StatusCode::INTERNAL_SERVER_ERROR,
        "DATABASE_ERROR",
        "The plan could not be loaded.",
    )
}
fn id(text: &str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(text).map_err(|_| not_found())
}
fn body<T>(result: Result<Json<T>, JsonRejection>) -> Result<T, ApiError> {
    result
        .map(|Json(value)| value)
        .map_err(|_| invalid("Request body is not valid for this plan item."))
}
fn date(text: &str) -> Result<NaiveDate, ApiError> {
    NaiveDate::parse_from_str(text, "%Y-%m-%d")
        .map_err(|_| invalid("Dates must be valid YYYY-MM-DD."))
}
fn text(
    value: Option<String>,
    max: usize,
    message: &'static str,
) -> Result<Option<String>, ApiError> {
    let value = value.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
    match value {
        Some(v) if v.chars().count() > max => Err(invalid(message)),
        other => Ok(other),
    }
}
fn required(value: String, max: usize, message: &'static str) -> Result<String, ApiError> {
    text(Some(value), max, message)?.ok_or_else(|| invalid(message))
}

fn workout_json(row: &sqlx::postgres::PgRow) -> Value {
    json!({
        "id": row.get::<String, _>("id"),
        "date": row.get::<String, _>("date"),
        "kind": row.get::<String, _>("kind"),
        "slot": row.get::<Option<String>, _>("slot"),
        "title": row.get::<String, _>("title"),
        "purpose": row.get::<Option<String>, _>("purpose"),
        "runTypeId": row.get::<Option<String>, _>("run_type_id"),
        "runTypeName": row.get::<Option<String>, _>("run_type_name"),
        "runTypeColor": row.get::<Option<String>, _>("run_type_color"),
        "targetDurationSeconds": row.get::<Option<i32>, _>("target_duration_seconds"),
        "targetDistanceMeters": row.get::<Option<i32>, _>("target_distance_meters"),
        "intensity": row.get::<Option<String>, _>("intensity"),
        "notes": row.get::<Option<String>, _>("notes"),
        "author": row.get::<String, _>("author"),
        "completedManually": row.get::<bool, _>("completed_manually"),
        "matchedRunActivityId": row.get::<Option<String>, _>("matched_run_activity_id"),
        "matchSource": row.get::<String, _>("match_source"),
        "matchedActivity": row.get::<Option<String>, _>("matched_run_activity_id").map(|id| json!({
            "id": id,
            "startTime": row.get::<Option<String>, _>("match_start"),
            "distanceMeters": row.get::<Option<f64>, _>("match_distance"),
            "timerTimeSeconds": row.get::<Option<f64>, _>("match_timer"),
        })),
    })
}
fn phase_json(row: &sqlx::postgres::PgRow) -> Value {
    json!({
        "id": row.get::<String, _>("id"),
        "name": row.get::<String, _>("name"),
        "startDate": row.get::<String, _>("start_date"),
        "endDate": row.get::<String, _>("end_date"),
        "notes": row.get::<Option<String>, _>("notes"),
        "author": row.get::<String, _>("author"),
    })
}

#[derive(Deserialize)]
struct RangeQuery {
    from: String,
    to: String,
}

async fn list(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    query: Result<Query<RangeQuery>, axum::extract::rejection::QueryRejection>,
) -> Result<Json<Value>, ApiError> {
    let Query(range) = query.map_err(|_| invalid("from and to are required."))?;
    let mut plan = plan_range(&state.db, user_id, &range.from, &range.to).await?;
    plan["hrZones"] = crate::runs::zones::current(&state.db, &user_id.to_string()).await?;
    Ok(Json(plan))
}

/// Planned Workouts (with match state), Training Phases and weekly sums for `[from, to]`.
pub async fn plan_range(
    pool: &sqlx::PgPool,
    owner: Uuid,
    from: &str,
    to: &str,
) -> Result<Value, ApiError> {
    let (from, to) = (date(from)?, date(to)?);
    if from > to || (to - from).num_days() > MAX_RANGE_DAYS {
        return Err(invalid(
            "from must not be after to, and the range is at most 400 days.",
        ));
    }
    let owner = owner.to_string();
    let workouts = sqlx::query(sqlx::AssertSqlSafe(format!(
        "{WORKOUT_SELECT} WHERE p.owner_id=$1 AND p.date BETWEEN $2::date AND $3::date ORDER BY p.date, p.created_at, p.id"
    )))
    .bind(&owner).bind(from.to_string()).bind(to.to_string())
    .fetch_all(pool).await.map_err(database_read)?;
    let phases = sqlx::query(sqlx::AssertSqlSafe(format!(
        "SELECT {PHASE_COLUMNS} FROM training_phases WHERE owner_id=$1 AND start_date <= $3::date AND end_date >= $2::date ORDER BY start_date, end_date, id"
    )))
    .bind(&owner).bind(from.to_string()).bind(to.to_string())
    .fetch_all(pool).await.map_err(database_read)?;
    // Monday-start weeks touching [from,to]. Planned = Run workouts only (a missing target adds 0);
    // actual = live Run Activities by local_date, the same date rule plan matching uses.
    // Timer Time only: a run without it contributes 0, never its Elapsed Time.
    let weeks = sqlx::query(sqlx::AssertSqlSafe(format!("SELECT w.week::text AS week,
        (SELECT count(*) FROM planned_workouts p WHERE p.owner_id=$1 AND p.kind='Run' AND p.date >= w.week AND p.date < w.week + 7) AS planned_runs,
        (SELECT COALESCE(sum(p.target_distance_meters),0) FROM planned_workouts p WHERE p.owner_id=$1 AND p.kind='Run' AND p.date >= w.week AND p.date < w.week + 7)::float8 AS planned_distance,
        (SELECT COALESCE(sum(p.target_duration_seconds),0) FROM planned_workouts p WHERE p.owner_id=$1 AND p.kind='Run' AND p.date >= w.week AND p.date < w.week + 7)::float8 AS planned_duration,
        (SELECT count(*) {WEEK_RUNS}) AS actual_runs,
        (SELECT COALESCE(sum((a.summary->>'distanceMeters')::float8),0) {WEEK_RUNS})::float8 AS actual_distance,
        (SELECT COALESCE(sum((a.summary->>'timerTimeSeconds')::float8),0) {WEEK_RUNS})::float8 AS actual_timer
        FROM (SELECT DISTINCT date_trunc('week', d)::date AS week FROM generate_series($2::date,$3::date,'1 day') d) w ORDER BY w.week")))
    .bind(&owner).bind(from.to_string()).bind(to.to_string())
    .fetch_all(pool).await.map_err(database_read)?;
    let runs = sqlx::query(
        "SELECT a.id, a.start_time, a.local_date::text AS local_date, (a.summary->>'distanceMeters')::float8 AS distance, (a.summary->>'timerTimeSeconds')::float8 AS timer, \
         (SELECT p.id FROM planned_workouts p WHERE p.owner_id=a.owner_id AND p.matched_run_activity_id=a.id LIMIT 1) AS workout_id \
         FROM runs_activities a WHERE a.owner_id=$1 AND a.local_date BETWEEN $2::date AND $3::date \
         AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=a.id) ORDER BY a.start_order, a.id",
    )
    .bind(&owner).bind(from.to_string()).bind(to.to_string())
    .fetch_all(pool).await.map_err(database_read)?;
    let weeks = weeks
        .iter()
        .map(|r| {
            json!({
                "weekStart": r.get::<String, _>("week"),
                "plannedRuns": r.get::<i64, _>("planned_runs"),
                "plannedDistanceMeters": r.get::<f64, _>("planned_distance"),
                "plannedDurationSeconds": r.get::<f64, _>("planned_duration"),
                "actualRuns": r.get::<i64, _>("actual_runs"),
                "actualDistanceMeters": r.get::<f64, _>("actual_distance"),
                "actualTimerTimeSeconds": r.get::<f64, _>("actual_timer"),
            })
        })
        .collect::<Vec<_>>();
    Ok(json!({
        "workouts": workouts.iter().map(workout_json).collect::<Vec<_>>(),
        "phases": phases.iter().map(phase_json).collect::<Vec<_>>(),
        "weeks": weeks,
        "runs": runs.iter().map(|r| json!({
            "id": r.get::<String, _>("id"),
            "localDate": r.get::<String, _>("local_date"),
            "startTime": r.get::<Option<String>, _>("start_time"),
            "distanceMeters": r.get::<Option<f64>, _>("distance"),
            "timerTimeSeconds": r.get::<Option<f64>, _>("timer"),
            "matchedWorkoutId": r.get::<Option<String>, _>("workout_id"),
        })).collect::<Vec<_>>(),
    }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WorkoutBody {
    date: String,
    kind: Kind,
    slot: Option<String>,
    title: String,
    purpose: Option<String>,
    run_type_id: Option<String>,
    target_duration_seconds: Option<i32>,
    target_distance_meters: Option<i32>,
    intensity: Option<String>,
    notes: Option<String>,
    #[serde(default)]
    completed_manually: bool,
}
#[derive(Deserialize, Clone, Copy)]
enum Kind {
    Run,
    Strength,
    Rest,
}
impl Kind {
    fn as_str(self) -> &'static str {
        match self {
            Kind::Run => "Run",
            Kind::Strength => "Strength",
            Kind::Rest => "Rest",
        }
    }
}

struct Workout {
    date: String,
    kind: &'static str,
    slot: Option<String>,
    title: String,
    purpose: Option<String>,
    run_type_id: Option<String>,
    duration: Option<i32>,
    distance: Option<i32>,
    intensity: Option<String>,
    notes: Option<String>,
    completed: bool,
}
fn validate_workout(b: WorkoutBody) -> Result<Workout, ApiError> {
    if b.target_duration_seconds
        .is_some_and(|v| !(1..=MAX_TARGET_DURATION_SECONDS).contains(&v))
    {
        return Err(invalid("targetDurationSeconds must be 1–86400."));
    }
    if b.target_distance_meters
        .is_some_and(|v| !(1..=MAX_TARGET_DISTANCE_METERS).contains(&v))
    {
        return Err(invalid("targetDistanceMeters must be 1–1000000."));
    }
    if b.completed_manually && !matches!(b.kind, Kind::Strength) {
        return Err(invalid("completedManually applies to Strength only."));
    }
    Ok(Workout {
        date: date(&b.date)?.to_string(),
        kind: b.kind.as_str(),
        slot: text(b.slot, MAX_LABEL_CHARS, "slot is at most 100 characters.")?,
        title: required(
            b.title,
            MAX_TITLE_CHARS,
            "title is required, at most 200 characters.",
        )?,
        purpose: text(
            b.purpose,
            MAX_TITLE_CHARS,
            "purpose is at most 200 characters.",
        )?,
        run_type_id: b
            .run_type_id
            .map(|v| Uuid::parse_str(&v).map(|u| u.to_string()))
            .transpose()
            .map_err(|_| invalid("runTypeId must be one of your Run Types."))?,
        duration: b.target_duration_seconds,
        distance: b.target_distance_meters,
        intensity: text(
            b.intensity,
            MAX_LABEL_CHARS,
            "intensity is at most 100 characters.",
        )?,
        notes: text(
            b.notes,
            MAX_NOTES_CHARS,
            "notes is at most 2000 characters.",
        )?,
        completed: b.completed_manually,
    })
}

async fn fetch_workout(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    item: &str,
) -> Result<Option<Value>, ApiError> {
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "{WORKOUT_SELECT} WHERE p.id=$1 AND p.owner_id=$2"
    )))
    .bind(item)
    .bind(owner)
    .fetch_optional(conn)
    .await
    .map_err(database_read)?;
    Ok(row.as_ref().map(workout_json))
}

/// Who writes: the owner through the web app, or the AI through MCP.
#[derive(Clone, Copy)]
pub enum Writer {
    Owner,
    Ai { user_confirmed: bool },
}
impl Writer {
    fn author(self) -> &'static str {
        match self {
            Writer::Owner => "User",
            Writer::Ai { .. } => "AI",
        }
    }
    /// The AI changes an owner-authored item only after the owner confirmed it in chat.
    fn may_edit(self, author: &str) -> Result<(), ApiError> {
        match self {
            Writer::Ai {
                user_confirmed: false,
            } if author == "User" => Err(ApiError::new(
                StatusCode::FORBIDDEN,
                "USER_CONFIRMATION_REQUIRED",
                "This item was written by the owner. Ask the owner in chat whether you may change it, then call again with userConfirmed=true.",
            )),
            _ => Ok(()),
        }
    }
}

pub async fn save_workout(
    pool: &sqlx::PgPool,
    owner: Uuid,
    item: Option<&str>,
    payload: WorkoutBody,
    writer: Writer,
) -> Result<Value, ApiError> {
    let item = item
        .map(|text| id(text).map(|uuid| uuid.to_string()))
        .transpose()?;
    let w = validate_workout(payload)?;
    let owner = owner.to_string();
    let mut tx = pool.begin().await.map_err(database)?;
    let item = write_workout(&mut tx, &owner, item.as_deref(), w, writer).await?;
    crate::plan_match::reconcile(&mut tx, &owner)
        .await
        .map_err(database)?;
    let saved = fetch_workout(&mut tx, &owner, &item)
        .await?
        .ok_or_else(not_found)?;
    tx.commit().await.map_err(database)?;
    Ok(saved)
}

/// The one workout write: creates (`item` None) or updates, enforcing authorship; returns the id.
/// The caller owns the transaction and re-runs plan matching.
async fn write_workout(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    item: Option<&str>,
    w: Workout,
    writer: Writer,
) -> Result<String, ApiError> {
    if let Some(run_type) = &w.run_type_id {
        let owned: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM run_types WHERE id=$1 AND owner_id=$2)",
        )
        .bind(run_type)
        .bind(owner)
        .fetch_one(&mut *conn)
        .await
        .map_err(database)?;
        if !owned {
            return Err(invalid("runTypeId must be one of your Run Types."));
        }
    }
    match item {
        Some(item) => {
            let author: String = sqlx::query_scalar(
                "SELECT author FROM planned_workouts WHERE id=$1 AND owner_id=$2 FOR UPDATE",
            )
            .bind(item)
            .bind(owner)
            .fetch_optional(&mut *conn)
            .await
            .map_err(database)?
            .ok_or_else(not_found)?;
            writer.may_edit(&author)?;
            sqlx::query("UPDATE planned_workouts SET date=$3::date,kind=$4,slot=$5,title=$6,target_duration_seconds=$7,target_distance_meters=$8,intensity=$9,notes=$10,completed_manually=$11,purpose=$12,run_type_id=$13,updated_at=now() WHERE id=$1 AND owner_id=$2")
                .bind(item).bind(owner)
                .bind(w.date).bind(w.kind).bind(w.slot).bind(w.title).bind(w.duration).bind(w.distance)
                .bind(w.intensity).bind(w.notes).bind(w.completed).bind(w.purpose).bind(w.run_type_id)
                .execute(conn).await.map_err(database)?;
            Ok(item.to_owned())
        }
        None => {
            let created = Uuid::now_v7().to_string();
            sqlx::query("INSERT INTO planned_workouts(id,owner_id,date,kind,slot,title,target_duration_seconds,target_distance_meters,intensity,notes,author,completed_manually,purpose,run_type_id) VALUES($1,$2,$3::date,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)")
                .bind(&created).bind(owner)
                .bind(w.date).bind(w.kind).bind(w.slot).bind(w.title).bind(w.duration).bind(w.distance)
                .bind(w.intensity).bind(w.notes).bind(writer.author()).bind(w.completed).bind(w.purpose).bind(w.run_type_id)
                .execute(conn).await.map_err(database)?;
            Ok(created)
        }
    }
}

async fn create_workout(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    payload: Result<Json<WorkoutBody>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let created = save_workout(&state.db, user_id, None, body(payload)?, Writer::Owner).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

async fn update_workout(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(item): Path<String>,
    payload: Result<Json<WorkoutBody>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    save_workout(
        &state.db,
        user_id,
        Some(&item),
        body(payload)?,
        Writer::Owner,
    )
    .await
    .map(Json)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct MatchBody {
    activity_id: Option<String>,
}

/// Manual match: a given activity pins the match, `null` records "no match". Auto never overwrites either.
async fn set_match(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(item): Path<String>,
    payload: Result<Json<MatchBody>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let item = id(&item)?.to_string();
    let activity = body(payload)?
        .activity_id
        .map(|a| id(&a).map(|u| u.to_string()))
        .transpose()?;
    let owner = user_id.to_string();
    let mut tx = state.db.begin().await.map_err(database)?;
    let kind: String = sqlx::query_scalar(
        "SELECT kind FROM planned_workouts WHERE id=$1 AND owner_id=$2 FOR UPDATE",
    )
    .bind(&item)
    .bind(&owner)
    .fetch_optional(&mut *tx)
    .await
    .map_err(database)?
    .ok_or_else(not_found)?;
    if kind != "Run" {
        return Err(invalid("Only Run workouts can match a Run Activity."));
    }
    if let Some(a) = &activity {
        let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM runs_activities r WHERE r.id=$1 AND r.owner_id=$2 AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=r.id))")
            .bind(a).bind(&owner).fetch_one(&mut *tx).await.map_err(database)?;
        if !exists {
            return Err(not_found());
        }
    }
    sqlx::query("UPDATE planned_workouts SET matched_run_activity_id=$3,match_source='Manual',updated_at=now() WHERE id=$1 AND owner_id=$2")
        .bind(&item).bind(&owner).bind(&activity)
        .execute(&mut *tx).await
        .map_err(|e| if e.as_database_error().is_some_and(|d| d.is_unique_violation()) {
            ApiError::new(StatusCode::CONFLICT, "ACTIVITY_ALREADY_MATCHED", "That Run Activity is already matched to another workout.")
        } else { database(e) })?;
    let updated = fetch_workout(&mut tx, &owner, &item)
        .await?
        .ok_or_else(not_found)?;
    tx.commit().await.map_err(database)?;
    Ok(Json(updated))
}

async fn delete_workout(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(item): Path<String>,
) -> Result<StatusCode, ApiError> {
    remove_workout(&state.db, user_id, &item, Writer::Owner).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn remove_workout(
    pool: &sqlx::PgPool,
    owner: Uuid,
    item: &str,
    writer: Writer,
) -> Result<(), ApiError> {
    let mut conn = pool.acquire().await.map_err(database)?;
    delete_from(
        ItemKind::Workout,
        &mut conn,
        &owner.to_string(),
        item,
        writer,
    )
    .await
}

pub async fn remove_phase(
    pool: &sqlx::PgPool,
    owner: Uuid,
    item: &str,
    writer: Writer,
) -> Result<(), ApiError> {
    let mut conn = pool.acquire().await.map_err(database)?;
    delete_from(ItemKind::Phase, &mut conn, &owner.to_string(), item, writer).await
}

/// The AI deletes only what it authored; confirmation never unlocks deleting an owner item.
async fn delete_from(
    kind: ItemKind,
    conn: &mut sqlx::PgConnection,
    owner: &str,
    item: &str,
    writer: Writer,
) -> Result<(), ApiError> {
    let item = id(item)?.to_string();
    let table = kind.table();
    let done = sqlx::query(sqlx::AssertSqlSafe(format!(
        "DELETE FROM {table} WHERE id=$1 AND owner_id=$2 AND ($3 OR author='AI')"
    )))
    .bind(&item)
    .bind(owner)
    .bind(matches!(writer, Writer::Owner))
    .execute(&mut *conn)
    .await
    .map_err(database)?;
    if done.rows_affected() > 0 {
        return Ok(());
    }
    let exists: bool = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT EXISTS(SELECT 1 FROM {table} WHERE id=$1 AND owner_id=$2)"
    )))
    .bind(&item)
    .bind(owner)
    .fetch_one(conn)
    .await
    .map_err(database)?;
    Err(if exists {
        ApiError::new(
            StatusCode::FORBIDDEN,
            "OWNER_ITEM_PROTECTED",
            "This item was written by the owner. The AI may delete only items it created; ask the owner to delete it.",
        )
    } else {
        not_found()
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PhaseBody {
    name: String,
    start_date: String,
    end_date: String,
    notes: Option<String>,
}
struct Phase {
    name: String,
    start: String,
    end: String,
    notes: Option<String>,
}
fn validate_phase(b: PhaseBody) -> Result<Phase, ApiError> {
    let (start, end) = (date(&b.start_date)?, date(&b.end_date)?);
    if start > end {
        return Err(invalid("startDate must not be after endDate."));
    }
    Ok(Phase {
        name: required(
            b.name,
            MAX_NAME_CHARS,
            "name is required, at most 100 characters.",
        )?,
        start: start.to_string(),
        end: end.to_string(),
        notes: text(
            b.notes,
            MAX_NOTES_CHARS,
            "notes is at most 2000 characters.",
        )?,
    })
}

pub async fn save_phase(
    pool: &sqlx::PgPool,
    owner: Uuid,
    item: Option<&str>,
    payload: PhaseBody,
    writer: Writer,
) -> Result<Value, ApiError> {
    let item = item.map(id).transpose()?.map(|uuid| uuid.to_string());
    let p = validate_phase(payload)?;
    let owner = owner.to_string();
    let mut tx = pool.begin().await.map_err(database)?;
    let row = write_phase(&mut tx, &owner, item.as_deref(), p, writer).await?;
    tx.commit().await.map_err(database)?;
    Ok(phase_json(&row))
}

async fn write_phase(
    conn: &mut sqlx::PgConnection,
    owner: &str,
    item: Option<&str>,
    p: Phase,
    writer: Writer,
) -> Result<sqlx::postgres::PgRow, ApiError> {
    if let Some(item) = item {
        let author: String = sqlx::query_scalar(
            "SELECT author FROM training_phases WHERE id=$1 AND owner_id=$2 FOR UPDATE",
        )
        .bind(item)
        .bind(owner)
        .fetch_optional(&mut *conn)
        .await
        .map_err(database)?
        .ok_or_else(not_found)?;
        writer.may_edit(&author)?;
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "UPDATE training_phases SET name=$3,start_date=$4::date,end_date=$5::date,notes=$6,updated_at=now() WHERE id=$1 AND owner_id=$2 RETURNING {PHASE_COLUMNS}"
        )))
        .bind(item).bind(owner)
        .bind(p.name).bind(p.start).bind(p.end).bind(p.notes)
        .fetch_one(conn).await.map_err(database)
    } else {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "INSERT INTO training_phases(id,owner_id,name,start_date,end_date,notes,author) VALUES($1,$2,$3,$4::date,$5::date,$6,$7) RETURNING {PHASE_COLUMNS}"
        )))
        .bind(Uuid::now_v7().to_string()).bind(owner)
        .bind(p.name).bind(p.start).bind(p.end).bind(p.notes).bind(writer.author())
        .fetch_one(conn).await.map_err(database)
    }
}

async fn create_phase(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    payload: Result<Json<PhaseBody>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let created = save_phase(&state.db, user_id, None, body(payload)?, Writer::Owner).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

async fn update_phase(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(item): Path<String>,
    payload: Result<Json<PhaseBody>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    save_phase(
        &state.db,
        user_id,
        Some(&item),
        body(payload)?,
        Writer::Owner,
    )
    .await
    .map(Json)
}

async fn delete_phase(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(item): Path<String>,
) -> Result<StatusCode, ApiError> {
    remove_phase(&state.db, user_id, &item, Writer::Owner).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// One plan change inside `apply_plan_ops`. Creating has no `item`; `ref_key` names the created item
/// for later operations. An `item` is an item id, or the `ref_key` of an earlier create in the batch.
pub enum PlanOp {
    Workout {
        item: Option<String>,
        ref_key: Option<String>,
        body: WorkoutBody,
        /// Run Type by name (any case); replaces `body.run_type_id` when set.
        run_type: Option<String>,
        writer: Writer,
    },
    Phase {
        item: Option<String>,
        ref_key: Option<String>,
        body: PhaseBody,
        writer: Writer,
    },
    DeleteWorkout {
        item: String,
    },
    DeletePhase {
        item: String,
    },
    /// Create (no `item`: reuse the Run Type of that name if there is one) or rename the one with id `item`.
    RunType {
        item: Option<String>,
        name: String,
        pattern: Option<String>,
        color: Option<String>,
    },
    /// `item` is a Run Type id or name.
    DeleteRunType {
        item: String,
    },
}

enum Target {
    New,
    Id(String),
    Ref(String),
}

enum Step {
    Workout {
        target: Target,
        ref_key: Option<String>,
        w: Workout,
        run_type: Option<String>,
        writer: Writer,
    },
    Phase {
        target: Target,
        ref_key: Option<String>,
        p: Phase,
        writer: Writer,
    },
    Delete {
        kind: ItemKind,
        target: Target,
    },
    RunType {
        item: Option<String>,
        name: String,
        pattern: Option<String>,
        color: Option<String>,
    },
    DeleteRunType {
        item: String,
    },
}

pub enum BatchError {
    /// Nothing was saved; every failing operation with its index and reason.
    Rejected(Vec<(usize, String)>),
    Failed(ApiError),
}

/// The `CODE: message` text the MCP tools and batch reports give for an error.
pub fn error_text(error: ApiError) -> String {
    format!("{}: {}", error.code(), error.message())
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ItemKind {
    Workout,
    Phase,
}
impl ItemKind {
    fn table(self) -> &'static str {
        match self {
            ItemKind::Workout => "planned_workouts",
            ItemKind::Phase => "training_phases",
        }
    }
    fn label(self) -> &'static str {
        match self {
            ItemKind::Workout => "workout",
            ItemKind::Phase => "phase",
        }
    }
}

/// Refs created so far in the batch (with their kind) and every ref the batch ever creates.
struct Refs {
    defined: std::collections::HashMap<String, ItemKind>,
    all: std::collections::HashSet<String>,
}
impl Refs {
    fn of(ops: &[Result<PlanOp, String>]) -> Refs {
        Refs {
            defined: Default::default(),
            all: ops
                .iter()
                .flatten()
                .filter_map(|op| match op {
                    PlanOp::Workout { ref_key, .. } | PlanOp::Phase { ref_key, .. } => {
                        ref_key.clone()
                    }
                    _ => None,
                })
                .collect(),
        }
    }
    fn define(&mut self, key: &str, kind: ItemKind) -> Result<(), String> {
        if key.is_empty() || key.chars().count() > MAX_REF_CHARS || Uuid::parse_str(key).is_ok() {
            return Err("ref must be 1-100 characters and not look like an id.".into());
        }
        match self.defined.insert(key.to_owned(), kind) {
            None => Ok(()),
            Some(_) => Err(format!("ref {key:?} is used by more than one operation.")),
        }
    }
    fn resolve(&self, text: &str, kind: ItemKind) -> Result<Target, String> {
        if let Ok(uuid) = Uuid::parse_str(text) {
            return Ok(Target::Id(uuid.to_string()));
        }
        match self.defined.get(text) {
            Some(found) if *found == kind => Ok(Target::Ref(text.to_owned())),
            Some(found) => Err(format!(
                "ref {text:?} is a {}, not a {}.",
                found.label(),
                kind.label()
            )),
            None if self.all.contains(text) => Err(format!(
                "ref {text:?} is created by a later operation; create it first."
            )),
            None => Err(format!(
                "{text:?} is neither an item id nor a ref created earlier in this batch."
            )),
        }
    }
    /// Where an upsert writes: an existing item (id or ref), or a new one that may be named by a ref.
    fn upsert_target(
        &mut self,
        item: Option<String>,
        ref_key: &Option<String>,
        kind: ItemKind,
    ) -> Result<Target, String> {
        match (item, ref_key) {
            (Some(_), Some(_)) => {
                Err("ref is only for creating an item; use id to update it.".into())
            }
            (Some(item), None) => self.resolve(&item, kind),
            (None, Some(key)) => self.define(key, kind).map(|()| Target::New),
            (None, None) => Ok(Target::New),
        }
    }
}

fn check_op(op: PlanOp, refs: &mut Refs) -> Result<Step, String> {
    Ok(match op {
        PlanOp::Workout {
            item,
            ref_key,
            body,
            run_type,
            writer,
        } => Step::Workout {
            target: refs.upsert_target(item, &ref_key, ItemKind::Workout)?,
            w: validate_workout(body).map_err(error_text)?,
            ref_key,
            run_type,
            writer,
        },
        PlanOp::Phase {
            item,
            ref_key,
            body,
            writer,
        } => Step::Phase {
            target: refs.upsert_target(item, &ref_key, ItemKind::Phase)?,
            p: validate_phase(body).map_err(error_text)?,
            ref_key,
            writer,
        },
        PlanOp::DeleteWorkout { item } => Step::Delete {
            kind: ItemKind::Workout,
            target: refs.resolve(&item, ItemKind::Workout)?,
        },
        PlanOp::DeletePhase { item } => Step::Delete {
            kind: ItemKind::Phase,
            target: refs.resolve(&item, ItemKind::Phase)?,
        },
        PlanOp::RunType {
            item,
            name,
            pattern,
            color,
        } => {
            let (pattern, color) = run_types::clean_style(pattern, color).map_err(error_text)?;
            Step::RunType {
                item,
                name: run_types::clean_name(&name).map_err(error_text)?,
                pattern,
                color,
            }
        }
        PlanOp::DeleteRunType { item } => Step::DeleteRunType { item },
    })
}

#[derive(Clone, Copy)]
enum Change {
    Created,
    Updated,
    Deleted,
}

/// Applies the operations all-or-nothing in one transaction. Operations that already failed to parse
/// arrive as `Err` and are reported with the rest. Every operation runs through the same validators
/// and authorship rules as the single-item tools, and any failure rolls everything back.
pub async fn apply_plan_ops(
    pool: &sqlx::PgPool,
    owner: Uuid,
    ops: Vec<Result<PlanOp, String>>,
) -> Result<Value, BatchError> {
    let mut refs = Refs::of(&ops);
    let mut failures: Vec<(usize, String)> = Vec::new();
    let mut steps = Vec::new();
    for (index, op) in ops.into_iter().enumerate() {
        match op.and_then(|op| check_op(op, &mut refs)) {
            Ok(step) => steps.push((index, step)),
            Err(why) => failures.push((index, why)),
        }
    }
    let owner = owner.to_string();
    let mut tx = pool
        .begin()
        .await
        .map_err(|e| BatchError::Failed(database(e)))?;
    let [mut created, mut updated, mut deleted] = [(); 3].map(|()| Vec::new());
    let mut ids = serde_json::Map::new();
    let mut workouts_written = false;
    // Run Types as the batch sees them, so a workout can name one created earlier in the same batch.
    let mut types: Vec<run_types::RunType> = if steps.iter().any(|(_, step)| {
        matches!(
            step,
            Step::RunType { .. }
                | Step::DeleteRunType { .. }
                | Step::Workout {
                    run_type: Some(_),
                    ..
                }
        )
    }) {
        run_types::list_in(&mut tx, &owner)
            .await
            .map_err(BatchError::Failed)?
    } else {
        Vec::new()
    };
    for (index, step) in steps {
        let (change, ref_key, kind, outcome) = match step {
            Step::Workout {
                target,
                ref_key,
                mut w,
                run_type,
                writer,
            } => {
                if let Some(name) = run_type {
                    match run_types::find_by_name(&types, &name) {
                        Ok(found) => w.run_type_id = Some(found.id.clone()),
                        Err(reason) => {
                            failures.push((index, reason));
                            continue;
                        }
                    }
                }
                workouts_written = true;
                let (change, item) = match item_of(&target, &ids) {
                    Slot::New => (Change::Created, None),
                    Slot::Existing(id) => (Change::Updated, Some(id)),
                    Slot::Unresolved => continue,
                };
                let outcome = write_workout(&mut tx, &owner, item.as_deref(), w, writer).await;
                (change, ref_key, "workout", outcome)
            }
            Step::Phase {
                target,
                ref_key,
                p,
                writer,
            } => {
                let (change, item) = match item_of(&target, &ids) {
                    Slot::New => (Change::Created, None),
                    Slot::Existing(id) => (Change::Updated, Some(id)),
                    Slot::Unresolved => continue,
                };
                let outcome = write_phase(&mut tx, &owner, item.as_deref(), p, writer)
                    .await
                    .map(|row| row.get::<String, _>("id"));
                (change, ref_key, "phase", outcome)
            }
            Step::Delete { kind, target } => {
                let Slot::Existing(item) = item_of(&target, &ids) else {
                    continue;
                };
                let writer = Writer::Ai {
                    user_confirmed: false,
                };
                let outcome = delete_from(kind, &mut tx, &owner, &item, writer)
                    .await
                    .map(|()| item);
                (Change::Deleted, None, kind.label(), outcome)
            }
            Step::RunType {
                item,
                name,
                pattern,
                color,
            } => {
                let existing = match &item {
                    Some(id) => types.iter().position(|t| t.id == *id),
                    None => types
                        .iter()
                        .position(|t| t.name.to_lowercase() == name.to_lowercase()),
                };
                let outcome = match (&item, existing) {
                    (Some(_), None) => Err(not_found()),
                    // Same name, no id: the name stays as the runner cased it; only a given style is written.
                    (None, Some(at)) => {
                        let id = types[at].id.clone();
                        if pattern.is_some() || color.is_some() {
                            run_types::update_in(
                                &mut tx,
                                &owner,
                                &id,
                                None,
                                pattern.as_deref(),
                                color.as_deref(),
                            )
                            .await
                        } else {
                            Ok(json!({"id": id}))
                        }
                    }
                    (Some(_), Some(at)) => {
                        run_types::update_in(
                            &mut tx,
                            &owner,
                            &types[at].id.clone(),
                            Some(&name),
                            pattern.as_deref(),
                            color.as_deref(),
                        )
                        .await
                    }
                    (None, None) => {
                        run_types::create_in(
                            &mut tx,
                            &owner,
                            &name,
                            pattern.as_deref(),
                            color.as_deref(),
                        )
                        .await
                    }
                };
                let change = if existing.is_some() {
                    Change::Updated
                } else {
                    Change::Created
                };
                let outcome = outcome.map(|t| {
                    let id = t["id"].as_str().unwrap_or_default().to_owned();
                    let text = |key: &str| t[key].as_str().map(str::to_owned);
                    match (&item, existing) {
                        (Some(_), Some(at)) => types[at].name = name.clone(),
                        (None, None) => types.push(run_types::RunType {
                            id: id.clone(),
                            name: name.clone(),
                            position: 0,
                            pattern: text("pattern").unwrap_or_default(),
                            color: text("color").unwrap_or_default(),
                        }),
                        _ => {}
                    }
                    id
                });
                (change, None, "runType", outcome)
            }
            Step::DeleteRunType { item } => {
                let at = types
                    .iter()
                    .position(|t| t.id == item || t.name.to_lowercase() == item.to_lowercase());
                let outcome = match at {
                    None => Err(not_found()),
                    Some(at) => {
                        let id = types[at].id.clone();
                        run_types::delete_in(&mut tx, &owner, &id).await.map(|()| {
                            types.remove(at);
                            id
                        })
                    }
                };
                (Change::Deleted, None, "runType", outcome)
            }
        };
        match outcome {
            Ok(id) => {
                let mut entry = json!({"index": index, "kind": kind, "id": id});
                if let Some(key) = ref_key {
                    entry["ref"] = json!(key);
                    ids.insert(key, json!(id));
                }
                match change {
                    Change::Created => &mut created,
                    Change::Updated => &mut updated,
                    Change::Deleted => &mut deleted,
                }
                .push(entry);
            }
            // A broken statement aborts the transaction, so later operations cannot be judged;
            // anything else is a rejected operation, collected so the caller sees every one.
            Err(error) if error.is_database_error() => {
                return Err(BatchError::Failed(error));
            }
            Err(error) => failures.push((index, error_text(error))),
        }
    }
    if !failures.is_empty() {
        failures.sort_by_key(|(index, _)| *index);
        return Err(BatchError::Rejected(failures));
    }
    if workouts_written {
        crate::plan_match::reconcile(&mut tx, &owner)
            .await
            .map_err(|e| BatchError::Failed(database(e)))?;
    }
    tx.commit()
        .await
        .map_err(|e| BatchError::Failed(database(e)))?;
    Ok(json!({"created": created, "updated": updated, "deleted": deleted, "refs": ids}))
}

/// Where an operation writes. `Unresolved` means its ref was never created, which the creating
/// operation's own failure already reports.
enum Slot {
    New,
    Existing(String),
    Unresolved,
}

fn item_of(target: &Target, ids: &serde_json::Map<String, Value>) -> Slot {
    match target {
        Target::New => Slot::New,
        Target::Id(id) => Slot::Existing(id.clone()),
        Target::Ref(key) => match ids.get(key).and_then(Value::as_str) {
            Some(id) => Slot::Existing(id.to_owned()),
            None => Slot::Unresolved,
        },
    }
}
