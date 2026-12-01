use crate::{
    app::AppState,
    auth::AuthenticatedUser,
    error::ApiError,
    runs::field_test_current::{self, Selection, SetError},
};
use axum::{
    Json, Router,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    routing::{delete, get},
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/lt/current", get(show).put(choose))
        .route("/api/v2/lt/tests/{activity_id}", delete(remove))
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "kebab-case")]
enum Choice {
    Latest,
    Average,
    Manual,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Input {
    source: Choice,
    lthr_bpm: Option<f64>,
    lt_pace_seconds_per_km: Option<f64>,
    reason: Option<String>,
}

async fn body(state: &AppState, owner: Uuid) -> Result<Json<Value>, ApiError> {
    let (current, average) = field_test_current::current(&state.db, owner)
        .await
        .map_err(|_| ApiError::database_error())?;
    Ok(Json(json!({"current":current,"average":average})))
}

async fn show(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    body(&state, user_id).await
}

async fn choose(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    input: Result<Json<Input>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let Json(input) = input.map_err(|_| invalid())?;
    let selection = match input.source {
        Choice::Latest => Selection::Latest,
        Choice::Average => Selection::Average,
        Choice::Manual => Selection::Manual {
            lthr_bpm: input.lthr_bpm,
            lt_pace_seconds_per_km: input.lt_pace_seconds_per_km,
            reason: input.reason,
        },
    };
    field_test_current::set(&state.db, user_id, selection)
        .await
        .map_err(|error| match error {
            SetError::NoAverage => ApiError::new(
                StatusCode::CONFLICT,
                "LT_NO_AVERAGE",
                "Two tests no more than 14 days apart are needed for an average.",
            ),
            SetError::Invalid => invalid(),
            SetError::Database(_) => ApiError::database_error(),
        })?;
    body(&state, user_id).await
}

fn invalid() -> ApiError {
    ApiError::new(
        StatusCode::BAD_REQUEST,
        "INVALID_LT_CURRENT",
        "Provide a source and values within a realistic range.",
    )
}

async fn remove(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(activity_id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let activity = Uuid::parse_str(&activity_id).map_err(|_| ApiError::not_found())?;
    let deleted = sqlx::query("DELETE FROM lt_field_tests WHERE owner_id=$1 AND activity_id=$2")
        .bind(user_id.to_string())
        .bind(activity.to_string())
        .execute(&state.db)
        .await
        .map_err(|_| ApiError::database_error())?;
    if deleted.rows_affected() == 0 {
        return Err(ApiError::not_found());
    }
    Ok(StatusCode::NO_CONTENT)
}
