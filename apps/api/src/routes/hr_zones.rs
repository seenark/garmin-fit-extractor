use crate::{
    app::AppState,
    auth::AuthenticatedUser,
    error::ApiError,
    runs::{
        analysis::valid_hr_edges,
        zones::{Choice, choice, current_lthr, lthr_edges, resolve, user_edges},
    },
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
        .route(
            "/api/v2/settings/hr-zone-source",
            get(read_source).put(write_source),
        )
        .route("/api/v2/lt/zone-time", get(zone_time))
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
            store_source(&state.db, &owner, "custom").await?;
        }
        None => {
            sqlx::query("DELETE FROM user_hr_zones WHERE owner_id=$1")
                .bind(&owner)
                .execute(&state.db)
                .await
                .map_err(database)?;
            sqlx::query("DELETE FROM user_hr_zone_source WHERE owner_id=$1 AND source='custom'")
                .bind(&owner)
                .execute(&state.db)
                .await
                .map_err(database)?;
        }
    }
    Ok(Json(json!({"boundariesBpm":boundaries_bpm})))
}

async fn store_source(pool: &sqlx::PgPool, owner: &str, source: &str) -> Result<(), ApiError> {
    sqlx::query("INSERT INTO user_hr_zone_source(owner_id,source) VALUES($1,$2) ON CONFLICT(owner_id) DO UPDATE SET source=$2,updated_at=now()")
        .bind(owner).bind(source).execute(pool).await.map_err(database)?;
    Ok(())
}

async fn source_view(state: &AppState, owner: &str) -> Result<Json<Value>, ApiError> {
    let source = match choice(&state.db, owner).await? {
        Choice::Device => "device",
        Choice::Custom(_) => "custom",
        Choice::Lthr(_) => "lthr",
    };
    let lthr = current_lthr(&state.db, owner).await?;
    Ok(Json(json!({"source":source,"lthrBpm":lthr})))
}

async fn read_source(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    source_view(&state, &user_id.to_string()).await
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Source {
    Device,
    Custom,
    Lthr,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SourceInput {
    source: Source,
}

async fn write_source(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    input: Result<Json<SourceInput>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let Json(SourceInput { source }) = input.map_err(|_| {
        ApiError::new(
            StatusCode::BAD_REQUEST,
            "INVALID_HR_ZONE_SOURCE",
            "Choose device, custom or lthr.",
        )
    })?;
    let owner = user_id.to_string();
    let unavailable = |code, message| ApiError::new(StatusCode::CONFLICT, code, message);
    let name = match source {
        Source::Device => "device",
        Source::Custom => {
            if user_edges(&state.db, &owner).await?.is_none() {
                return Err(unavailable(
                    "CUSTOM_ZONES_UNAVAILABLE",
                    "Save custom HR zone edges first.",
                ));
            }
            "custom"
        }
        Source::Lthr => {
            if current_lthr(&state.db, &owner).await?.is_none() {
                return Err(unavailable(
                    "LTHR_UNAVAILABLE",
                    "There is no current Field-test Threshold LTHR.",
                ));
            }
            "lthr"
        }
    };
    store_source(&state.db, &owner, name).await?;
    source_view(&state, &owner).await
}

const ZONE_TIME_DAYS: i64 = 28;

/// Seconds per LTHR zone summed over the user's ready runs of the last 28 days. Totals only.
async fn zone_time(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    let owner = user_id.to_string();
    let lthr = current_lthr(&state.db, &owner).await?.ok_or_else(|| {
        ApiError::new(
            StatusCode::CONFLICT,
            "LTHR_UNAVAILABLE",
            "There is no current Field-test Threshold LTHR.",
        )
    })?;
    let payloads: Vec<String> = sqlx::query_scalar("SELECT z.payload::text FROM runs_activities a JOIN runs_manifests m ON m.id=a.current_manifest_id AND m.owner_id=a.owner_id JOIN runs_revisions z ON z.id=m.analysis_revision_id WHERE a.owner_id=$1 AND a.processing_status='ready' AND a.start_order>=now()-make_interval(days=>$2::int)")
        .bind(&owner).bind(ZONE_TIME_DAYS as i32).fetch_all(&state.db).await.map_err(database)?;
    let edges = lthr_edges(lthr);
    let mut zones: Vec<Value> = (0..=edges.len())
        .map(|i| json!({"zone":i+1,"lowerBpm":i.checked_sub(1).map(|j| edges[j]),"upperBpmExclusive":edges.get(i),"seconds":0.0}))
        .collect();
    let mut runs = 0;
    for payload in payloads {
        let analysis: Value =
            serde_json::from_str(&payload).map_err(|_| ApiError::database_error())?;
        let zones_of_run = resolve(Choice::Lthr(edges.clone()), &analysis);
        let Some(buckets) = zones_of_run["buckets"].as_array() else {
            continue;
        };
        runs += 1;
        for (zone, bucket) in zones.iter_mut().zip(buckets) {
            zone["seconds"] = json!(
                zone["seconds"].as_f64().unwrap_or(0.0) + bucket["seconds"].as_f64().unwrap_or(0.0)
            );
        }
    }
    Ok(Json(
        json!({"lthrBpm":lthr,"windowDays":ZONE_TIME_DAYS,"runCount":runs,"zones":zones}),
    ))
}
