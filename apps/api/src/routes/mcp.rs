//! Remote MCP server (Streamable HTTP, stateless JSON responses) for Claude connectors.
//! Every request needs an OAuth access token bound to this resource; the owner is the token's user.
use std::{
    borrow::Cow,
    sync::{Arc, LazyLock},
};

use axum::{
    Router,
    body::Body,
    extract::{Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, header, request::Parts},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::post_service,
};
use chrono::NaiveDate;
use rmcp::{
    ErrorData as McpError, RoleServer, ServerHandler,
    model::{
        CacheScope, CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock,
        DiscoverResult, Implementation, InitializeRequestParams, InitializeResult, ListToolsResult,
        PaginatedRequestParams, ProtocolVersion, ServerCapabilities, ServerConfig, Tool as McpTool,
    },
    service::RequestContext,
    transport::streamable_http_server::{
        StreamableHttpServerConfig, StreamableHttpService, session::never::NeverSessionManager,
    },
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::{
    field_test::{save_run, window_start},
    oauth::{PLAN_SCOPE, READ_SCOPE, SYNC_SCOPE, mcp_resource, supported_scope},
    plan::{
        BatchError, PhaseBody, PlanOp, WorkoutBody, Writer, apply_plan_ops, error_text, plan_range,
        remove_phase, remove_workout, save_phase, save_workout,
    },
    runs::list_value,
};
use crate::{
    app::AppState,
    db::{self, OAuthGrant},
    error::ApiError,
    garmin::GarminError,
    garmin_sync::{self, JobError, JobState, Kind, SyncError},
    runs::{
        export,
        field_test_current::{self, Selection, SetError},
    },
};

static SUPPORTED_VERSIONS: [ProtocolVersion; 1] = [ProtocolVersion::V_2026_07_28];
const MAX_BODY_BYTES: usize = 4 * 1024 * 1024;
const DISCOVER_TTL_MS: u64 = 300_000;
const TOOLS_TTL_MS: u64 = 60_000;
const INSTRUCTIONS: &str = "Access to one runner's Run Activities, current Field-test Threshold (LTHR, pace, source, test date and the heart-rate zone edges from it) and training plan; there are no LT1/LT2 estimates. Depending on the granted scopes it can also write the plan (always labelled AI), save an LT Test Run as the Field-test Threshold, set the threshold with a reason (labelled AI-set on the web) and pull new runs from Garmin. Start with list_activities, read laps and segments from get_activity before asking for samples. When you change several plan items at once (a training block, a reshuffle), use apply_plan_changes: up to 100 operations, all or nothing, instead of many single-item calls. Never change or delete the owner's own plan items, and never set a threshold, unless the owner asked you to in this chat.";
/// Claude drops tool results above roughly this many characters.
const RESULT_CHAR_LIMIT: usize = 150_000;
const READING_RULES: &str = "Reading rules: every value has provenance. A Recorded Metric is a value present in the FIT, including values the device computed; it is not a direct physiological measurement. A Device-reported Threshold is a threshold or setting the device wrote in the FIT; it is not a Field-test Threshold. A Derived Analysis was computed by Runner's Garage from the activity data (segments, lap and zone statistics, extremes, the Field-test Threshold of an LT Test Run). The runner's current Field-test Threshold (LTHR and pace at lactate threshold) has a source: latest-test, average-of-two, manual (typed by the runner) or ai (set by an AI assistant through set_lt_threshold with a reason; the web labels it as AI-set and the runner can change or remove it). Anything else is unknown, so never present it as measured. State recorded facts first, then give coaching interpretation clearly labelled as your own.";

pub fn router(state: AppState) -> Router<AppState> {
    let service = StreamableHttpService::new(
        || Ok(RunnersGarage),
        Arc::new(NeverSessionManager::default()),
        StreamableHttpServerConfig::default()
            .with_legacy_session_mode(false)
            .with_json_response(true)
            .with_sse_keep_alive(None)
            .with_stateless_protocol_metadata_required(true)
            // Host and Origin are guarded by the ingress; rmcp's default allows loopback only.
            .disable_allowed_hosts()
            .with_max_request_body_bytes(MAX_BODY_BYTES),
    );
    // Other methods get axum's 405 before auth: this server offers no GET stream and keeps no session.
    Router::new().route(
        "/mcp",
        post_service(service).route_layer(middleware::from_fn_with_state(state, gate)),
    )
}

/// `scope` is what the client should request next: every supported scope on a 401, the grant plus the missing scope on a 403.
fn challenge(origin: &str, error: Option<&str>, scope: &str) -> HeaderValue {
    let metadata = format!("{origin}/.well-known/oauth-protected-resource/mcp");
    let text = match error {
        Some("insufficient_scope") => format!(
            r#"Bearer error="insufficient_scope", scope="{scope}", resource_metadata="{metadata}""#
        ),
        Some(error) => {
            format!(r#"Bearer error="{error}", resource_metadata="{metadata}", scope="{scope}""#)
        }
        None => format!(r#"Bearer resource_metadata="{metadata}", scope="{scope}""#),
    };
    HeaderValue::from_str(&text).expect("challenge is ASCII")
}

fn denied(status: StatusCode, origin: &str, error: Option<&str>, scope: &str) -> Response {
    (
        status,
        [(header::WWW_AUTHENTICATE, challenge(origin, error, scope))],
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
            &supported_scope(),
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

/// What the gate hands to the rmcp handler through the request extensions.
#[derive(Clone)]
struct Caller {
    state: AppState,
    grant: OAuthGrant,
}

/// A tool lists alternative scopes; any one grants the call.
fn granted(scope: &str, needed: &[&str]) -> bool {
    needed
        .iter()
        .any(|needed| scope.split(' ').any(|item| item == *needed))
}

/// The tool a `tools/call` body names, if any.
fn called_tool(body: &[u8]) -> Option<Tool> {
    let message: Value = serde_json::from_slice(body).ok()?;
    if message["method"] != "tools/call" {
        return None;
    }
    Tool::from_name(message["params"]["name"].as_str()?)
}

/// Our auth in front of rmcp: bearer token, audience binding and the 403 scope challenge, for every request.
async fn gate(State(state): State<AppState>, request: Request, next: Next) -> Response {
    let Some(origin) = state.app_origin.as_deref() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let grant = match authenticate(&state, origin, request.headers()).await {
        Ok(grant) => grant,
        Err(response) => return *response,
    };
    let (mut parts, body) = request.into_parts();
    let Ok(bytes) = axum::body::to_bytes(body, MAX_BODY_BYTES).await else {
        return StatusCode::PAYLOAD_TOO_LARGE.into_response();
    };
    if let Some(tool) = called_tool(&bytes)
        && !granted(&grant.scope, tool.scopes())
    {
        return denied(
            StatusCode::FORBIDDEN,
            origin,
            Some("insufficient_scope"),
            &format!("{} {}", grant.scope, tool.scopes().join(" ")),
        );
    }
    parts.extensions.insert(Caller { state, grant });
    next.run(Request::from_parts(parts, Body::from(bytes)))
        .await
}

fn caller(context: &RequestContext<RoleServer>) -> Result<Caller, McpError> {
    context
        .extensions
        .get::<Parts>()
        .and_then(|parts| parts.extensions.get::<Caller>())
        .cloned()
        .ok_or_else(|| McpError::internal_error("Missing caller grant", None))
}

static DEFINITIONS: LazyLock<Vec<(Tool, McpTool)>> = LazyLock::new(|| {
    tools()
        .into_iter()
        .map(|(tool, definition)| {
            (
                tool,
                serde_json::from_value(definition).expect("tool definition is a valid MCP tool"),
            )
        })
        .collect()
});

#[derive(Clone)]
struct RunnersGarage;

impl ServerHandler for RunnersGarage {
    fn get_info(&self) -> ServerConfig {
        let mut server_info = Implementation::new("runners-garage", env!("CARGO_PKG_VERSION"));
        server_info.title = Some("Runner's Garage".into());
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(server_info)
            .with_instructions(INSTRUCTIONS)
    }

    fn supported_protocol_versions(&self) -> Cow<'static, [ProtocolVersion]> {
        Cow::Borrowed(&SUPPORTED_VERSIONS)
    }

    /// There is no handshake: every request carries its own version.
    async fn initialize(
        &self,
        request: InitializeRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<InitializeResult, McpError> {
        Err(McpError::unsupported_protocol_version(
            request.protocol_version,
            &SUPPORTED_VERSIONS,
        ))
    }

    async fn discover(
        &self,
        _context: RequestContext<RoleServer>,
    ) -> Result<DiscoverResult, McpError> {
        Ok(
            DiscoverResult::from_server_info(SUPPORTED_VERSIONS.to_vec(), self.get_info())
                .with_ttl_ms(DISCOVER_TTL_MS)
                .with_cache_scope(CacheScope::Private),
        )
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, McpError> {
        let caller = caller(&context)?;
        let tools = DEFINITIONS
            .iter()
            .filter(|(tool, _)| granted(&caller.grant.scope, tool.scopes()))
            .map(|(_, definition)| definition.clone())
            .collect();
        Ok(ListToolsResult::with_all_items(tools)
            .with_ttl_ms(TOOLS_TTL_MS)
            .with_cache_scope(CacheScope::Private))
    }

    fn get_tool(&self, name: &str) -> Option<McpTool> {
        DEFINITIONS
            .iter()
            .find(|(tool, _)| tool.name() == name)
            .map(|(_, definition)| definition.clone())
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, McpError> {
        let caller = caller(&context)?;
        let Some(tool) = Tool::from_name(&request.name) else {
            return Err(McpError::invalid_params(
                format!("Unknown tool: {}", request.name),
                None,
            ));
        };
        // The gate answers with the HTTP challenge; this guards any body shape it did not parse.
        if !granted(&caller.grant.scope, tool.scopes()) {
            return Err(McpError::invalid_params("Insufficient scope", None));
        }
        let arguments = request.arguments.map_or(Value::Null, Value::Object);
        let outcome = call(&caller.state, caller.grant.user_id, tool, &arguments).await;
        Ok(tool_result(outcome).into())
    }
}

/// Success carries the JSON twice (text for the model, `structuredContent` for clients that use it).
fn tool_result(outcome: Result<Value, String>) -> CallToolResult {
    let failure = |message: String| CallToolResult::error(vec![ContentBlock::text(message)]);
    match outcome {
        Err(message) => failure(message),
        Ok(value) => {
            let text = value.to_string();
            if text.chars().count() > RESULT_CHAR_LIMIT {
                failure(format!(
                    "The result is larger than {RESULT_CHAR_LIMIT} characters. Narrow the request (a shorter date range, a smaller limit, or includeSamples=false) and call again."
                ))
            } else {
                let mut result = CallToolResult::success(vec![ContentBlock::text(text)]);
                result.structured_content = Some(value);
                result
            }
        }
    }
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

async fn call(state: &AppState, owner: Uuid, tool: Tool, args: &Value) -> Result<Value, String> {
    match tool {
        Tool::ListActivities => {
            let args: ListArguments = arguments(args)?;
            let limit = args.limit.unwrap_or(20);
            if !(1..=100).contains(&limit) {
                return Err("limit must be between 1 and 100.".into());
            }
            let from = args.from.as_deref().map(day).transpose()?;
            let to = args.to.as_deref().map(day).transpose()?;
            let page = list_value(&state.db, owner, limit, 0, false, (from, to))
                .await
                .map_err(error_text)?;
            Ok(json!({"activities": page["items"], "total": page["total"], "limit": limit}))
        }
        Tool::GetActivity => {
            let args: ActivityArguments = arguments(args)?;
            let activity = Uuid::parse_str(&args.activity_id)
                .map_err(|_| "activityId must be an id from list_activities.".to_owned())?;
            export::coach_document(&state.db, owner, activity, args.include_samples)
                .await
                .map_err(error_text)
        }
        Tool::GetActivitySamples => {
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
            .map_err(error_text)?
        }
        Tool::GetThresholds => export::field_test_threshold(&state.db, owner)
            .await
            .map_err(error_text),
        Tool::SetLtTestRun => {
            let args: LtTestRunArguments = arguments(args)?;
            let activity = Uuid::parse_str(&args.activity_id)
                .map_err(|_| "activityId must be an id from list_activities.".to_owned())?;
            let start = window_start(args.window_start_minute).map_err(error_text)?;
            save_run(state, owner, activity, start, args.confirm)
                .await
                .map_err(error_text)
        }
        Tool::SetLtThreshold => {
            let args: LtThresholdArguments = arguments(args)?;
            if args.reason.trim().is_empty() {
                return Err("reason is required: say why the threshold is set.".into());
            }
            field_test_current::set(
                &state.db,
                owner,
                Selection::Ai {
                    lthr_bpm: args.lthr_bpm,
                    lt_pace_seconds_per_km: args.lt_pace_seconds_per_km,
                    reason: args.reason,
                },
            )
            .await
            .map_err(|error| match error {
                SetError::Database(_) => error_text(ApiError::database_error()),
                _ => "Give lthrBpm (80-230) and/or ltPaceSecondsPerKm (120-900) and a reason of at most 500 characters.".to_owned(),
            })?;
            export::field_test_threshold(&state.db, owner)
                .await
                .map_err(error_text)
        }
        Tool::GetPlan => {
            let args: PlanArguments = arguments(args)?;
            plan_range(&state.db, owner, &args.from, &args.to)
                .await
                .map_err(error_text)
        }
        Tool::UpsertPlannedWorkout => {
            let (item, writer, body) = plan_write::<WorkoutBody>(args)?;
            save_workout(&state.db, owner, item.as_deref(), body, writer)
                .await
                .map_err(error_text)
        }
        Tool::UpsertTrainingPhase => {
            let (item, writer, body) = plan_write::<PhaseBody>(args)?;
            save_phase(&state.db, owner, item.as_deref(), body, writer)
                .await
                .map_err(error_text)
        }
        Tool::ApplyPlanChanges => apply_plan_changes(state, owner, args).await,
        Tool::DeletePlannedWorkout | Tool::DeleteTrainingPhase => {
            let args: DeleteArguments = arguments(args)?;
            let writer = Writer::Ai {
                user_confirmed: false,
            };
            let removed = if tool == Tool::DeletePlannedWorkout {
                remove_workout(&state.db, owner, &args.id, writer).await
            } else {
                remove_phase(&state.db, owner, &args.id, writer).await
            };
            removed.map_err(error_text)?;
            Ok(json!({"deleted": true, "id": args.id}))
        }
        Tool::SyncGarmin => {
            let _: NoArguments = arguments(args)?;
            sync_garmin(state, owner).await
        }
        Tool::GetSyncStatus => {
            let args: StatusArguments = arguments(args)?;
            let owner = owner.to_string();
            let failed = |_| error_text(ApiError::database_error());
            match args.job_id {
                None => garmin_sync::latest_job(state, &owner)
                    .await
                    .map(|latest| json!(latest))
                    .map_err(failed),
                Some(job) => {
                    let job = Uuid::parse_str(&job).map_err(|_| {
                        "jobId must be an id from sync_garmin or get_sync_status.".to_owned()
                    })?;
                    garmin_sync::job_status(state, &owner, job)
                        .await
                        .map_err(failed)?
                        .map(|job| json!({"job": job}))
                        .ok_or_else(|| error_text(ApiError::not_found()))
                }
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct LtTestRunArguments {
    activity_id: String,
    window_start_minute: Option<f64>,
    #[serde(default)]
    confirm: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct LtThresholdArguments {
    lthr_bpm: Option<f64>,
    lt_pace_seconds_per_km: Option<f64>,
    reason: String,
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

const KEY_HELP: &str = "ยังไม่มี Garmin API key หรือ key หมดอายุ ถูกปฏิเสธ หรืออ่านไม่ได้: ให้ผู้ใช้ไปที่ Settings แล้วตั้งค่า key ใหม่ในส่วนเชื่อมต่อ Garmin จากนั้นลองใหม่ / There is no valid Garmin API key (missing, expired, rejected or unreadable). Ask the user to set a new key in Settings, in the Garmin connection section, then try again.";

/// Incremental pull through the same job as the web button; waits for it up to the configured time.
async fn sync_garmin(state: &AppState, owner: Uuid) -> Result<Value, String> {
    let owner = owner.to_string();
    let failed = |_| error_text(ApiError::database_error());
    if !garmin_sync::has_usable_key(state, &owner)
        .await
        .map_err(failed)?
    {
        return Err(KEY_HELP.into());
    }
    if let Err(seconds) = garmin_sync::claim_incremental_sync(state, &owner)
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
                GarminError::NotConfigured
                | GarminError::KeyRejected
                | GarminError::NotConnected
                | GarminError::KeyUnreadable,
            ) => KEY_HELP.to_owned(),
            SyncError::Garmin(error) => error_text(error.into()),
            SyncError::Invalid(message) => message.to_owned(),
        })?;
    let job = garmin_sync::wait_for_job(state, &owner, started.id, state.auth.garmin.mcp_sync_wait)
        .await
        .map_err(failed)?;
    match (job.state, job.error) {
        (JobState::Queued | JobState::Running, _) => Ok(json!({
            "completed": false, "jobId": job.id, "state": job.state,
            "message": "The sync is still running. Call get_sync_status with this jobId in a few seconds; do not call sync_garmin again.",
        })),
        (
            JobState::Failed,
            Some(
                JobError::KeyRejected
                | JobError::NotConnected
                | JobError::NotConfigured
                | JobError::KeyUnreadable,
            ),
        ) => Err(KEY_HELP.into()),
        (JobState::Failed, error) => Err(format!(
            "The Garmin sync failed ({}). Tell the user; they can retry from the web app.",
            error.map_or("unknown error", JobError::code)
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

const OP_NAMES: &str = "op must be upsert_workout, upsert_phase, delete_workout or delete_phase.";

/// One entry of `apply_plan_changes`: `op` names the single-item tool whose fields the rest follows.
fn plan_op(value: &Value) -> Result<PlanOp, String> {
    let mut fields = value
        .as_object()
        .cloned()
        .ok_or("Each operation must be an object.")?;
    let op = fields
        .remove("op")
        .and_then(|op| op.as_str().map(str::to_owned))
        .ok_or(OP_NAMES)?;
    let ref_key = if op.starts_with("upsert_") {
        fields
            .remove("ref")
            .map(|key| {
                key.as_str()
                    .map(str::to_owned)
                    .ok_or("ref must be a string.")
            })
            .transpose()?
    } else {
        None
    };
    let fields = Value::Object(fields);
    match op.as_str() {
        "upsert_workout" => {
            let (item, writer, body) = plan_write::<WorkoutBody>(&fields)?;
            Ok(PlanOp::Workout {
                item,
                ref_key,
                body,
                writer,
            })
        }
        "upsert_phase" => {
            let (item, writer, body) = plan_write::<PhaseBody>(&fields)?;
            Ok(PlanOp::Phase {
                item,
                ref_key,
                body,
                writer,
            })
        }
        "delete_workout" => Ok(PlanOp::DeleteWorkout {
            item: arguments::<DeleteArguments>(&fields)?.id,
        }),
        "delete_phase" => Ok(PlanOp::DeletePhase {
            item: arguments::<DeleteArguments>(&fields)?.id,
        }),
        _ => Err(OP_NAMES.into()),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BatchArguments {
    operations: Vec<Value>,
}

const MAX_BATCH_OPERATIONS: usize = 100;

async fn apply_plan_changes(state: &AppState, owner: Uuid, args: &Value) -> Result<Value, String> {
    let args: BatchArguments = arguments(args)?;
    if !(1..=MAX_BATCH_OPERATIONS).contains(&args.operations.len()) {
        return Err(format!(
            "operations must hold 1-{MAX_BATCH_OPERATIONS} items; you sent {}. Nothing was saved.",
            args.operations.len()
        ));
    }
    let ops = args.operations.iter().map(plan_op).collect();
    apply_plan_ops(&state.db, owner, ops)
        .await
        .map_err(|error| match error {
            BatchError::Failed(error) => error_text(error),
            BatchError::Rejected(failures) => format!(
                "INVALID_PLAN_BATCH: nothing was saved. {}",
                json!({"errors": failures.iter().map(|(index, reason)| json!({"index": index, "reason": reason})).collect::<Vec<_>>()})
            ),
        })
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Tool {
    ListActivities,
    GetActivity,
    GetActivitySamples,
    GetThresholds,
    SetLtTestRun,
    SetLtThreshold,
    GetPlan,
    UpsertPlannedWorkout,
    DeletePlannedWorkout,
    UpsertTrainingPhase,
    DeleteTrainingPhase,
    ApplyPlanChanges,
    SyncGarmin,
    GetSyncStatus,
}

impl Tool {
    const ALL: [Tool; 14] = [
        Tool::ListActivities,
        Tool::GetActivity,
        Tool::GetActivitySamples,
        Tool::GetThresholds,
        Tool::SetLtTestRun,
        Tool::SetLtThreshold,
        Tool::GetPlan,
        Tool::UpsertPlannedWorkout,
        Tool::DeletePlannedWorkout,
        Tool::UpsertTrainingPhase,
        Tool::DeleteTrainingPhase,
        Tool::ApplyPlanChanges,
        Tool::SyncGarmin,
        Tool::GetSyncStatus,
    ];

    fn name(self) -> &'static str {
        match self {
            Tool::ListActivities => "list_activities",
            Tool::GetActivity => "get_activity",
            Tool::GetActivitySamples => "get_activity_samples",
            Tool::GetThresholds => "get_thresholds",
            Tool::SetLtTestRun => "set_lt_test_run",
            Tool::SetLtThreshold => "set_lt_threshold",
            Tool::GetPlan => "get_plan",
            Tool::UpsertPlannedWorkout => "upsert_planned_workout",
            Tool::DeletePlannedWorkout => "delete_planned_workout",
            Tool::UpsertTrainingPhase => "upsert_training_phase",
            Tool::DeleteTrainingPhase => "delete_training_phase",
            Tool::ApplyPlanChanges => "apply_plan_changes",
            Tool::SyncGarmin => "sync_garmin",
            Tool::GetSyncStatus => "get_sync_status",
        }
    }

    fn from_name(name: &str) -> Option<Tool> {
        Tool::ALL.into_iter().find(|tool| tool.name() == name)
    }

    /// A token holding any one of these scopes may call the tool, and only then is it listed.
    fn scopes(self) -> &'static [&'static str] {
        match self {
            Tool::SetLtTestRun
            | Tool::SetLtThreshold
            | Tool::UpsertPlannedWorkout
            | Tool::DeletePlannedWorkout
            | Tool::UpsertTrainingPhase
            | Tool::DeleteTrainingPhase
            | Tool::ApplyPlanChanges => &[PLAN_SCOPE],
            Tool::SyncGarmin => &[SYNC_SCOPE],
            // Read-only status: a token with either scope may poll the job it started.
            Tool::GetSyncStatus => &[READ_SCOPE, SYNC_SCOPE],
            _ => &[READ_SCOPE],
        }
    }
}

fn tool(
    tool: Tool,
    title: &str,
    description: String,
    properties: Value,
    required: &[&str],
) -> (Tool, Value) {
    (
        tool,
        json!({
            "name": tool.name(),
            "title": title,
            "description": format!("{description} {READING_RULES}"),
            "inputSchema": {"type": "object", "properties": properties, "required": required, "additionalProperties": false},
            "annotations": {"readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false},
        }),
    )
}

/// Switches a tool built by `tool` to the write annotations.
fn writing((tool, mut definition): (Tool, Value), destructive: bool) -> (Tool, Value) {
    definition["annotations"] = json!({"readOnlyHint": false, "destructiveHint": destructive, "idempotentHint": false, "openWorldHint": false});
    (tool, definition)
}

/// Tool order is stable.
fn tools() -> Vec<(Tool, Value)> {
    vec![
        tool(
            Tool::ListActivities,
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
            Tool::GetActivity,
            "Get one run activity",
            "Get the AI-coach JSON (schemaVersion 2.2.0) for one Run Activity: summary, laps, segments, quality, the current Field-test Threshold with zone edges, interval extremes, lap statistics, heart-rate zones, the matched Planned Workout and a provenance map. Read laps and segments first. Samples are omitted by default; set includeSamples=true only when laps and segments cannot answer the question. Samples are 30-second aggregated intervals, can be large, and a result over the size limit is refused.".into(),
            json!({
                "activityId": {"type": "string", "description": "Activity id from list_activities."},
                "includeSamples": {"type": "boolean", "description": "Add 30-second sample intervals. Default false."},
            }),
            &["activityId"],
        ),
        tool(
            Tool::GetActivitySamples,
            "Get activity samples",
            "Get raw time-series for a window of one Run Activity. Read laps and segments with get_activity first, then request narrow windows around what you need: one call returns at most 1200 rows, so the window may span at most 1200 s at 1 s, 6000 s at 5 s, 12000 s at 10 s, 36000 s at 30 s; a wider request is refused, never truncated. resolutionSeconds=1 returns the recorded records as stored. 5, 10 and 30 aggregate time-weighted per interval, split at lap, segment, pause and gap boundaries, with min and max per metric. Missing metrics are null, never filled; timerRunning=false marks paused time, and interruptions lists the pauses and recording gaps inside the window. fromElapsed and toElapsed are seconds since the activity start; the window is half-open, [fromElapsed, toElapsed).".into(),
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
            Tool::GetThresholds,
            "Get Field-test Threshold",
            "Get the runner's current Field-test Threshold: current.lthrBpm, current.ltPaceSecondsPerKm, current.source (latest-test, average-of-two, manual or ai), current.testedAt (run date of the test, null for typed values), current.note (why the value deserves care: a window the runner chose, or a result the runner confirmed although the data was incomplete; null otherwise), and the heart-rate zone edges (zoneEdgesBpm) computed from the LTHR. current is null when the runner has no test or typed value yet. It comes from a field test run, not a blood-lactate measurement.".into(),
            json!({}),
            &[],
        ),
        writing(
            tool(
                Tool::SetLtTestRun,
                "Save an LT Test Run",
                "Save one Run Activity as an LT Test Run with the same rule as the web app: the test window is found from the laps, or from windowStartMinute (a minute of the run, 0 or more) when the laps do not show it. The result becomes the latest Field-test Threshold. If the result needs confirmation the call is refused with LT_TEST_NEEDS_CONFIRMATION; ask the runner, and only if they agree call again with confirm=true. A run with no usable result is refused. Returns the saved test and the current Field-test Threshold.".into(),
                json!({
                    "activityId": {"type": "string", "description": "Activity id from list_activities."},
                    "windowStartMinute": {"type": "number", "minimum": 0, "description": "Test start in minutes of the run, when the laps do not show it."},
                    "confirm": {"type": "boolean", "description": "Set true only when the runner agreed to keep a result that needs confirmation."},
                }),
                &["activityId"],
            ),
            false,
        ),
        writing(
            tool(
                Tool::SetLtThreshold,
                "Set the Field-test Threshold",
                "Set the runner's current Field-test Threshold by hand, only when the runner asked you to in this chat. Give lthrBpm (80-230) and/or ltPaceSecondsPerKm (120-900) and a non-empty reason (at most 500 characters); a call without a reason is refused. It is stored with source ai, shown as AI-set on the web, and the runner can change or remove it. Returns the current Field-test Threshold with its zone edges.".into(),
                json!({
                    "lthrBpm": {"type": "number", "minimum": 80, "maximum": 230},
                    "ltPaceSecondsPerKm": {"type": "number", "minimum": 120, "maximum": 900},
                    "reason": {"type": "string", "minLength": 1, "maxLength": 500, "description": "Why the threshold is set."},
                }),
                &["reason"],
            ),
            false,
        ),
        tool(
            Tool::GetPlan,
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
                Tool::UpsertPlannedWorkout,
                "Create or update a planned workout",
                "Create a Planned Workout (omit id) or update one (pass its id from get_plan). Everything you create is labelled AI in the runner's calendar. You may update workouts you created freely. A workout the runner wrote themselves is changed only if the runner explicitly asked you to in this chat; then pass userConfirmed=true, otherwise the call is refused. Run workouts are matched to Run Activities automatically. date is YYYY-MM-DD; kind is Run, Strength or Rest; completedManually applies to Strength only.".into(),
                json!({
                    "id": {"type": "string", "description": "Existing workout id to update; omit to create."},
                    "date": {"type": "string", "description": "YYYY-MM-DD."},
                    "kind": {"type": "string", "enum": ["Run", "Strength", "Rest"]},
                    "slot": {"type": "string", "description": "Optional time of day label, at most 100 characters."},
                    "title": {"type": "string", "description": "Required, at most 200 characters."},
                    "purpose": {"type": "string", "description": "Optional: what this workout is for, a short phrase, at most 200 characters."},
                    "targetDurationSeconds": {"type": "integer", "minimum": 1, "maximum": 86400},
                    "targetDistanceMeters": {"type": "integer", "minimum": 1, "maximum": 1000000},
                    "intensity": {"type": "string", "description": "At most 100 characters."},
                    "notes": {"type": "string", "description": "At most 2000 characters."},
                    "completedManually": {"type": "boolean"},
                    "userConfirmed": {"type": "boolean", "description": "Set true only when the runner explicitly confirmed in chat that you may change their own item."},
                }),
                &["date", "kind", "title"],
            ),
            false,
        ),
        writing(
            tool(
                Tool::DeletePlannedWorkout,
                "Delete a planned workout",
                "Delete a Planned Workout you created (author AI). Workouts written by the runner cannot be deleted by you; the call is refused.".into(),
                json!({"id": {"type": "string", "description": "Workout id from get_plan."}}),
                &["id"],
            ),
            true,
        ),
        writing(
            tool(
                Tool::UpsertTrainingPhase,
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
            false,
        ),
        writing(
            tool(
                Tool::ApplyPlanChanges,
                "Apply many plan changes at once",
                "Apply 1-100 plan changes in one call, all or nothing: use it instead of repeated single-item calls whenever you change several Planned Workouts or Training Phases (for example a whole training block). Each operation has op (upsert_workout, upsert_phase, delete_workout or delete_phase) and the same fields as the matching single-item tool (id to update, omit it to create; userConfirmed as there). Every operation is checked first with the same rules as the single-item tools (AI label, the runner's own items need userConfirmed to be edited and can never be deleted by you); if any operation fails nothing is saved and the error lists each failing operation as {index, reason} (index counts from 0), so fix those and send the whole batch again. To create things that point at each other (a phase and its workouts) or to change an item right after creating it, give the creating upsert a ref of your choice (a unique short key, not an id) and use that ref as id in later operations of the same batch; a ref that is unknown or used before it is created fails the batch. Returns the created, updated and deleted ids per operation index, and refs mapping each ref to its new id.".into(),
                json!({
                    "operations": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": 100,
                        "items": {
                            "type": "object",
                            "properties": {
                                "op": {"type": "string", "enum": ["upsert_workout", "upsert_phase", "delete_workout", "delete_phase"]},
                                "id": {"type": "string", "description": "Existing item id, or a ref created earlier in this batch, to update or delete; omit to create."},
                                "ref": {"type": "string", "description": "Upserts that create: your key for the new item, for later operations in this batch to use as id."},
                                "date": {"type": "string", "description": "upsert_workout: YYYY-MM-DD."},
                                "kind": {"type": "string", "enum": ["Run", "Strength", "Rest"], "description": "upsert_workout."},
                                "slot": {"type": "string", "description": "upsert_workout: optional time of day label, at most 100 characters."},
                                "title": {"type": "string", "description": "upsert_workout: required, at most 200 characters."},
                                "purpose": {"type": "string", "description": "upsert_workout: what this workout is for, a short phrase, at most 200 characters."},
                                "targetDurationSeconds": {"type": "integer", "minimum": 1, "maximum": 86400},
                                "targetDistanceMeters": {"type": "integer", "minimum": 1, "maximum": 1000000},
                                "intensity": {"type": "string", "description": "upsert_workout: at most 100 characters."},
                                "notes": {"type": "string", "description": "At most 2000 characters."},
                                "completedManually": {"type": "boolean", "description": "upsert_workout: Strength only."},
                                "name": {"type": "string", "description": "upsert_phase: required, at most 100 characters."},
                                "startDate": {"type": "string", "description": "upsert_phase: YYYY-MM-DD."},
                                "endDate": {"type": "string", "description": "upsert_phase: YYYY-MM-DD, not before startDate."},
                                "userConfirmed": {"type": "boolean", "description": "upserts only: true only when the runner explicitly confirmed in chat that you may change their own item."},
                            },
                            "required": ["op"],
                        },
                    },
                }),
                &["operations"],
            ),
            true,
        ),
        writing(
            tool(
                Tool::DeleteTrainingPhase,
                "Delete a training phase",
                "Delete a Training Phase you created (author AI). Phases written by the runner cannot be deleted by you; the call is refused.".into(),
                json!({"id": {"type": "string", "description": "Phase id from get_plan."}}),
                &["id"],
            ),
            true,
        ),
        writing(
            tool(
                Tool::SyncGarmin,
                "Pull new runs from Garmin",
                "Pull the runner's new runs from Garmin now (incremental: continues from the last finished sync, or the last 30 days on the first sync, no date range, no history backfill). It uses the same job as the web app's Garmin button. Limited to one call per 5 minutes per account. It waits up to 30 seconds: if the sync finishes you get the Import Result counts (imported, duplicate, unsupported, failed); if not you get a jobId, then call get_sync_status with it instead of calling this again. Errors that mention Settings mean the runner must set or renew the Garmin API key there.".into(),
                json!({}),
                &[],
            ),
            false,
        ),
        tool(
            Tool::GetSyncStatus,
            "Get Garmin sync status",
            "Get the state, Import Result counts (found, imported, duplicate, unsupported, failed) the failures list (garminActivityId plus a reason code such as DOWNLOAD_HTTP_403 or INVALID_FIT) and the skipped list (same shape; reason NOT_RUNNING_TYPE:<garmin typeKey> is final, any other code such as UNSUPPORTED_* is retried by the next sync or backfill that lists the activity) of a Garmin sync job, and when the last successful sync finished. Pass the jobId from sync_garmin; omit it for the latest job. state is queued, running, succeeded, partial or failed; poll again while it is queued or running.".into(),
            json!({"jobId": {"type": "string", "description": "Job id from sync_garmin; omit for the latest job."}}),
            &[],
        ),
    ]
}
