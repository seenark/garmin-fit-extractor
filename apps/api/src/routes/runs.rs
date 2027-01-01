use crate::{
    app::{AppState, MapTiles},
    auth::AuthenticatedUser,
    error::ApiError,
    races::{matching, scenes},
    routes::{
        activity_run_type,
        race_name::{is_race, stored_start},
    },
    runs::{
        export, history, import, ingest, jobs, legacy, route_shape, store,
        stream::OBSERVATION_RULE, view,
    },
};
use axum::{
    Extension, Json, Router,
    extract::{Multipart, Path, State},
    http::{StatusCode, Uri},
    response::Response,
    routing::{get, post},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::Row;
use uuid::Uuid;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v2/runs", get(list))
        .route(
            "/api/v2/runs/imports",
            post(import_runs).layer(axum::extract::DefaultBodyLimit::max(210 * 1024 * 1024)),
        )
        .route("/api/v2/runs/summary", get(super::runs_summary::summary))
        .route("/api/v2/runs/years", get(super::runs_summary::years))
        .route("/api/v2/runs/thresholds/latest", get(latest))
        .route("/api/v2/runs/thresholds/trend", get(trend))
        .route("/api/v2/runs/exports", post(create_export))
        .route(
            "/api/v2/runs/exports/{token}",
            get(serve_export).head(serve_export_head),
        )
        .route("/api/v2/runs/{id}", get(detail).delete(delete))
        .route("/api/v2/runs/{id}/reprocess", post(reprocess))
        .route("/api/v2/runs/{id}/evidence", get(evidence))
        .route("/api/v2/runs/{id}/map-frame", get(map_frame))
        .route("/api/v2/runs/{id}/race-replay", get(race_replay))
        .route("/api/v2", axum::routing::any(api_not_found))
        .route("/api/v2/{*path}", axum::routing::any(api_not_found))
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("private, no-store"),
        ))
}

fn id(text: &str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(text).map_err(|_| ApiError::not_found())
}
fn database(_: sqlx::Error) -> ApiError {
    ApiError::database_error()
}
async fn api_not_found() -> ApiError {
    ApiError::api_route_not_found()
}

async fn import_runs(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    multipart: Result<Multipart, axum::extract::multipart::MultipartRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let multipart = multipart.map_err(|error| {
        if error.status() == StatusCode::PAYLOAD_TOO_LARGE {
            ApiError::request_too_large()
        } else {
            ApiError::invalid_multipart()
        }
    })?;
    // The owned task drains bounded ZIP work and reaps a cancelled decoder
    // before releasing admission when the HTTP response future is dropped.
    let (cancel, cancellation) = tokio::sync::watch::channel(false);
    let result =
        tokio::spawn(async move { import_inner(state, user_id, multipart, cancellation).await })
            .await
            .map_err(|_| ApiError::processing_error())?;
    drop(cancel);
    result
}

async fn import_inner(
    state: AppState,
    user_id: Uuid,
    multipart: Multipart,
    cancellation: tokio::sync::watch::Receiver<bool>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let mut admission = jobs::import_admission(&state.db).await?;
    let staged = import::parse(multipart).await?;
    let response = ingest::import_staged(
        &state,
        user_id,
        staged,
        &mut admission,
        cancellation,
        ingest::ImportOrigin::Upload,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(response)))
}

/// `limit` (1-100, default 50) and `offset` from the query; `extra` takes any other key/value
/// and returns whether it accepted it.
pub fn parse_pagination(
    uri: &Uri,
    mut extra: impl FnMut(&str, &str) -> bool,
) -> Result<(i64, i64), ApiError> {
    let (mut limit, mut offset) = (50, 0);
    for (key, value) in url::form_urlencoded::parse(uri.query().unwrap_or("").as_bytes()) {
        match key.as_ref() {
            "limit" => limit = value.parse().map_err(|_| ApiError::invalid_pagination())?,
            "offset" => offset = value.parse().map_err(|_| ApiError::invalid_pagination())?,
            _ if extra(&key, &value) => {}
            _ => return Err(ApiError::invalid_pagination()),
        }
    }
    if !(1..=100).contains(&limit) || offset < 0 {
        return Err(ApiError::invalid_pagination());
    }
    Ok((limit, offset))
}

