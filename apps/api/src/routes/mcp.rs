//! Remote MCP server (Streamable HTTP, stateless JSON responses) for Claude connectors.
//! Every request needs an OAuth access token bound to this resource; the owner is the token's user.
use axum::{
    Router,
    body::Bytes,
    extract::State,
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::post,
};
use chrono::NaiveDate;
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::{
    oauth::{DEFAULT_SCOPE, mcp_resource},
    plan::{
        PhaseBody, WorkoutBody, Writer, plan_range, remove_phase, remove_workout, save_phase,
        save_workout,
    },
    runs::list_value,
};
use crate::{
    app::AppState,
    db::{self, OAuthGrant},
    error::ApiError,
    garmin::GarminError,
    garmin_sync::{self, Blocker, Kind, SyncError},
    runs::{export, history},
};

const SUPPORTED_VERSIONS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];
/// Claude drops tool results above roughly this many characters.
const RESULT_CHAR_LIMIT: usize = 150_000;
const READ_SCOPE: &str = "activities:read";
const PLAN_SCOPE: &str = "plan:write";

const READING_RULES: &str = "Reading rules: every value has provenance. A Recorded Metric was measured by the device. A Derived Analysis was computed by Runner's Garage (segments, lap and zone statistics, thresholds, extremes). Anything else is unknown, so never present it as measured. A threshold whose status is Low Confidence or Insufficient Data is a rough estimate or missing, never an exact number. State measured facts first, then give coaching interpretation clearly labelled as your own.";

pub fn router() -> Router<AppState> {
    // Other methods get axum's 405: this server offers no GET stream and keeps no session.
    Router::new().route("/mcp", post(handle))
}

fn challenge(origin: &str, error: Option<&str>, needed: &str) -> HeaderValue {
    let metadata = format!("{origin}/.well-known/oauth-protected-resource/mcp");
    let text = match error {
        Some("insufficient_scope") => format!(
            r#"Bearer error="insufficient_scope", scope="{needed}", resource_metadata="{metadata}""#
        ),
        Some(error) => format!(
            r#"Bearer error="{error}", resource_metadata="{metadata}", scope="{DEFAULT_SCOPE}""#
        ),
        None => format!(r#"Bearer resource_metadata="{metadata}", scope="{DEFAULT_SCOPE}""#),
    };
    HeaderValue::from_str(&text).expect("challenge is ASCII")
}

fn denied(status: StatusCode, origin: &str, error: Option<&str>, needed: &str) -> Response {
    (
        status,
        [(header::WWW_AUTHENTICATE, challenge(origin, error, needed))],
    )
        .into_response()
}

async fn authenticate(
    state: &AppState,
    origin: &str,
    headers: &HeaderMap,
) -> Result<OAuthGrant, Box<Response>> {
    let unauthorized = |error| {
        Box::new(denied(
            StatusCode::UNAUTHORIZED,
            origin,
            error,
            DEFAULT_SCOPE,
        ))
    };
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| {
            let (scheme, token) = value.split_once(' ')?;
            scheme
                .eq_ignore_ascii_case("bearer")
                .then_some(token.trim())
        })
        .ok_or_else(|| unauthorized(None))?;
    db::find_access_token(&state.db, token)
        .await
        .map_err(|_| Box::new(StatusCode::INTERNAL_SERVER_ERROR.into_response()))?
        // The audience check: a token minted for another resource is not accepted here.
        .filter(|grant| grant.resource == mcp_resource(origin))
        .ok_or_else(|| unauthorized(Some("invalid_token")))
}

fn rpc(id: &Value, result: Value) -> Response {
    axum::Json(json!({"jsonrpc": "2.0", "id": id, "result": result})).into_response()
}

fn rpc_error(status: StatusCode, id: &Value, code: i32, message: &str) -> Response {
    (
        status,
        axum::Json(
            json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}}),
        ),
    )
        .into_response()
}

