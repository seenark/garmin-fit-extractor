//! `GET /api/v2/runs/summary`: one row per ready Run Activity (and legacy summary) in an inclusive
//! local-date range, for the Summary Card. Elevation, Route Shape and the map frame are read from the
//! projection stored at processing time (`runs_activities.summary_projection`), so no archive is decoded here.
use crate::{
    app::{AppState, MapTiles},
    auth::AuthenticatedUser,
    error::ApiError,
};
use axum::{
    Extension, Json,
    extract::{Query, State},
    http::StatusCode,
};
use chrono::NaiveDate;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;

/// Longest Summary Range, in days, counting both ends.
const MAX_DAYS: i64 = 366;

#[derive(Deserialize)]
pub struct Range {
    from: Option<String>,
    to: Option<String>,
}

fn invalid(message: &'static str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, "INVALID_SUMMARY_RANGE", message)
}
fn database(_: sqlx::Error) -> ApiError {
    ApiError::database_error()
}

fn date(text: Option<&str>) -> Result<NaiveDate, ApiError> {
    text.and_then(|text| NaiveDate::parse_from_str(text, "%Y-%m-%d").ok())
        .ok_or_else(|| invalid("from and to must be valid YYYY-MM-DD dates."))
}

const SELECT: &str = "SELECT id,day::text AS day,legacy,summary::text AS summary,projection::text AS projection FROM (\
    SELECT a.id,a.local_date AS day,a.start_order,false AS legacy,a.summary,a.summary_projection AS projection FROM runs_activities a \
    WHERE a.owner_id=$1 AND a.processing_status='ready' AND a.current_manifest_id IS NOT NULL AND a.local_date BETWEEN $2::date AND $3::date \
    AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=a.id) \
    UNION ALL \
    SELECT l.id,(l.start_order AT TIME ZONE 'UTC')::date,l.start_order,true,l.summary,NULL::jsonb FROM runs_legacy_summaries l \
    WHERE l.owner_id=$1 AND l.processing_status='ready' AND (l.start_order AT TIME ZONE 'UTC')::date BETWEEN $2::date AND $3::date\
) rows ORDER BY day,start_order,id";

pub async fn summary(
    State(state): State<AppState>,
    Extension(MapTiles(tiles)): Extension<MapTiles>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Query(range): Query<Range>,
) -> Result<Json<Value>, ApiError> {
    let (from, to) = (date(range.from.as_deref())?, date(range.to.as_deref())?);
    if to < from {
        return Err(invalid("to must not be before from."));
    }
    if (to - from).num_days() + 1 > MAX_DAYS {
        return Err(invalid("The range must not exceed 366 days."));
    }
    let owner = user_id.to_string();
    let rows = sqlx::query(SELECT)
        .bind(&owner)
        .bind(from.to_string())
        .bind(to.to_string())
        .fetch_all(&state.db)
        .await
        .map_err(database)?;
    let ids: Vec<String> = rows
        .iter()
        .filter(|row| !row.get::<bool, _>("legacy"))
        .map(|row| row.get("id"))
        .collect();
    let mut types = super::activity_run_type::effective_for(&state.db, &owner, &ids).await?;
    let tiles_ready = tiles.is_some_and(|path| path.is_file());
    let items = rows
        .iter()
        .map(|row| {
            let id: String = row.get("id");
            let summary: Value =
                serde_json::from_str(&row.get::<String, _>("summary")).unwrap_or(Value::Null);
            let projection: Value = row
                .get::<Option<String>, _>("projection")
                .and_then(|text| serde_json::from_str(&text).ok())
                .unwrap_or(Value::Null);
            let run_type = types.remove(&id).map(|t| {
                json!({"id":t.id,"name":t.name,"color":t.color,"pattern":t.pattern})
            });
            let map_frame = if projection["frame"].is_null() {
                json!({"status":"unavailable","reason":"no_gps"})
            } else if projection["covered"] != true {
                json!({"status":"unavailable","reason":"outside_coverage"})
            } else if !tiles_ready {
                json!({"status":"unavailable","reason":"tiles_unavailable"})
            } else {
                json!({"status":"available","frame":projection["frame"],"tilesUrl":"/map/tiles.pmtiles"})
            };
            json!({
                "id": id,
                "localDate": row.get::<String, _>("day"),
                "legacy": row.get::<bool, _>("legacy"),
                "distanceMeters": summary["distanceMeters"].as_f64(),
                "timerTimeSeconds": summary["timerTimeSeconds"].as_f64(),
                "elevationGainMeters": projection["elevationGainMeters"].as_f64(),
                "runType": run_type,
                "routeShape": projection["routeShape"],
                "mapFrame": map_frame,
            })
        })
        .collect::<Vec<_>>();
    Ok(Json(
        json!({"from":from.to_string(),"to":to.to_string(),"items":items}),
    ))
}