fn pagination(uri: &Uri) -> Result<(i64, i64, bool), ApiError> {
    let mut ascending = false;
    let (limit, offset) = parse_pagination(uri, |key, value| match (key, value) {
        ("order", "asc") => {
            ascending = true;
            true
        }
        ("order", "desc") => true,
        ("sort", "startTime") => true,
        _ => false,
    })?;
    Ok((limit, offset, ascending))
}

async fn list(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    uri: Uri,
) -> Result<Json<Value>, ApiError> {
    let (limit, offset, ascending) = pagination(&uri)?;
    Ok(Json(
        list_value(&state.db, user_id, limit, offset, ascending, (None, None)).await?,
    ))
}

/// One page of the owner's Run Activities. `days` bounds the runner's local date, inclusive
/// (`YYYY-MM-DD`; legacy summaries without a local date use their UTC start date).
pub async fn list_value(
    pool: &sqlx::PgPool,
    owner: Uuid,
    limit: i64,
    offset: i64,
    ascending: bool,
    days: (Option<&str>, Option<&str>),
) -> Result<Value, ApiError> {
    let owner = owner.to_string();
    let (from, to) = (days.0.map(str::to_owned), days.1.map(str::to_owned));
    let total:i64=sqlx::query_scalar("SELECT (SELECT COUNT(*) FROM runs_activities WHERE owner_id=$1 AND ($2::text IS NULL OR local_date>=$2::date) AND ($3::text IS NULL OR local_date<=$3::date))+(SELECT COUNT(*) FROM runs_legacy_summaries WHERE owner_id=$1 AND ($2::text IS NULL OR (start_order AT TIME ZONE 'UTC')::date>=$2::date) AND ($3::text IS NULL OR (start_order AT TIME ZONE 'UTC')::date<=$3::date))").bind(&owner).bind(&from).bind(&to).fetch_one(pool).await.map_err(database)?;
    let direction = if ascending { "ASC" } else { "DESC" };
    let mut query = sqlx::QueryBuilder::<sqlx::Postgres>::new(
        "SELECT id,start_time,end_time,summary::text,processing_status,error_code,current_manifest_id,desired_generation,manifest_generation,source_unavailable,duplicate_evidence::text,history_status FROM (SELECT a.id,a.start_time,a.end_time,a.start_order,a.summary,a.processing_status,a.error_code,a.current_manifest_id,a.desired_generation,m.generation AS manifest_generation,false AS source_unavailable,a.duplicate_evidence,CASE WHEN m.versions->>'observationRule' IS DISTINCT FROM $4 THEN 'pending' WHEN h.id IS NOT NULL THEN 'ready' WHEN EXISTS(SELECT 1 FROM runs_jobs j WHERE j.owner_id=a.owner_id AND j.activity_id=a.id AND j.stage='history' AND j.desired_generation=a.history_generation AND j.status='failed') THEN 'failed' ELSE 'pending' END AS history_status,a.local_date AS day FROM runs_activities a LEFT JOIN runs_manifests m ON m.id=a.current_manifest_id AND m.owner_id=a.owner_id LEFT JOIN runs_estimates h ON h.activity_id=a.id AND h.owner_id=a.owner_id AND h.generation=a.history_generation AND h.manifest_id=a.current_manifest_id AND m.versions->>'observationRule'=$4 WHERE a.owner_id=$1 UNION ALL SELECT id,start_time,end_time,start_order,summary,processing_status,error_code,NULL,0,NULL,true,'null'::jsonb,NULL,(start_order AT TIME ZONE 'UTC')::date FROM runs_legacy_summaries WHERE owner_id=$1) projected WHERE ($5::text IS NULL OR day>=$5::date) AND ($6::text IS NULL OR day<=$6::date) ORDER BY start_order ",
    );
    query
        .push(direction)
        .push(" NULLS LAST,id ")
        .push(direction)
        .push(" LIMIT $2 OFFSET $3");
    let rows = query
        .build()
        .bind(&owner)
        .bind(limit)
        .bind(offset)
        .bind(OBSERVATION_RULE)
        .bind(&from)
        .bind(&to)
        .fetch_all(pool)
        .await
        .map_err(database)?;
    let items = rows
        .iter()
        .map(|row| {
            let mut value = activity_row(row)?;
            if let Some(status) = row
                .try_get::<Option<String>, _>("history_status")
                .map_err(database)?
            {
                value["processing"]["historyStale"] =
                    json!(value["processing"]["stale"] == true || status != "ready");
                value["processing"]["historyStatus"] = json!(status);
            }
            Ok::<_, ApiError>(value)
        })
        .collect::<Result<Vec<_>, _>>()?;
    let mut items = items;
    let ids: Vec<String> = items
        .iter()
        .filter_map(|i| i["id"].as_str().map(str::to_owned))
        .collect();
    add_run_icons(pool, &owner, &mut items).await?;
    let mut usages = super::shoes::usages_by_activity(pool, &owner, &ids).await?;
    for item in &mut items {
        let id = item["id"].as_str().unwrap_or_default().to_owned();
        item["shoeUsages"] = json!(usages.remove(&id).unwrap_or_default());
    }
    Ok(json!({"items":items,"total":total,"limit":limit,"offset":offset}))
}

