use crate::{
    app::AppState, auth::AuthenticatedUser, error::ApiError, runs::analysis::valid_hr_edges,
};
use axum::{
    Json, Router,
    extract::{State, rejection::JsonRejection},
    http::StatusCode,
    routing::get,
};
use serde::Deserialize;
use serde_json::{Value, json};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/settings/hr-zones", get(read).put(write))
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Input {
    boundaries_bpm: Option<Vec<i64>>,
}

fn database(_: sqlx::Error) -> ApiError {
    ApiError::database_error()
}

pub async fn user_edges(pool: &sqlx::PgPool, owner: &str) -> Result<Option<Vec<i64>>, ApiError> {
    let edges: Option<Vec<i32>> =
        sqlx::query_scalar("SELECT boundaries_bpm FROM user_hr_zones WHERE owner_id=$1")
            .bind(owner)
            .fetch_optional(pool)
            .await
            .map_err(database)?;
    Ok(edges.map(|edges| edges.into_iter().map(i64::from).collect()))
}

async fn read(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    let edges = user_edges(&state.db, &user_id.to_string()).await?;
    Ok(Json(json!({"boundariesBpm":edges})))
}

/// `boundariesBpm: null` clears the override.
async fn write(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    input: Result<Json<Input>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let invalid = || {
        ApiError::new(
            StatusCode::BAD_REQUEST,
            "INVALID_HR_ZONES",
            "HR zone edges must be 2-8 ascending whole bpm values between 30 and 240.",
        )
    };
    let Json(Input { boundaries_bpm }) = input.map_err(|_| invalid())?;
    let owner = user_id.to_string();
    match &boundaries_bpm {
        Some(edges) if !valid_hr_edges(edges) => return Err(invalid()),
        Some(edges) => {
            let edges: Vec<i32> = edges.iter().map(|e| *e as i32).collect();
            sqlx::query("INSERT INTO user_hr_zones(owner_id,boundaries_bpm) VALUES($1,$2) ON CONFLICT(owner_id) DO UPDATE SET boundaries_bpm=$2,updated_at=now()")
                .bind(&owner).bind(&edges).execute(&state.db).await.map_err(database)?;
        }
        None => {
            sqlx::query("DELETE FROM user_hr_zones WHERE owner_id=$1")
                .bind(&owner)
                .execute(&state.db)
                .await
                .map_err(database)?;
        }
    }
    Ok(Json(json!({"boundariesBpm":boundaries_bpm})))
}

/// Run-detail `hrZones`. User edges win over device edges; with neither, the source is
/// `unknown` and no numbers are invented. Seconds are a Derived Analysis of the records.
pub fn resolve(user: Option<Vec<i64>>, analysis: &Value) -> Value {
    let zones = &analysis["heartRateZones"];
    let device = &zones["device"];
    let device_edges: Option<Vec<i64>> = device["boundariesBpm"]
        .as_array()
        .map(|edges| edges.iter().filter_map(Value::as_i64).collect());
    let (source, edges) = match (user, device_edges) {
        (Some(edges), _) => ("user", edges),
        (None, Some(edges)) => ("device", edges),
        (None, None) => return json!({"source":"unknown","boundariesBpm":null,"buckets":null}),
    };
    let histogram: Option<Vec<(i64, f64)>> = zones["secondsAtBpm"].as_array().map(|rows| {
        rows.iter()
            .filter_map(|r| Some((r[0].as_i64()?, r[1].as_f64()?)))
            .collect()
    });
    let device_seconds = (source == "device")
        .then(|| device["secondsPerBucket"].as_array())
        .flatten();
    let buckets: Vec<Value> = (0..=edges.len())
        .map(|i| {
            let lower = i.checked_sub(1).map(|j| edges[j]);
            let upper = edges.get(i).copied();
            let seconds = histogram.as_ref().map(|rows| {
                rows.iter()
                    .filter(|(bpm, _)| {
                        lower.is_none_or(|l| *bpm >= l) && upper.is_none_or(|u| *bpm < u)
                    })
                    .map(|(_, s)| s)
                    .fold(0.0, |total, s| total + s)
            });
            json!({"index":i,"lowerBpm":lower,"upperBpmExclusive":upper,"seconds":seconds,
                "deviceSeconds":device_seconds.and_then(|d| d.get(i)?.as_f64())})
        })
        .collect();
    json!({"source":source,"boundariesBpm":edges,"buckets":buckets,"basis":"derivedFromRecords"})
}
