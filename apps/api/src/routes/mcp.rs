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
    plan::plan_range,
    runs::list_value,
};
use crate::{
    app::AppState,
    db::{self, OAuthGrant},
    runs::{export, history},
};

const SUPPORTED_VERSIONS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];
/// Claude drops tool results above roughly this many characters.
const RESULT_CHAR_LIMIT: usize = 150_000;
const READ_SCOPE: &str = "activities:read";

const READING_RULES: &str = "Reading rules: every value has provenance. A Recorded Metric was measured by the device. A Derived Analysis was computed by Runner's Garage (segments, lap and zone statistics, thresholds, extremes). Anything else is unknown, so never present it as measured. A threshold whose status is Low Confidence or Insufficient Data is a rough estimate or missing, never an exact number. State measured facts first, then give coaching interpretation clearly labelled as your own.";

pub fn router() -> Router<AppState> {
    // Other methods get axum's 405: this server offers no GET stream and keeps no session.
    Router::new().route("/mcp", post(handle))
}

fn challenge(origin: &str, error: Option<&str>) -> HeaderValue {
    let metadata = format!("{origin}/.well-known/oauth-protected-resource/mcp");
    let text = match error {
        Some("insufficient_scope") => format!(
            r#"Bearer error="insufficient_scope", scope="{READ_SCOPE}", resource_metadata="{metadata}""#
        ),
        Some(error) => format!(
            r#"Bearer error="{error}", resource_metadata="{metadata}", scope="{DEFAULT_SCOPE}""#
        ),
        None => format!(r#"Bearer resource_metadata="{metadata}", scope="{DEFAULT_SCOPE}""#),
    };
    HeaderValue::from_str(&text).expect("challenge is ASCII")
}

fn denied(status: StatusCode, origin: &str, error: Option<&str>) -> Response {
    (
        status,
        [(header::WWW_AUTHENTICATE, challenge(origin, error))],
    )
        .into_response()
}

async fn authenticate(
    state: &AppState,
    origin: &str,
    headers: &HeaderMap,
) -> Result<OAuthGrant, Box<Response>> {
    let unauthorized = |error| Box::new(denied(StatusCode::UNAUTHORIZED, origin, error));
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| {
            let (scheme, token) = value.split_once(' ')?;
            scheme.eq_ignore_ascii_case("bearer").then_some(token.trim())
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
        axum::Json(json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}})),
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
    let granted = |scope: &str| grant.scope.split(' ').any(|item| item == scope);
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
                    "instructions": "Read-only access to one runner's Run Activities, lactate-threshold estimates and training plan. Start with list_activities, read laps and segments from get_activity before asking for samples.",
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
                return rpc_error(
                    StatusCode::OK,
                    id,
                    -32602,
                    &format!("Unknown tool: {name}"),
                );
            };
            if !granted(tool["_scope"].as_str().unwrap_or("")) {
                return denied(StatusCode::FORBIDDEN, origin, Some("insufficient_scope"));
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
    let failure = |message: String| {
        json!({"content": [{"type": "text", "text": message}], "isError": true})
    };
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
    serde_json::from_value(if value.is_null() { json!({}) } else { value.clone() })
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
        _ => Err(format!("Unknown tool: {name}")),
    }
}

fn tool(name: &str, title: &str, description: String, properties: Value, required: &[&str]) -> Value {
    json!({
        "name": name,
        "title": title,
        "description": format!("{description} {READING_RULES}"),
        "inputSchema": {"type": "object", "properties": properties, "required": required, "additionalProperties": false},
        "annotations": {"readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false},
        "_scope": READ_SCOPE,
    })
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
    ]
}