fn activity_row(row: &sqlx::postgres::PgRow) -> Result<Value, ApiError> {
    let status: String = row.try_get("processing_status").map_err(database)?;
    let manifest: Option<String> = row.try_get("current_manifest_id").map_err(database)?;
    let desired: i64 = row.try_get("desired_generation").map_err(database)?;
    let current: Option<i64> = row.try_get("manifest_generation").map_err(database)?;
    let source_unavailable: bool = row.try_get("source_unavailable").map_err(database)?;
    let summary: String = row.try_get("summary").map_err(database)?;
    let duplicate: String = row.try_get("duplicate_evidence").map_err(database)?;
    let duplicate: Value =
        serde_json::from_str(&duplicate).map_err(|_| ApiError::database_error())?;
    let mut result = json!({
        "id":row.try_get::<String,_>("id").map_err(database)?,
        "startTime":row.try_get::<Option<String>,_>("start_time").map_err(database)?,
        "endTime":row.try_get::<Option<String>,_>("end_time").map_err(database)?,
        "summary":crate::runs::view::without_references(serde_json::from_str::<Value>(&summary).map_err(|_|ApiError::database_error())?),
        "processing":{"status":status,"stale":manifest.is_some()&&current!=Some(desired),"updateFailed":status=="failed"&&manifest.is_some(),"errorCode":row.try_get::<Option<String>,_>("error_code").map_err(database)?},
        "sourceUnavailable":source_unavailable,"revisionId":manifest,
        "possibleDuplicate":duplicate.as_array().is_some_and(|items|!items.is_empty())
    });
    if source_unavailable {
        result["fidelityWarnings"] = json!(["LEGACY_SOURCE_UNAVAILABLE"]);
    }
    Ok(result)
}

