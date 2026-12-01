use crate::{
    app::AppState,
    auth::AuthenticatedUser,
    error::ApiError,
    routes::runs::load_archive,
    runs::{
        field_test::{self, Preview, Status},
        field_test_current::{self, Selection},
    },
};
use axum::{
    Json, Router,
    extract::{State, rejection::JsonRejection},
    http::StatusCode,
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/lt/preview", post(preview))
        .route("/api/v2/lt/tests", get(tests).post(save))
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Input {
    activity_id: String,
    /// Keeps a result that needs confirmation; the saved result carries a permanent note.
    #[serde(default)]
    confirm: bool,
    /// Test start, in minutes of the run, when the laps do not show it.
    window_start_minute: Option<f64>,
}

fn database(_: sqlx::Error) -> ApiError {
    ApiError::database_error()
}

const INVALID_REQUEST: &str = "Provide activityId and optionally confirm and windowStartMinute (a minute of the run, 0 or more).";

fn invalid() -> ApiError {
    ApiError::new(
        StatusCode::BAD_REQUEST,
        "INVALID_LT_REQUEST",
        INVALID_REQUEST,
    )
}

/// Test start in seconds from the optional minute of the run; shared with the MCP tool.
pub fn window_start(minute: Option<f64>) -> Result<Option<f64>, ApiError> {
    if minute.is_some_and(|m| !m.is_finite() || m < 0.0) {
        return Err(invalid());
    }
    Ok(minute.map(|m| m * 60.0))
}

fn input(input: Result<Json<Input>, JsonRejection>) -> Result<(Uuid, bool, Option<f64>), ApiError> {
    let Json(input) = input.map_err(|_| invalid())?;
    let start_seconds = window_start(input.window_start_minute)?;
    let activity = Uuid::parse_str(&input.activity_id).map_err(|_| ApiError::not_found())?;
    Ok((activity, input.confirm, start_seconds))
}

/// Computes the preview from the run's pinned Normalized Data; returns it with the run's start time.
async fn compute(
    state: &AppState,
    owner: Uuid,
    activity: Uuid,
    start_seconds: Option<f64>,
) -> Result<(String, Preview), ApiError> {
    let row = sqlx::query(
        "SELECT start_time,current_manifest_id FROM runs_activities WHERE owner_id=$1 AND id=$2",
    )
    .bind(owner.to_string())
    .bind(activity.to_string())
    .fetch_optional(&state.db)
    .await
    .map_err(database)?
    .ok_or_else(ApiError::not_found)?;
    let manifest: Option<String> = row.try_get("current_manifest_id").map_err(database)?;
    let manifest = manifest.ok_or_else(|| {
        ApiError::new(
            StatusCode::CONFLICT,
            "RUN_NOT_READY",
            "This run is still being processed.",
        )
    })?;
    let archive = load_archive(&state.db, owner, activity, &manifest).await?;
    let preview = tokio::task::spawn_blocking(move || field_test::preview(&archive, start_seconds))
        .await
        .map_err(|_| ApiError::processing_error())?
        .map_err(|_| ApiError::processing_error())?;
    Ok((row.try_get("start_time").map_err(database)?, preview))
}

async fn preview(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    body: Result<Json<Input>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let (activity, _, start_seconds) = input(body)?;
    Ok(Json(
        preview_run(&state, user_id, activity, start_seconds).await?,
    ))
}

/// What the preview endpoint returns; the MCP tool reads the same.
pub async fn preview_run(
    state: &AppState,
    owner: Uuid,
    activity: Uuid,
    start_seconds: Option<f64>,
) -> Result<Value, ApiError> {
    let (tested_at, preview) = compute(state, owner, activity, start_seconds).await?;
    Ok(json!({"activityId":activity,"testedAt":tested_at,"preview":preview}))
}

async fn save(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    body: Result<Json<Input>, JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let (activity, confirm, start_seconds) = input(body)?;
    let saved = save_run(&state, user_id, activity, start_seconds, confirm).await?;
    Ok((StatusCode::CREATED, Json(saved)))
}

/// Saves the run's test (the web's save and the MCP `set_lt_test_run`) and returns `{test,current}`.
pub async fn save_run(
    state: &AppState,
    user_id: Uuid,
    activity: Uuid,
    start_seconds: Option<f64>,
    confirm: bool,
) -> Result<Value, ApiError> {
    let (_, preview) = compute(state, user_id, activity, start_seconds).await?;
    let confirmed = match preview.status {
        Status::Unusable => {
            return Err(ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                "LT_TEST_UNUSABLE",
                "This run has no usable Field-test Threshold.",
            ));
        }
        Status::NeedsConfirmation if !confirm => {
            return Err(ApiError::new(
                StatusCode::CONFLICT,
                "LT_TEST_NEEDS_CONFIRMATION",
                "This result needs confirmation before it is saved.",
            ));
        }
        status => status == Status::NeedsConfirmation,
    };
    let window = preview.window.ok_or_else(ApiError::processing_error)?;
    sqlx::query("INSERT INTO lt_field_tests(id,owner_id,activity_id,window_method,window_start_seconds,window_end_seconds,lthr_bpm,lt_pace_seconds_per_km,moving_seconds,status,checks,confirmed,note) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::text::jsonb,$12,$13) ON CONFLICT(owner_id,activity_id) DO UPDATE SET window_method=$4,window_start_seconds=$5,window_end_seconds=$6,lthr_bpm=$7,lt_pace_seconds_per_km=$8,moving_seconds=$9,status=$10,checks=$11::text::jsonb,confirmed=$12,note=$13,created_at=now()")
        .bind(Uuid::new_v4().to_string())
        .bind(user_id.to_string())
        .bind(activity.to_string())
        .bind(window.method.as_str())
        .bind(window.start_seconds)
        .bind(window.end_seconds)
        .bind(preview.lthr_bpm)
        .bind(preview.lt_pace_seconds_per_km)
        .bind(preview.moving_seconds)
        .bind(preview.status.as_str())
        .bind(json!(preview.checks).to_string())
        .bind(confirmed)
        .bind(preview.note(confirmed))
        .execute(&state.db)
        .await
        .map_err(database)?;
    // A new test is the latest value again.
    field_test_current::set(&state.db, user_id, Selection::Latest)
        .await
        .map_err(|_| ApiError::database_error())?;
    let (current, _) = field_test_current::current(&state.db, user_id)
        .await
        .map_err(database)?;
    let test = list(state, user_id)
        .await?
        .into_iter()
        .find(|test| test["activityId"] == json!(activity))
        .ok_or_else(ApiError::database_error)?;
    Ok(json!({"test":test,"current":current}))
}