async fn handle(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> Response {
    let Some(origin) = state.app_origin.as_deref() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let grant = match authenticate(&state, origin, &headers).await {
        Ok(grant) => grant,
        Err(response) => return *response,
    };
    let Ok(message) = serde_json::from_slice::<Value>(&body) else {
        return rpc_error(StatusCode::BAD_REQUEST, &Value::Null, -32700, "Parse error");
    };
    if !message.is_object() {
        return rpc_error(
            StatusCode::BAD_REQUEST,
            &Value::Null,
            -32600,
            "Send one JSON-RPC message per request.",
        );
    }
    let id = &message["id"];
    // Notifications and client responses carry no request id; acknowledge them.
    let Some(method) = message["method"].as_str().filter(|_| !id.is_null()) else {
        return StatusCode::ACCEPTED.into_response();
    };
    let params = &message["params"];
    // A tool's `_scope` may list alternatives separated by spaces; any one grants the call.
    let granted = |scope: &str| {
        scope
            .split(' ')
            .any(|needed| grant.scope.split(' ').any(|item| item == needed))
    };
    match method {
        "initialize" => {
            let requested = params["protocolVersion"].as_str().unwrap_or("");
            let version = SUPPORTED_VERSIONS
                .iter()
                .find(|version| **version == requested)
                .unwrap_or(&SUPPORTED_VERSIONS[0]);
            rpc(
                id,
                json!({
                    "protocolVersion": version,
                    "capabilities": {"tools": {"listChanged": false}},
                    "serverInfo": {"name": "runners-garage", "title": "Runner's Garage", "version": env!("CARGO_PKG_VERSION")},
                    "instructions": "Access to one runner's Run Activities, lactate-threshold estimates and training plan; depending on the granted scopes it can also write the plan (always labelled AI) and pull new runs from Garmin. Start with list_activities, read laps and segments from get_activity before asking for samples. Never change or delete the owner's own plan items unless the owner asked you to in this chat.",
                }),
            )
        }
        "ping" => rpc(id, json!({})),
        "tools/list" => rpc(
            id,
            json!({"tools": tools().into_iter().filter(|tool| granted(tool["_scope"].as_str().unwrap_or(""))).map(without_scope).collect::<Vec<_>>()}),
        ),
        "tools/call" => {
            let name = params["name"].as_str().unwrap_or("");
            let Some(tool) = tools().into_iter().find(|tool| tool["name"] == name) else {
                return rpc_error(StatusCode::OK, id, -32602, &format!("Unknown tool: {name}"));
            };
            let needed = tool["_scope"].as_str().unwrap_or("");
            if !granted(needed) {
                return denied(
                    StatusCode::FORBIDDEN,
                    origin,
                    Some("insufficient_scope"),
                    needed,
                );
            }
            let outcome = call(&state, grant.user_id, name, &params["arguments"]).await;
            rpc(id, tool_result(outcome))
        }
        _ => rpc_error(StatusCode::OK, id, -32601, "Method not found"),
    }
}

fn without_scope(mut tool: Value) -> Value {
    tool.as_object_mut().map(|tool| tool.remove("_scope"));
    tool
}

/// Success carries the JSON twice (text for the model, `structuredContent` for clients that use it).
fn tool_result(outcome: Result<Value, String>) -> Value {
    let failure =
        |message: String| json!({"content": [{"type": "text", "text": message}], "isError": true});
    match outcome {
        Err(message) => failure(message),
        Ok(value) => {
            let text = value.to_string();
            if text.chars().count() > RESULT_CHAR_LIMIT {
                failure(format!(
                    "The result is larger than {RESULT_CHAR_LIMIT} characters. Narrow the request (a shorter date range, a smaller limit, or includeSamples=false) and call again."
                ))
            } else {
                json!({"content": [{"type": "text", "text": text}], "structuredContent": value, "isError": false})
            }
        }
    }
}

fn tool_error(error: crate::error::ApiError) -> String {
    format!("{}: {}", error.code(), error.message())
}

fn arguments<T: serde::de::DeserializeOwned>(value: &Value) -> Result<T, String> {
    serde_json::from_value(if value.is_null() {
        json!({})
    } else {
        value.clone()
    })
    .map_err(|error| format!("Invalid arguments: {error}"))
}

fn day(text: &str) -> Result<&str, String> {
    NaiveDate::parse_from_str(text, "%Y-%m-%d")
        .map(|_| text)
        .map_err(|_| format!("Invalid date {text:?}: use YYYY-MM-DD."))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ListArguments {
    from: Option<String>,
    to: Option<String>,
    limit: Option<i64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct ActivityArguments {
    activity_id: String,
    #[serde(default)]
    include_samples: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct SamplesArguments {
    activity_id: String,
    from_elapsed: f64,
    to_elapsed: f64,
    resolution_seconds: u32,
    metrics: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PlanArguments {
    from: String,
    to: String,
}

async fn call(state: &AppState, owner: Uuid, name: &str, args: &Value) -> Result<Value, String> {
    match name {
        "list_activities" => {
            let args: ListArguments = arguments(args)?;
            let limit = args.limit.unwrap_or(20);
            if !(1..=100).contains(&limit) {
                return Err("limit must be between 1 and 100.".into());
            }
            let from = args.from.as_deref().map(day).transpose()?;
            let to = args.to.as_deref().map(day).transpose()?;
            let page = list_value(&state.db, owner, limit, 0, false, (from, to))
                .await
                .map_err(tool_error)?;
            Ok(json!({"activities": page["items"], "total": page["total"], "limit": limit}))
        }
        "get_activity" => {
            let args: ActivityArguments = arguments(args)?;
            let activity = Uuid::parse_str(&args.activity_id)
                .map_err(|_| "activityId must be an id from list_activities.".to_owned())?;
            export::coach_document(&state.db, owner, activity, args.include_samples)
                .await
                .map_err(tool_error)
        }
        "get_activity_samples" => {
            let args: SamplesArguments = arguments(args)?;
            let activity = Uuid::parse_str(&args.activity_id)
                .map_err(|_| "activityId must be an id from list_activities.".to_owned())?;
            if !matches!(args.resolution_seconds, 1 | 5 | 10 | 30) {
                return Err("resolutionSeconds must be 1, 5, 10 or 30.".into());
            }
            let metrics = match args.metrics {
                None => vec![
                    "pace", "hr", "power", "cadence", "altitude", "distance", "speed",
                ]
                .into_iter()
                .filter_map(export::sample_metric)
                .collect(),
                Some(names) => names
                    .iter()
                    .map(|name| {
                        export::sample_metric(name).ok_or_else(|| {
                            format!("Unknown metric {name:?}: use pace, hr, power, cadence, altitude, distance or speed.")
                        })
                    })
                    .collect::<Result<Vec<_>, _>>()?,
            };
            export::activity_samples(
                &state.db,
                owner,
                activity,
                (args.from_elapsed, args.to_elapsed),
                args.resolution_seconds,
                &metrics,
            )
            .await
            .map_err(tool_error)?
        }
        "get_thresholds" => Ok(json!({
            "latest": history::latest(&state.db, owner).await.map_err(tool_error)?,
            "trend": history::trend(&state.db, owner).await.map_err(tool_error)?,
        })),
        "get_plan" => {
            let args: PlanArguments = arguments(args)?;
            plan_range(&state.db, owner, &args.from, &args.to)
                .await
                .map_err(tool_error)
        }
        "upsert_planned_workout" => {
            let (item, writer, body) = plan_write::<WorkoutBody>(args)?;
            save_workout(&state.db, owner, item.as_deref(), body, writer)
                .await
                .map_err(tool_error)
        }
        "upsert_training_phase" => {
            let (item, writer, body) = plan_write::<PhaseBody>(args)?;
            save_phase(&state.db, owner, item.as_deref(), body, writer)
                .await
                .map_err(tool_error)
        }
        "delete_planned_workout" | "delete_training_phase" => {
            let args: DeleteArguments = arguments(args)?;
            let writer = Writer::Ai {
                user_confirmed: false,
            };
            let removed = if name == "delete_planned_workout" {
                remove_workout(&state.db, owner, &args.id, writer).await
            } else {
                remove_phase(&state.db, owner, &args.id, writer).await
            };
            removed.map_err(tool_error)?;
            Ok(json!({"deleted": true, "id": args.id}))
        }
        "sync_garmin" => {
            let _: NoArguments = arguments(args)?;
            sync_garmin(state, owner).await
        }
        "get_sync_status" => {
            let args: StatusArguments = arguments(args)?;
            let owner = owner.to_string();
            let failed = |_| tool_error(ApiError::database_error());
            match args.job_id {
                None => garmin_sync::latest_job(state, &owner).await.map_err(failed),
                Some(job) => {
                    let job = Uuid::parse_str(&job).map_err(|_| {
                        "jobId must be an id from sync_garmin or get_sync_status.".to_owned()
                    })?;
                    garmin_sync::job_status(state, &owner, job)
                        .await
                        .map_err(failed)?
                        .map(|job| json!({"job": job}))
                        .ok_or_else(|| tool_error(ApiError::not_found()))
                }
            }
        }
        _ => Err(format!("Unknown tool: {name}")),
    }
}

/// An empty input: unknown fields are refused, so the AI cannot ask for a date range.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NoArguments {}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct StatusArguments {
    job_id: Option<String>,
}

const KEY_HELP: &str = "ยังไม่มี Garmin API key หรือ key หมดอายุหรือถูกปฏิเสธ: ให้ผู้ใช้ไปที่ Settings แล้วตั้งค่า key ใหม่ในส่วนเชื่อมต่อ Garmin จากนั้นลองใหม่ / There is no valid Garmin API key (missing, expired or rejected). Ask the user to set a new key in Settings, in the Garmin connection section, then try again.";
const FIRST_SYNC_HELP: &str = "ยังไม่เคยดึงจาก Garmin สำเร็จ จึงไม่มีจุดให้ดึงต่อ: ให้ผู้ใช้กดปุ่มดึงจาก Garmin ในเว็บเพื่อดึงครั้งแรกก่อน / No Garmin import has finished yet, so there is nothing to continue from. Ask the user to run the first pull with the Garmin button in the web app. This tool is incremental only and takes no date range.";

/// Incremental pull through the same job as the web button; waits for it up to the configured time.
async fn sync_garmin(state: &AppState, owner: Uuid) -> Result<Value, String> {
    let owner = owner.to_string();
    let failed = |_| tool_error(ApiError::database_error());
    match garmin_sync::mcp_blocker(state, &owner)
        .await
        .map_err(failed)?
    {
        Some(Blocker::NoKey) => return Err(KEY_HELP.into()),
        Some(Blocker::FirstSyncNeeded) => return Err(FIRST_SYNC_HELP.into()),
        None => {}
    }
    if let Err(seconds) = garmin_sync::claim_mcp_sync(state, &owner)
        .await
        .map_err(failed)?
    {
        return Err(format!(
            "sync_garmin may be called once every 5 minutes per account. Try again in {seconds} seconds."
        ));
    }
    let started = garmin_sync::start_sync(state, &owner, Kind::Incremental, None, None)
        .await
        .map_err(|error| match error {
            SyncError::Garmin(
                GarminError::NotConfigured | GarminError::KeyRejected | GarminError::NotConnected,
            ) => KEY_HELP.to_owned(),
            SyncError::Garmin(error) => tool_error(error.into()),
            SyncError::Invalid(message) => message.to_owned(),
        })?;
    let id = started["id"]
        .as_str()
        .and_then(|id| Uuid::parse_str(id).ok());
    let id = id.ok_or_else(|| tool_error(ApiError::database_error()))?;
    let job = garmin_sync::wait_for_job(state, &owner, id, state.auth.garmin.mcp_sync_wait)
        .await
        .map_err(failed)?;
    match (job["state"].as_str(), job["error"].as_str()) {
        (Some("queued" | "running"), _) => Ok(json!({
            "completed": false, "jobId": job["id"], "state": job["state"],
            "message": "The sync is still running. Call get_sync_status with this jobId in a few seconds; do not call sync_garmin again.",
        })),
        (
            Some("failed"),
            Some("GARMIN_KEY_REJECTED" | "GARMIN_NOT_CONNECTED" | "GARMIN_NOT_CONFIGURED"),
        ) => Err(KEY_HELP.into()),
        (Some("failed"), error) => Err(format!(
            "The Garmin sync failed ({}). Tell the user; they can retry from the web app.",
            error.unwrap_or("unknown error")
        )),
        _ => Ok(json!({"completed": true, "job": job})),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeleteArguments {
    id: String,
}

/// Splits `id` and `userConfirmed` off a plan write; the rest is the body the web API takes,
/// so both paths share one validation. Everything written here is authored by the AI.
fn plan_write<T: serde::de::DeserializeOwned>(
    args: &Value,
) -> Result<(Option<String>, Writer, T), String> {
    let mut object = args.as_object().cloned().unwrap_or_default();
    let id = object
        .remove("id")
        .map(|id| id.as_str().map(str::to_owned).ok_or("id must be a string."))
        .transpose()?;
    let user_confirmed = object
        .remove("userConfirmed")
        .map(|flag| flag.as_bool().ok_or("userConfirmed must be true or false."))
        .transpose()?
        .unwrap_or(false);
    let body = arguments(&Value::Object(object))?;
    Ok((id, Writer::Ai { user_confirmed }, body))
}

fn tool(
    name: &str,
    title: &str,
    description: String,
    properties: Value,
    required: &[&str],
) -> Value {
    json!({
        "name": name,
        "title": title,
        "description": format!("{description} {READING_RULES}"),
        "inputSchema": {"type": "object", "properties": properties, "required": required, "additionalProperties": false},
        "annotations": {"readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false},
        "_scope": READ_SCOPE,
    })
}

/// Retargets a tool built by `tool` to another scope and to the write annotations.
fn writing(mut tool: Value, scope: &str, destructive: bool) -> Value {
    tool["_scope"] = json!(scope);
    tool["annotations"] = json!({"readOnlyHint": false, "destructiveHint": destructive, "idempotentHint": false, "openWorldHint": false});
    tool
}

/// Tool order is stable. `_scope` is the scope a call needs; it is removed before listing.
fn tools() -> Vec<Value> {
    vec![
        tool(
            "list_activities",
            "List run activities",
            "List the runner's Run Activities as summaries, newest first. Use it to find activityId values for get_activity. from and to are inclusive dates (YYYY-MM-DD) on the runner's own local clock; limit is 1-100 (default 20) and total counts every match. A processing status other than ready means analysis is unfinished and get_activity may refuse it.".into(),
            json!({
                "from": {"type": "string", "description": "First local date, YYYY-MM-DD."},
                "to": {"type": "string", "description": "Last local date, YYYY-MM-DD."},
                "limit": {"type": "integer", "minimum": 1, "maximum": 100, "description": "Page size, default 20."},
            }),
            &[],
        ),
        tool(
            "get_activity",
            "Get one run activity",
            "Get the AI-coach JSON (schemaVersion 2.1.0) for one Run Activity: summary, laps, segments, quality, thresholds, interval extremes, lap statistics, heart-rate zones, the matched Planned Workout and a provenance map. Read laps and segments first. Samples are omitted by default; set includeSamples=true only when laps and segments cannot answer the question. Samples are 30-second aggregated intervals, can be large, and a result over the size limit is refused.".into(),
            json!({
                "activityId": {"type": "string", "description": "Activity id from list_activities."},
                "includeSamples": {"type": "boolean", "description": "Add 30-second sample intervals. Default false."},
            }),
            &["activityId"],
        ),
        tool(
            "get_activity_samples",
            "Get activity samples",
            "Get raw time-series for a window of one Run Activity. Read laps and segments with get_activity first, then request narrow windows around what you need: one call returns at most 1200 rows, so the window may span at most 1200 s at 1 s, 6000 s at 5 s, 12000 s at 10 s, 36000 s at 30 s; a wider request is refused, never truncated. resolutionSeconds=1 returns the recorded records as stored. 5, 10 and 30 aggregate time-weighted per interval, split at lap, segment, pause and gap boundaries, with min and max per metric. Missing metrics are null, never filled; timerRunning=false marks paused time, and interruptions lists the pauses and recording gaps inside the window. fromElapsed and toElapsed are seconds since the activity start.".into(),
            json!({
                "activityId": {"type": "string", "description": "Activity id from list_activities."},
                "fromElapsed": {"type": "number", "minimum": 0, "description": "Window start, elapsed seconds."},
                "toElapsed": {"type": "number", "minimum": 0, "description": "Window end, elapsed seconds."},
                "resolutionSeconds": {"type": "integer", "enum": [1, 5, 10, 30]},
                "metrics": {"type": "array", "items": {"type": "string", "enum": ["pace", "hr", "power", "cadence", "altitude", "distance", "speed"]}, "description": "Subset of metrics; default all."},
            }),
            &["activityId", "fromElapsed", "toElapsed", "resolutionSeconds"],
        ),
        tool(
            "get_thresholds",
            "Get lactate thresholds",
            "Get the latest LT1 and LT2 estimates and their trend over all activities. These are method-based estimates from running data, not blood-lactate measurements; read each estimate's status, method and evidence before quoting a number.".into(),
            json!({}),
            &[],
        ),
        tool(
            "get_plan",
            "Get training plan",
            "Get Planned Workouts (with match state against Run Activities), Training Phases and weekly planned-versus-actual sums for from..to (inclusive YYYY-MM-DD, at most 400 days). A Planned Workout is intent, not a recorded run; weekly planned sums count Run workouts only.".into(),
            json!({
                "from": {"type": "string", "description": "First date, YYYY-MM-DD."},
                "to": {"type": "string", "description": "Last date, YYYY-MM-DD."},
            }),
            &["from", "to"],
        ),
        writing(
            tool(
                "upsert_planned_workout",
                "Create or update a planned workout",
                "Create a Planned Workout (omit id) or update one (pass its id from get_plan). Everything you create is labelled AI in the runner's calendar. You may update workouts you created freely. A workout the runner wrote themselves is changed only if the runner explicitly asked you to in this chat; then pass userConfirmed=true, otherwise the call is refused. Run workouts are matched to Run Activities automatically. date is YYYY-MM-DD; kind is Run, Strength or Rest; completedManually applies to Strength only.".into(),
                json!({
                    "id": {"type": "string", "description": "Existing workout id to update; omit to create."},
                    "date": {"type": "string", "description": "YYYY-MM-DD."},
                    "kind": {"type": "string", "enum": ["Run", "Strength", "Rest"]},
                    "slot": {"type": "string", "description": "Optional time of day label, at most 100 characters."},
                    "title": {"type": "string", "description": "Required, at most 200 characters."},
                    "targetDurationSeconds": {"type": "integer", "minimum": 1, "maximum": 86400},
                    "targetDistanceMeters": {"type": "integer", "minimum": 1, "maximum": 1000000},
                    "intensity": {"type": "string", "description": "At most 100 characters."},
                    "notes": {"type": "string", "description": "At most 2000 characters."},
                    "completedManually": {"type": "boolean"},
                    "userConfirmed": {"type": "boolean", "description": "Set true only when the runner explicitly confirmed in chat that you may change their own item."},
                }),
                &["date", "kind", "title"],
            ),
            PLAN_SCOPE,
            false,
        ),
        writing(
            tool(
                "delete_planned_workout",
                "Delete a planned workout",
                "Delete a Planned Workout you created (author AI). Workouts written by the runner cannot be deleted by you; the call is refused.".into(),
                json!({"id": {"type": "string", "description": "Workout id from get_plan."}}),
                &["id"],
            ),
            PLAN_SCOPE,
            true,
        ),
        writing(
            tool(
                "upsert_training_phase",
                "Create or update a training phase",
                "Create a Training Phase (omit id) or update one (pass its id from get_plan). Everything you create is labelled AI. A phase the runner wrote themselves is changed only if the runner explicitly asked you to in this chat; then pass userConfirmed=true, otherwise the call is refused. startDate and endDate are inclusive YYYY-MM-DD.".into(),
                json!({
                    "id": {"type": "string", "description": "Existing phase id to update; omit to create."},
                    "name": {"type": "string", "description": "Required, at most 100 characters."},
                    "startDate": {"type": "string", "description": "YYYY-MM-DD."},
                    "endDate": {"type": "string", "description": "YYYY-MM-DD, not before startDate."},
                    "notes": {"type": "string", "description": "At most 2000 characters."},
                    "userConfirmed": {"type": "boolean", "description": "Set true only when the runner explicitly confirmed in chat that you may change their own item."},
                }),
                &["name", "startDate", "endDate"],
            ),
            PLAN_SCOPE,
            false,
        ),
        writing(
            tool(
                "delete_training_phase",
                "Delete a training phase",
                "Delete a Training Phase you created (author AI). Phases written by the runner cannot be deleted by you; the call is refused.".into(),
                json!({"id": {"type": "string", "description": "Phase id from get_plan."}}),
                &["id"],
            ),
            PLAN_SCOPE,
            true,
        ),
        writing(
            tool(
                "sync_garmin",
                "Pull new runs from Garmin",
                "Pull the runner's new runs from Garmin now (incremental: continues from the last finished sync, no date range, no history backfill). It uses the same job as the web app's Garmin button. Limited to one call per 5 minutes per account. It waits up to 30 seconds: if the sync finishes you get the Import Result counts (imported, duplicate, unsupported, failed); if not you get a jobId, then call get_sync_status with it instead of calling this again. Errors that mention Settings mean the runner must set or renew the Garmin API key there.".into(),
                json!({}),
                &[],
            ),
            "garmin:sync",
            false,
        ),
        {
            let mut status = tool(
                "get_sync_status",
                "Get Garmin sync status",
                "Get the state and Import Result counts (found, imported, duplicate, unsupported, failed) of a Garmin sync job, and when the last successful sync finished. Pass the jobId from sync_garmin; omit it for the latest job. state is queued, running, succeeded, partial or failed; poll again while it is queued or running.".into(),
                json!({"jobId": {"type": "string", "description": "Job id from sync_garmin; omit for the latest job."}}),
                &[],
            );
            // Read-only status: a token with either scope may poll the job it started.
            status["_scope"] = json!("activities:read garmin:sync");
            status
        },
    ]
}