async fn detail_value(
    pool: &sqlx::PgPool,
    owner: Uuid,
    activity: Uuid,
    with_thresholds: bool,
) -> Result<Value, ApiError> {
    let row=sqlx::query("SELECT a.id,a.start_time,a.end_time,a.summary::text,a.processing_status,a.error_code,a.current_manifest_id,a.desired_generation,a.history_generation,m.generation AS manifest_generation,m.versions->>'observationRule'=$3 AS history_compatible,false AS source_unavailable,a.duplicate_evidence::text,z.payload::text AS analysis FROM runs_activities a LEFT JOIN runs_manifests m ON m.id=a.current_manifest_id AND m.owner_id=a.owner_id LEFT JOIN runs_revisions z ON z.id=m.analysis_revision_id WHERE a.owner_id=$1 AND a.id=$2")
        .bind(owner.to_string()).bind(activity.to_string()).bind(OBSERVATION_RULE).fetch_optional(pool).await.map_err(database)?;
    if let Some(row) = row {
        let mut detail = activity_row(&row)?;
        detail["view"] = Value::Null;
        detail["analysis"] = row
            .try_get::<Option<String>, _>("analysis")
            .map_err(database)?
            .map(|text| serde_json::from_str(&text).map_err(|_| ApiError::database_error()))
            .transpose()?
            .unwrap_or(Value::Null);
        detail["hrZones"] = if detail["analysis"].is_object() {
            let choice = crate::runs::zones::choice(pool, &owner.to_string()).await?;
            crate::runs::zones::resolve(choice, &detail["analysis"])
        } else {
            Value::Null
        };
        let manifest: Option<String> = row.try_get("current_manifest_id").map_err(database)?;
        let generation: i64 = row.try_get("history_generation").map_err(database)?;
        let ready = if with_thresholds {
            detail["historicalThresholds"] =
                history::for_manifest(pool, owner, activity, manifest.as_deref(), generation)
                    .await?;
            !detail["historicalThresholds"].is_null()
        } else {
            history::exists_for_manifest(pool, owner, activity, manifest.as_deref(), generation)
                .await?
        };
        let history_status = if ready {
            "ready"
        } else if row
            .try_get::<Option<bool>, _>("history_compatible")
            .map_err(database)?
            != Some(true)
        {
            "pending"
        } else {
            let failed:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM runs_jobs WHERE owner_id=$1 AND activity_id=$2 AND stage='history' AND desired_generation=$3 AND status='failed')")
                .bind(owner.to_string()).bind(activity.to_string()).bind(generation).fetch_one(pool).await.map_err(database)?;
            if failed { "failed" } else { "pending" }
        };
        detail["processing"]["historyStatus"] = json!(history_status);
        detail["processing"]["historyStale"] =
            json!(detail["processing"]["stale"] == true || history_status != "ready");
        return Ok(detail);
    }
    let row=sqlx::query("SELECT id,start_time,end_time,summary::text,processing_status,error_code FROM runs_legacy_summaries WHERE owner_id=$1 AND id=$2")
        .bind(owner.to_string()).bind(activity.to_string()).fetch_optional(pool).await.map_err(database)?.ok_or_else(ApiError::not_found)?;
    let mut detail = legacy::row_json(&row)?;
    for field in ["view", "analysis", "hrZones"] {
        detail[field] = Value::Null;
    }
    if with_thresholds {
        detail["historicalThresholds"] = Value::Null;
    }
    Ok(detail)
}

async fn detail(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(activity): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let activity = id(&activity)?;
    let mut value = detail_value(&state.db, user_id, activity, false).await?;
    value["localDate"] = Value::Null;
    value["matchedWorkout"] = Value::Null;
    value["routeShape"] = Value::Null;
    let share = sqlx::query("SELECT a.local_date::text AS local_date, (SELECT json_build_object('title',p.title,'kind',p.kind)::text FROM planned_workouts p WHERE p.owner_id=a.owner_id AND p.matched_run_activity_id=a.id LIMIT 1) AS workout FROM runs_activities a WHERE a.owner_id=$1 AND a.id=$2")
        .bind(user_id.to_string()).bind(activity.to_string()).fetch_optional(&state.db).await.map_err(database)?;
    if let Some(share) = share {
        let local_date: Option<String> = share.try_get("local_date").map_err(database)?;
        value["localDate"] = json!(local_date);
        if let Some(workout) = share
            .try_get::<Option<String>, _>("workout")
            .map_err(database)?
        {
            value["matchedWorkout"] =
                serde_json::from_str(&workout).map_err(|_| ApiError::database_error())?;
        }
    }
    let owner = user_id.to_string();
    value["id"] = json!(activity.to_string());
    add_run_icons(&state.db, &owner, std::slice::from_mut(&mut value)).await?;
    // Set here, not in `detail_value`: the Race Name and event are for the owner's web run page only.
    let mut conn = state.db.acquire().await.map_err(database)?;
    let race = matching::for_runs(&mut conn, &owner, &[activity.to_string()])
        .await?
        .remove(&activity.to_string());
    // The pool is used again below.
    drop(conn);
    value["raceName"] = json!(race.as_ref().and_then(|race| race.name.as_ref()));
    value["raceEvent"] = json!(race.and_then(|race| race.event));
    value["shoeUsages"] =
        super::shoes::usages_json(&state.db, &owner, &activity.to_string()).await?;
    if let Some(manifest) = value["revisionId"].as_str().map(str::to_owned) {
        let (view, route_shape) = tokio::join!(
            load_view(&state.db, user_id, activity, &manifest),
            load_route_shape(&state.db, user_id, activity, &manifest)
        );
        value["view"] = view?;
        value["routeShape"] = route_shape;
    }
    Ok(Json(value))
}