/// Latest test first: by run date, then by when it was saved.
async fn list(state: &AppState, owner: Uuid) -> Result<Vec<Value>, ApiError> {
    let rows = sqlx::query("SELECT t.id,t.activity_id,a.start_time,t.window_method,t.window_start_seconds,t.window_end_seconds,t.lthr_bpm,t.lt_pace_seconds_per_km,t.moving_seconds,t.status,t.checks::text AS checks,t.note,t.confirmed FROM lt_field_tests t JOIN runs_activities a ON a.id=t.activity_id AND a.owner_id=t.owner_id WHERE t.owner_id=$1 ORDER BY a.start_order DESC,t.created_at DESC,t.id")
        .bind(owner.to_string())
        .fetch_all(&state.db)
        .await
        .map_err(database)?;
    // Numbers are read as f64, not through jsonb, so 165 stays 165.0 like the preview and the current value.
    rows.iter()
        .map(|row| -> Result<Value, sqlx::Error> {
            let checks: String = row.try_get("checks")?;
            Ok(json!({"id":row.try_get::<String,_>("id")?,"activityId":row.try_get::<String,_>("activity_id")?,"testedAt":row.try_get::<String,_>("start_time")?,
                "window":{"method":row.try_get::<String,_>("window_method")?,"startSeconds":row.try_get::<f64,_>("window_start_seconds")?,"endSeconds":row.try_get::<f64,_>("window_end_seconds")?},
                "lthrBpm":row.try_get::<Option<f64>,_>("lthr_bpm")?,"ltPaceSecondsPerKm":row.try_get::<Option<f64>,_>("lt_pace_seconds_per_km")?,
                "movingSeconds":row.try_get::<f64,_>("moving_seconds")?,"status":row.try_get::<String,_>("status")?,
                "checks":serde_json::from_str::<Value>(&checks).map_err(|e| sqlx::Error::Decode(Box::new(e)))?,
                "note":row.try_get::<Option<String>,_>("note")?,"confirmed":row.try_get::<bool,_>("confirmed")?}))
        })
        .collect::<Result<Vec<_>, _>>()
        .map_err(database)
}

async fn tests(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    Ok(Json(json!({"items":list(&state, user_id).await?})))
}