/// Owner-only geographic frame of the Route Shape unit square, for drawing Map Context. It is
/// computed per request and deliberately not part of detail, share, MCP or export payloads.
async fn map_frame(
    State(state): State<AppState>,
    Extension(MapTiles(tiles)): Extension<MapTiles>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(activity): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let activity = id(&activity)?;
    let manifest: Option<String> = sqlx::query_scalar(
        "SELECT current_manifest_id FROM runs_activities WHERE owner_id=$1 AND id=$2",
    )
    .bind(user_id.to_string())
    .bind(activity.to_string())
    .fetch_optional(&state.db)
    .await
    .map_err(database)?
    .ok_or_else(ApiError::not_found)?;
    let unavailable = |reason: &str| Json(json!({"status":"unavailable","reason":reason}));
    let Some(manifest) = manifest else {
        return Ok(unavailable("no_gps"));
    };
    let bytes = load_document(&state.db, user_id, activity, &manifest, true).await?;
    let frame = tokio::task::spawn_blocking(move || {
        let points = route_shape::positions(&bytes).ok()?;
        let (_, frame) = route_shape::outline(&points)?;
        Some((route_shape::within_coverage(&points), frame))
    })
    .await
    .map_err(|_| ApiError::database_error())?;
    let Some((covered, frame)) = frame else {
        return Ok(unavailable("no_gps"));
    };
    if !covered {
        return Ok(unavailable("outside_coverage"));
    }
    if !tiles.is_some_and(|path| path.is_file()) {
        return Ok(unavailable("tiles_unavailable"));
    }
    Ok(Json(
        json!({"status":"available","frame":frame,"tilesUrl":"/map/tiles.pmtiles"}),
    ))
}

/// Owner-only track of a run of a Race Scene, with the owner's best earlier Race to run against (ADR 0024).
/// Like the map frame it is computed per request and part of no detail, share, MCP or export payload.
async fn race_replay(
    State(state): State<AppState>,
    Extension(MapTiles(tiles)): Extension<MapTiles>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(activity): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let activity = id(&activity)?;
    let row = sqlx::query(
        "SELECT current_manifest_id, local_date::text AS day, (summary->>'distanceMeters')::float8 AS meters, \
         (summary->>'elapsedTimeSeconds')::float8 AS elapsed, \
         (summary_projection->'routeShape'->'points'->0)::text AS point, (summary_projection->'frame')::text AS frame \
         FROM runs_activities WHERE owner_id=$1 AND id=$2",
    )
    .bind(user_id.to_string())
    .bind(activity.to_string())
    .fetch_optional(&state.db)
    .await
    .map_err(database)?
    .ok_or_else(ApiError::not_found)?;
    let unavailable = || Json(json!({"status":"unavailable"}));
    let meters: Option<f64> = row.try_get("meters").map_err(database)?;
    let scene = scenes::of(
        row.try_get("day").map_err(database)?,
        stored_start(
            row.try_get("point").map_err(database)?,
            row.try_get("frame").map_err(database)?,
        ),
        meters,
    );
    let manifest: Option<String> = row.try_get("current_manifest_id").map_err(database)?;
    let (Some(scene), Some(meters), Some(manifest)) = (scene, meters, manifest) else {
        return Ok(unavailable());
    };
    if !tiles.is_some_and(|path| path.is_file()) {
        return Ok(unavailable());
    }
    let bytes = load_document(&state.db, user_id, activity, &manifest, true).await?;
    let Some(track) = read_track(bytes).await? else {
        return Ok(unavailable());
    };
    let elapsed = elapsed_seconds(row.try_get("elapsed").map_err(database)?, &track);
    let best = best_race(&state.db, user_id, activity, meters).await?;
    Ok(Json(json!({
        "status": "available",
        "scene": scene.id,
        "tilesUrl": "/map/tiles.pmtiles",
        "elapsedSeconds": elapsed,
        "track": track,
        "best": best,
    })))
}

/// `None` for an unreadable track or one of fewer than two samples.
async fn read_track(bytes: Vec<u8>) -> Result<Option<route_shape::Track>, ApiError> {
    tokio::task::spawn_blocking(move || {
        route_shape::track(&bytes)
            .ok()
            .filter(|track| track.time.len() >= 2)
    })
    .await
    .map_err(|_| ApiError::processing_error())
}

/// The summary's Elapsed Time, else the time the track spans.
fn elapsed_seconds(summary: Option<f64>, track: &route_shape::Track) -> i64 {
    summary.map_or_else(
        || track.time[track.time.len() - 1] - track.time[0],
        |seconds| seconds.round() as i64,
    )
}

/// The owner's fastest earlier Race of about this distance that has a track, without its coordinates.
async fn best_race(
    pool: &sqlx::PgPool,
    owner: Uuid,
    activity: Uuid,
    meters: f64,
) -> Result<Option<Value>, ApiError> {
    let rows = sqlx::query(
        "SELECT a.id, a.current_manifest_id, (a.summary->>'elapsedTimeSeconds')::float8 AS elapsed \
         FROM runs_activities a JOIN runs_activities this ON this.id=$2 AND this.owner_id=a.owner_id \
         WHERE a.owner_id=$1 AND a.start_order < this.start_order AND a.current_manifest_id IS NOT NULL \
         AND abs((a.summary->>'distanceMeters')::float8 - $3) <= $3 * 0.05 \
         AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=a.id) \
         ORDER BY elapsed NULLS LAST, a.start_order, a.id",
    )
    .bind(owner.to_string())
    .bind(activity.to_string())
    .bind(meters)
    .fetch_all(pool)
    .await
    .map_err(database)?;
    let ids: Vec<String> = rows.iter().map(|row| row.get("id")).collect();
    let types = activity_run_type::effective_for(pool, &owner.to_string(), &ids).await?;
    for (row, id) in rows.iter().zip(&ids) {
        if !types.get(id).is_some_and(|kind| is_race(&kind.name)) {
            continue;
        }
        let other = Uuid::parse_str(id).map_err(|_| ApiError::database_error())?;
        // One that cannot be read leaves the next fastest.
        let Ok(bytes) =
            load_document(pool, owner, other, row.get("current_manifest_id"), true).await
        else {
            continue;
        };
        if let Some(track) = read_track(bytes).await? {
            let seconds: Vec<i64> = track.time.iter().map(|at| at - track.time[0]).collect();
            return Ok(Some(json!({
                "elapsedSeconds": elapsed_seconds(row.get("elapsed"), &track),
                "seconds": seconds,
                "distance": track.distance,
            })));
        }
    }
    Ok(None)
}

/// The Share Card outline from the pinned decoded archive. It is a side projection: when the
/// archive cannot be read the run page still loads, just without a route.
async fn load_route_shape(
    pool: &sqlx::PgPool,
    owner: Uuid,
    activity: Uuid,
    manifest: &str,
) -> Value {
    let Ok(bytes) = load_document(pool, owner, activity, manifest, true).await else {
        return Value::Null;
    };
    tokio::task::spawn_blocking(move || {
        route_shape::positions(&bytes)
            .ok()
            .and_then(|points| route_shape::shape(&points))
    })
    .await
    .ok()
    .flatten()
    .map_or(Value::Null, |shape| json!(shape))
}

/// Reads the pinned normalized archive document and verifies its integrity.
pub(crate) async fn load_archive(
    pool: &sqlx::PgPool,
    owner: Uuid,
    activity: Uuid,
    manifest: &str,
) -> Result<Vec<u8>, ApiError> {
    load_document(pool, owner, activity, manifest, false).await
}

/// Reads one pinned archive document, the manifest's decoded or normalized revision, and
/// verifies its integrity.
async fn load_document(
    pool: &sqlx::PgPool,
    owner: Uuid,
    activity: Uuid,
    manifest: &str,
    decoded: bool,
) -> Result<Vec<u8>, ApiError> {
    const DECODED: &str = "SELECT n.id,(n.payload->'documents'->'archive')::text AS document FROM runs_manifests m JOIN runs_activities a ON a.id=m.activity_id AND a.owner_id=m.owner_id JOIN runs_revisions n ON n.id=m.decoded_revision_id AND n.owner_id=m.owner_id WHERE m.id=$1 AND m.activity_id=$2 AND m.owner_id=$3";
    const NORMALIZED: &str = "SELECT n.id,(n.payload->'documents'->'archive')::text AS document FROM runs_manifests m JOIN runs_activities a ON a.id=m.activity_id AND a.owner_id=m.owner_id JOIN runs_revisions n ON n.id=m.normalized_revision_id AND n.owner_id=m.owner_id WHERE m.id=$1 AND m.activity_id=$2 AND m.owner_id=$3";
    // Pin the same immutable manifest used by summary, analysis, and evidence.
    let row = sqlx::query(if decoded { DECODED } else { NORMALIZED })
        .bind(manifest)
        .bind(activity.to_string())
        .bind(owner.to_string())
        .fetch_optional(pool)
        .await
        .map_err(database)?
        .ok_or_else(ApiError::not_found)?;
    let document: String = row.try_get("document").map_err(database)?;
    let revision: String = row.try_get("id").map_err(database)?;
    read_archive_chunks(pool, &owner.to_string(), &revision, &document).await
}

/// Reads one revision's `archive` document from its chunks and verifies size and hash against the
/// document descriptor (`(payload->'documents'->'archive')::text`).
pub(crate) async fn read_archive_chunks(
    pool: &sqlx::PgPool,
    owner: &str,
    revision: &str,
    document: &str,
) -> Result<Vec<u8>, ApiError> {
    let document: Value =
        serde_json::from_str(document).map_err(|_| ApiError::processing_error())?;
    let expected_bytes = document["byteLength"]
        .as_u64()
        .filter(|size| *size > 0 && *size <= 512 * 1024 * 1024)
        .ok_or_else(ApiError::processing_error)?;
    let chunk_count = document["chunkCount"]
        .as_u64()
        .filter(|count| *count == expected_bytes.div_ceil(65536))
        .ok_or_else(ApiError::processing_error)?;
    let expected_hash = document["sha256"]
        .as_str()
        .filter(|hash| hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .ok_or_else(ApiError::processing_error)?;
    let chunks=sqlx::query_scalar::<_,Vec<u8>>("SELECT payload FROM runs_revision_chunks WHERE owner_id=$1 AND revision_id=$2 AND document='archive' AND position<$3 ORDER BY position")
        .bind(owner).bind(revision).bind(chunk_count as i64).fetch_all(pool).await.map_err(store::database_error)?;
    // (owner, revision, document, position) is unique, so a full count means positions 0..n-1.
    if chunks.len() as u64 != chunk_count
        || chunks
            .iter()
            .any(|chunk| chunk.is_empty() || chunk.len() > 65536)
    {
        return Err(ApiError::processing_error());
    }
    let bytes = chunks.concat();
    if bytes.len() as u64 != expected_bytes
        || format!("{:x}", Sha256::digest(&bytes)) != expected_hash
    {
        return Err(ApiError::processing_error());
    }
    Ok(bytes)
}

/// Reduces the pinned archive to the light view.
async fn load_view(
    pool: &sqlx::PgPool,
    owner: Uuid,
    activity: Uuid,
    manifest: &str,
) -> Result<Value, ApiError> {
    let bytes = load_archive(pool, owner, activity, manifest).await?;
    tokio::task::spawn_blocking(move || view::build(&bytes))
        .await
        .map_err(|_| ApiError::processing_error())?
        .map_err(|_| ApiError::processing_error())
}

async fn delete(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(activity): Path<String>,
) -> Result<StatusCode, ApiError> {
    let activity = id(&activity)?;
    if !store::delete(&state.db, user_id, activity).await?
        && !legacy::delete(&state.db, user_id, activity).await?
    {
        return Err(ApiError::not_found());
    }
    Ok(StatusCode::NO_CONTENT)
}
async fn reprocess(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(activity): Path<String>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let activity = id(&activity)?;
    let detail = detail_value(&state.db, user_id, activity, false).await?;
    if detail["sourceUnavailable"] == true {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "SOURCE_UNAVAILABLE",
            "Original FIT is unavailable for this legacy activity.",
        ));
    }
    store::reprocess(&state.db, user_id, activity).await?;
    Ok((
        StatusCode::ACCEPTED,
        Json(json!({"activityId":activity,"status":"queued"})),
    ))
}
async fn latest(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    Ok(Json(history::latest(&state.db, user_id).await?))
}
async fn trend(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    Ok(Json(history::trend(&state.db, user_id).await?))
}
async fn evidence(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(activity): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let mut detail = detail_value(&state.db, user_id, id(&activity)?, true).await?;
    Ok(Json(detail["historicalThresholds"].take()))
}
async fn create_export(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    request: Result<Json<export::ExportRequest>, axum::extract::rejection::JsonRejection>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let Json(request) = request.map_err(|_| {
        ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "INVALID_EXPORT_REQUEST",
            "Provide explicit activity IDs, coach or full mode, and valid privacy options.",
        )
    })?;
    Ok((
        StatusCode::CREATED,
        Json(export::create(&state.db, user_id, request).await?),
    ))
}
async fn serve_export(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(token): Path<String>,
) -> Result<Response, ApiError> {
    export::serve(&state.db, user_id, &token).await
}
async fn serve_export_head(
    State(state): State<AppState>,
    AuthenticatedUser { user_id, .. }: AuthenticatedUser,
    Path(token): Path<String>,
) -> Result<Response, ApiError> {
    export::serve_head(&state.db, user_id, &token).await
}

/// Adds what a run icon needs to each activity object (by `id`): the effective Run Type with its pattern
/// and colour, and `iconRoute` (null without GPS or before its backfill). Two owner-scoped queries for the whole page.
pub async fn add_run_icons(
    pool: &sqlx::PgPool,
    owner: &str,
    items: &mut [Value],
) -> Result<(), ApiError> {
    let ids: Vec<String> = items
        .iter()
        .filter_map(|i| i["id"].as_str().map(str::to_owned))
        .collect();
    let mut types = super::activity_run_type::effective_for(pool, owner, &ids).await?;
    let icons = sqlx::query("SELECT id,icon_route::text AS icon_route FROM runs_activities WHERE owner_id=$1 AND id = ANY($2)")
        .bind(owner).bind(&ids).fetch_all(pool).await.map_err(database)?;
    let mut icons: std::collections::HashMap<String, Option<String>> = icons
        .iter()
        .map(|row| {
            Ok((
                row.try_get("id").map_err(database)?,
                row.try_get("icon_route").map_err(database)?,
            ))
        })
        .collect::<Result<_, ApiError>>()?;
    for item in items {
        let id = item["id"].as_str().unwrap_or_default().to_owned();
        super::activity_run_type::Effective::write(item, types.remove(&id).as_ref());
        item["iconRoute"] = icons
            .remove(&id)
            .flatten()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or(Value::Null);
    }
    Ok(())
}
