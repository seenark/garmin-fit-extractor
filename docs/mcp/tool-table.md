# MCP tool table and token baseline (garmin-fit-extractor-878.1)

Status: proposal for user approval. No MCP code changed. Phase 2 (M2) does not start until the table is approved.
Tokens below are approximate: tiktoken `o200k_base` (OpenAI tokenizer), no `ANTHROPIC_API_KEY` was available for `count_tokens`. Claude's tokenizer usually counts more tokens for the same text (expect roughly +10-25%); treat every token figure as a lower bound and re-measure with `count_tokens` in M6.

## 1. Baseline: current `tools/list`, all three scopes granted

Measured by serializing the real `tools()` output of `apps/api/src/routes/mcp.rs` (14 tools, compact JSON, `{"tools":[...]}`) in a throwaway unit test (removed afterwards).

| Metric | Value |
|---|---|
| Characters | **28,445** (all ASCII, = bytes) |
| Tokens (o200k_base, approx) | **6,222** (cl100k_base: 6,106) |
| Chars per token | **4.57** |
| Provenance rule `READING_RULES` | 898 chars, repeated in all 14 descriptions = 12,572 chars (44% of the list) |

Largest tools: `apply_plan_changes` 4,130 chars / 934 tok, `upsert_planned_workout` 2,666 / 579, `get_activity_samples` 2,499 / 563. The four single-item plan tools (`upsert_planned_workout`, `delete_planned_workout`, `upsert_training_phase`, `delete_training_phase`) cost 7,460 chars / 1,603 tok alone. The old `initialize` instructions (~1,300 chars, ~280 tok) are sent once per connect and are not in this count.

## 2. Final tool table (new design)

Design rules: one-sentence description saying when to use it; reading rules live once in server `instructions`; no `title` field (name is enough); only required parameters are required; optional parameters have a short description; tools listed in a fixed order below; `tools/list` shows only tools the token's scopes allow. Annotation columns are readOnlyHint / destructiveHint / idempotentHint / openWorldHint (T/F). Counts are compact JSON of the definition as drafted in the appendix (hand-written schemas; rmcp's `schemars` output will differ slightly, see section 5).

| Tool | When to use (description text) | Input (required → **bold**) | Output | Scope | Annotations (RO/DEST/IDEM/OPEN) | chars / tokens |
|---|---|---|---|---|---|---|
| `list_activities` | List the runner's Run Activities as summaries, newest first, to find activityId values. | from, to, limit, offset | {activities[], total, nextOffset|null}; per row id, start/end, processing status, summary | `activities:read` | T/F/T/F | 641 / 150 |
| `get_activity` | Get the coach JSON for one Run Activity (laps, segments, quality, threshold, zones, matched workout, provenance); read laps and segments before asking for samples. A Recorded Metric is not a measured physiological value, and a Derived Analysis is computed by Runner's Garage. | **activityId** | coach JSON schema 2.2.0 without samples (+ Shoe Usage once shoes ship) | `activities:read` | T/F/T/F | 593 / 126 |
| `get_activity_samples` | Get raw time-series rows for one narrow window of a Run Activity, after reading laps and segments. | **activityId**, **fromElapsed**, **toElapsed**, **resolutionSeconds**, metrics | {columns, rows[][], interruptions[]}; over the row cap the error names the largest allowed window | `activities:read` | T/F/T/F | 908 / 207 |
| `get_thresholds` | Get the runner's current Field-test Threshold (LTHR, pace, source, test date, note) and heart-rate zone edges. | none | {current|null, zoneEdgesBpm} | `activities:read` | T/F/T/F | 347 / 83 |
| `get_plan` | Get Planned Workouts with match state, Training Phases and weekly planned-versus-actual sums for a date range of at most 400 days. | **from**, **to** | {workouts[], phases[], weeks[]} (+ runTypes[] once shoes ship) | `activities:read` | T/F/T/F | 475 / 113 |
| `get_sync_status` | Get the state and Import Result of a Garmin sync job, or the latest job, and when the last sync succeeded. | jobId | {state, counts, failures[], skipped[], lastSuccessAt} | `activities:read OR garmin:sync` | T/F/T/F | 420 / 98 |
| `set_lt_test_run` | Save a Run Activity as an LT Test Run, which becomes the latest Field-test Threshold; if it returns LT_TEST_NEEDS_CONFIRMATION ask the runner before retrying with confirm=true. | **activityId**, windowStartMinute, confirm | {test, current threshold} | `plan:write` | F/F/F/F | 689 / 153 |
| `set_lt_threshold` | Set the current Field-test Threshold by hand, only when the runner asked you to in this chat; stored as source ai and the runner can change it. | lthrBpm, ltPaceSecondsPerKm, **reason** | {current threshold, zoneEdgesBpm} | `plan:write` | F/F/F/F | 570 / 139 |
| `apply_plan_changes` | Create, update or delete several Planned Workouts and Training Phases in one all-or-nothing call (1-100 operations); on any invalid operation nothing is saved and the error lists {index, reason}. | **operations** | {results[{index, op, id}], refs{ref:id}}; error: {failures[{index, reason}]} | `plan:write` | F/T/F/F | 1723 / 409 |
| `sync_garmin` | Pull the runner's new runs from Garmin now (incremental, once per 5 minutes); if it returns a jobId, call get_sync_status instead of retrying. | none | Import Result counts, or {jobId} after a 30 s wait | `garmin:sync` | F/F/F/T | 377 / 91 |

Totals: **6,743 chars / 1,569 tokens** for these 10 tools.

Behaviour decisions inside the table (each needs your approval):

1. **`get_activity` has no `includeSamples` parameter** (the spec said "samples unless asked"). Measured: with samples a 55-minute run is 110k-115k chars, always over the 40,000 cap, so the flag could never succeed on a real run; `get_activity_samples` is the only way to read samples. This also removes one parameter from the definition. Alternative: keep the flag (+~120 chars) and accept it only fails.
2. `list_activities` uses `offset` (not an opaque cursor): stateless, trivially testable. Result carries `total` and `nextOffset` (null at the end).
3. `get_activity` keeps one sentence of the provenance rule (two clauses: device value is not measured physiology; Derived Analysis is Runner's Garage's computation) for clients that ignore `instructions`.
4. `apply_plan_changes` keeps `ref` chaining, `userConfirmed` and the 100-operation limit. `destructiveHint: true` because it deletes workouts/phases. Failure result: `isError` with `failures: [{index, reason}]`, nothing applied.
5. `sync_garmin` gets `openWorldHint: true` (it calls Garmin; today every tool says false). `get_sync_status` stays listed for `activities:read` or `garmin:sync`.
6. No tool deletes activities, shoes or the account. Old tool names are removed without aliases.

### Server `instructions` (returned by `server/discover`)

```text
Runner's Garage: one runner's Run Activities, current Field-test Threshold, training plan and shoes. Every value has provenance. A Recorded Metric is present in the FIT, including values the device computed; it is not a direct physiological measurement. A Device-reported Threshold is a setting the device wrote; it is not a Field-test Threshold. A Derived Analysis was computed by Runner's Garage from the activity data (segments, lap and zone statistics, extremes, the result of an LT Test Run). The Field-test Threshold source is latest-test, average-of-two, manual (typed by the runner) or ai (set by an assistant with a reason; the runner can change it). Anything else is unknown: never present it as measured. State recorded facts first, then label coaching interpretation as your own. Start with list_activities, read laps and segments from get_activity, and request get_activity_samples only for a narrow window. Change several plan items in one apply_plan_changes call. Never change or delete the runner's own plan items, or set a threshold, unless they asked in this chat.
```

1082 chars / 219 tokens (sent once, not part of `tools/list`). Replaces the 898-char rule block copied into every tool and the old ~1,300-char initialize text. Proposed ceiling for a test on this string: 1,400 chars.

### Rule kept in `get_activity` (second sentence of its description)

> A Recorded Metric is not a measured physiological value, and a Derived Analysis is computed by Runner's Garage.

## 3. Shoe spec (j9z) pattern

Same pattern as above: one read tool, one batch write tool, ops inside the batch, no per-item tools, `destructiveHint: true` on batch writers. Shoes are an `activities:read` read and a `plan:write` write (j9z decision: no new scope).

| Tool | When to use (description text) | Input (required → **bold**) | Output | Scope | Annotations (RO/DEST/IDEM/OPEN) | chars / tokens |
|---|---|---|---|---|---|---|
| `list_shoes` | List the runner's shoes with total distance, activity count, last use, retired flag and Default Shoe settings. | includeRetired | {shoes[], defaults{general, byRunType{}}} | `activities:read` | T/F/T/F | 409 / 90 |
| `apply_shoe_changes` | Add or edit shoes, set which shoes an activity used, and set Default Shoes in one all-or-nothing call (1-100 operations); errors list {index, reason}. | **operations** | {results[{index, op, id}]}; no delete-shoe operation | `plan:write` | F/T/F/F | 1456 / 358 |

Rules the shoe spec must follow:

* `apply_shoe_changes` ops: `upsert_shoe` (no photo; can set `retired`, `startingDistanceMeters`), `set_run_shoes` (replaces all Shoe Usages of one activity; whole activity when `distanceMeters` omitted; stored as Manual source), `set_default_shoe` (general when `runType` omitted, otherwise by Run Type name; `shoeId: null` clears). No delete-shoe op. All-or-nothing, 1-100 operations, errors `{index, reason}`.
* `apply_plan_changes` gains ops `upsert_run_type` / `delete_run_type` (fields `name`, plus `id` to rename/delete; the existing `name` property is reused, so only the `op` enum grows) and every workout op accepts `runType` (a Run Type name; `null` clears; an unknown name rejects the whole batch with the list of existing Run Types in the error). Added definition cost about 420 chars / 100 tokens.
* `get_plan` result adds `runTypes[]`; `get_activity` result adds Shoe Usage. No schema change, no new tool.
* Description sentences state the rule once; provenance for shoes (Auto vs Manual usage) goes in the result data, not in descriptions.

Draft appendix B shows the exact shoe definitions.

## 4. Token budget

| Set | chars | tokens (o200k, approx) |
|---|---|---|
| New core tools (10) | 6,743 | 1,569 |
| + shoe tools (2) | 1,865 | 448 |
| + Run Type additions to `apply_plan_changes` | ~420 | ~100 |
| **Total `tools/list`, 12 tools, all scopes** | **~9,028** | **~2,117** |
| Baseline (14 tools, no shoes) | 28,445 | 6,222 |

Estimate with Claude's tokenizer at +25%: ~2,646. Well under the 5,000 target (ceiling 10,000). Reduction versus baseline even after adding shoes and Run Types: about 66% fewer tokens.

**Proposed character ceiling for the token-budget test** (`tools/list`, all scopes, serialized compact JSON): **14,000 chars** (= ~3,060 tokens at the measured 4.57 chars/token). Reasoning: expected ~9,028 chars from my hand-written schemas, +~30% headroom for rmcp/schemars-generated schema noise (`$schema`, `format`, nullable `type` arrays) before the first real measurement; 14,000 chars is 61% below the 28,445-char baseline and keeps the 5,000-token target with 1.6x slack. Tighten to measured size +10% once M3/M4 land. Hard stop in any case: 22,800 chars (5,000 tokens x 4.57). Before shoes ship (M3/M4 only) the ceiling can be 11,000.

## 5. Output limits, checked against real output

Method: throwaway HTTP test (router + disposable Postgres, removed afterwards) importing the fixtures `garmin_run`, `garmin_treadmill`, `garmin_lt_test`, `garmin_lt_drift`, `garmin_lt_pause`, `garmin_lt_forgot_lap2` and calling the current tools. The fixtures are synthetic: `garmin_run` is the short one, the `garmin_lt_*` runs are ~55 min (3,300 s) with laps.

| Output | Measured | vs proposal |
|---|---|---|
| `get_activity` (no samples) | 15,672 and 15,674 chars (short runs); 27,330-31,326 chars (55-min LT runs) | Under 40,000, but a 55-min run already uses 70-78% of the cap. A 2 h run with a lap per km will likely exceed it, and there is no narrower request for get_activity. **Proposal: keep 40,000 as the global cap, but have M3 measure a long real run and raise the cap to 60,000 if it is refused** (60k chars is ~13k tokens, still far under Claude's tool-result limit). |
| `get_activity` with samples | 18,577 (short) and 110,861-115,491 (55-min) | Over 40,000 for every real run, so drop the flag (decision 1 above). |
| `list_activities` | 6 activities = 10,914 chars => **~1,820 chars per row** (dominated by `coverage` objects, `processing` flags, `revisionId`). limit 10 ~ 18k; limit 50 ~ 91k | Default 10 fits. **Max 50 does not fit in 40,000 with today's row.** Proposal: slim the row to id, start/end, status (processing detail only when not ready) and the headline summary numbers (distance, duration, pace, HR, elevation) ~ 500-700 chars => 50 rows ~ 25-35k. If the row cannot be slimmed, set max 20 (~36k). |
| `get_activity_samples` 600 rows at 1 s | 119,713 chars for 600 rows = **~200 chars per row** (every row repeats 9 key names) | **600 rows does not fit in 40,000.** 40,000 chars = ~200 rows at 1 s. |
| `get_activity_samples` aggregated (5/10/30 s) | 68,719 chars for 120 rows (5 s), 70,237 for 120 rows (10 s), 64,978 for 110 rows (30 s) = **~570 chars per row** (min/max objects) | 40,000 chars = ~70 aggregated rows. |

Proposal for samples (all numbers are estimates from the per-row measurements; M3 must verify with a real test):

* Encode `rows` as arrays with one `columns` header (a 1 s row falls from ~200 to ~46 chars; 600 rows ~ 28k chars; an aggregated row with min/max from ~570 to ~150 chars). This keeps the **600 rows cap at 1 s**.
* Cap aggregated resolutions at 200 rows (window <= 1,000 s at 5 s, 2,000 s at 10 s, 6,000 s at 30 s; ~30k chars). The current cap table (1,200/6,000/12,000/36,000 s) halves/shrinks accordingly.
* If columnar rows are rejected, lower the row cap to 150 at 1 s (~30k chars) and 60 aggregated (~34k chars).
* Error text names the largest allowed `toElapsed` for the requested resolution (already specified).

Other caps are confirmed as sensible: list default 10 / `limit` max 50 (with the slim row), 100 operations per batch (a batch request is ~120-250 chars per operation, so 100 ops is well under any input limit; the result is ids only).

## 6. rmcp feasibility: **feasible**, with one verification item

Source checked: rmcp **3.12.1** (released 2026-12-02, latest on crates.io; 3.x since at least 3.4.0 in Sep 2026; rust-version 1.88, edition 2024, this repo is edition 2024). Read from the published crate source (crates.io download), not only docs.

Evidence, from `src/`:

* Protocol 2026-07-28 is a first-class version: `ProtocolVersion::V_2026_07_28`, `ServerHandler::discover` (answers `server/discover`; default builds it from `get_info()` and `supported_protocol_versions()`), `ServerHandler::supported_protocol_versions()` overridable "to narrow the set to the revisions the server actually implements". Request `_meta` versions are checked against that list and an unsupported one returns `McpError::unsupported_protocol_version(requested, supported)` = code -32022 with `{"requested","supported"}` data, matching our spec.
* Stateless Streamable HTTP: `StreamableHttpServerConfig::with_legacy_session_mode(false)` + `with_json_response(true)` (plain JSON response, no SSE) gives no sessions; per SEP-2567, 2026-07-28 requests are always stateless regardless. With `legacy_session_mode=false` the service allows only `POST` (GET/DELETE return 405 unless an event store is configured, which we do not set).
* `with_stateless_protocol_metadata_required(true)` makes the server reject non-discover requests without the `MCP-Protocol-Version` header (400 / -32020); header/`_meta` consistency and SEP-2243 `Mcp-Method` / `Mcp-Name` / `Mcp-Param-*` validation against the body are built in (`validate_standard_headers`, `validate_request_protocol_version_meta`).
* `ListToolsResult` and `DiscoverResult` carry `ttl_ms` and `cache_scope` (`with_ttl_ms`, `with_cache_scope(CacheScope::Private)`); results carry `result_type`.
* Mounts in axum: the service is a `tower::Service<Request<B>>`; the crate's own tests do `axum::Router::new().route_service("/mcp", service)`. Our bearer middleware is a normal axum layer in front of it.
* Owner injection: the service copies the HTTP `http::request::Parts` of each request into the request extensions (`request.extensions_mut().insert(parts)`), so a handler reads `ctx.extensions.get::<http::request::Parts>()` then `parts.extensions.get::<OurGrant>()`. Our middleware therefore does `request.extensions_mut().insert(Grant { user_id, scope })` after validating the token, exactly like the current `authenticate`.
* Per-request tool filtering: `ServerHandler::list_tools(&self, params, ctx)` and `call_tool(&self, request, ctx)` are plain overridable methods, so we implement them ourselves (own table of 12 tool definitions + scope check against `Grant.scope`) instead of using `#[tool_router]`; unlisted-scope calls return an error from `call_tool`. The insufficient-scope HTTP 403 challenge stays in our middleware (it can read the JSON-RPC `tools/call` name from the body only by buffering; simplest is to let the handler return the JSON-RPC error and add the 403 challenge if the spec requires HTTP-level `WWW-Authenticate`: **verification item for M2**: an rmcp handler returns JSON-RPC errors, not custom HTTP statuses, so the existing 403 `insufficient_scope` challenge must either be produced by a thin middleware peeking at the body (we already buffer it via `Bytes`) or be re-specified as a tool error).
* Host check: default `allowed_hosts` is loopback only, so we must set `with_allowed_hosts([...])` from `app_origin` (or `disable_allowed_hosts()` since our own middleware/ingress guards it); otherwise real traffic gets 403.

Concrete integration approach for M2:

```toml
# apps/api/Cargo.toml (no other rmcp features needed; default features include macros/server which we may drop)
rmcp = { version = "3.12", default-features = false, features = ["server", "transport-streamable-http-server"] }
```

(`transport-streamable-http-server` implies `server-side-http` + the session module providing `NeverSessionManager`; `server` brings schemars. Drop `macros`/`chrono` if unused; `uuid`, `http`, `tower-service`, `bytes` are pulled transitively. [INFERENCE] exact minimal feature set must be confirmed by `cargo build`.)

```rust
struct RunnersGarage { state: AppState }              // cheap clone per request
impl ServerHandler for RunnersGarage {
    fn get_info(&self) -> ServerConfig { /* capabilities: tools only; instructions = INSTRUCTIONS */ }
    fn supported_protocol_versions(&self) -> Cow<'static, [ProtocolVersion]> { Cow::Borrowed(&[ProtocolVersion::V_2026_07_28]) }
    async fn initialize(&self, ..) -> Result<InitializeResult, McpError> { Err(McpError::unsupported_protocol_version(req.protocol_version, &[V_2026_07_28])) } // reject, never answer
    async fn discover(&self, ctx) -> Result<DiscoverResult, McpError> { Ok(DiscoverResult::from_server_info(..).with_ttl_ms(..).with_cache_scope(CacheScope::Private)) } // config only, no DB
    async fn list_tools(&self, _, ctx) -> Result<ListToolsResult, McpError> { /* grant from ctx.extensions Parts; filter TOOLS by scope; with_ttl_ms + Private */ }
    async fn call_tool(&self, req: CallToolRequestParams, ctx) -> Result<CallToolResponse, McpError> { /* scope check, dispatch to existing service fns with grant.user_id, size cap -> CallToolResult::error */ }
}
let mcp = StreamableHttpService::new(
    move || Ok(RunnersGarage { state: state.clone() }),
    Arc::new(NeverSessionManager::default()),
    StreamableHttpServerConfig::default()
        .with_legacy_session_mode(false).with_json_response(true)
        .with_stateless_protocol_metadata_required(true).with_sse_keep_alive(None)
        .with_allowed_hosts([host]),
);
Router::new().route_service("/mcp", mcp).route_layer(from_fn_with_state(state, bearer_middleware)) // 401/403 challenges + insert Grant
```

Risks and verification items for M2 (not blockers):

1. Confirm `initialize` is answered with -32022 rather than negotiating: the default `initialize` negotiates against `supported_protocol_versions`; override it to return the error (as above). Add an HTTP test for it (spec user story 30).
2. Confirm what the service returns for a request with no `_meta` and no header when `stateless_protocol_metadata_required=true` is a 400 with the supported list (story 29) rather than a legacy-path fallback; the rmcp tests `test_stateless_protocol_version.rs` / `test_server_discover_http.rs` cover this, but our router test must pin it.
3. The `_meta`/header rules are rmcp's; our own "Mcp-Method / Mcp-Name validated per spec" requirement is satisfied by `validate_standard_headers` if called with a tool-schema lookup (`ServerHandler::get_tool`), which needs our table to expose each tool's input schema (cheap).
4. `server/discover` is answered by the handler after our bearer middleware, so it needs a token. The spec says discover is served "from configuration only"; if claude.ai calls it unauthenticated the middleware must let `server/discover` through. Not tested; M6 manual check.
5. Handler-level JSON-RPC errors cannot set HTTP 403 + `WWW-Authenticate` (see above).

If any of items 1-3 fail in M2, the fallback is not silent: report before writing our own protocol (as the spec requires).

## Appendix A: drafted core `tools/list` result (6,764 chars)

```json
{"tools":[{"name":"list_activities","description":"List the runner's Run Activities as summaries, newest first, to find activityId values.","inputSchema":{"type":"object","properties":{"from":{"type":"string","description":"YYYY-MM-DD, local date."},"to":{"type":"string","description":"YYYY-MM-DD, local date."},"limit":{"type":"integer","minimum":1,"maximum":50,"description":"Default 10."},"offset":{"type":"integer","minimum":0,"description":"Skip this many; use nextOffset from the last result."}},"required":[],"additionalProperties":false},"annotations":{"readOnlyHint":true,"destructiveHint":false,"idempotentHint":true,"openWorldHint":false}},{"name":"get_activity","description":"Get the coach JSON for one Run Activity (laps, segments, quality, threshold, zones, matched workout, provenance); read laps and segments before asking for samples. A Recorded Metric is not a measured physiological value, and a Derived Analysis is computed by Runner's Garage.","inputSchema":{"type":"object","properties":{"activityId":{"type":"string","description":"Id from list_activities."}},"required":["activityId"],"additionalProperties":false},"annotations":{"readOnlyHint":true,"destructiveHint":false,"idempotentHint":true,"openWorldHint":false}},{"name":"get_activity_samples","description":"Get raw time-series rows for one narrow window of a Run Activity, after reading laps and segments.","inputSchema":{"type":"object","properties":{"activityId":{"type":"string","description":"Id from list_activities."},"fromElapsed":{"type":"number","minimum":0,"description":"Seconds since start."},"toElapsed":{"type":"number","minimum":0,"description":"Exclusive end, seconds."},"resolutionSeconds":{"type":"integer","enum":[1,5,10,30],"description":"1 = recorded rows; others aggregate with min/max."},"metrics":{"type":"array","items":{"type":"string","enum":["pace","hr","power","cadence","altitude","distance","speed"]},"description":"Default all."}},"required":["activityId","fromElapsed","toElapsed","resolutionSeconds"],"additionalProperties":false},"annotations":{"readOnlyHint":true,"destructiveHint":false,"idempotentHint":true,"openWorldHint":false}},{"name":"get_thresholds","description":"Get the runner's current Field-test Threshold (LTHR, pace, source, test date, note) and heart-rate zone edges.","inputSchema":{"type":"object","properties":{},"required":[],"additionalProperties":false},"annotations":{"readOnlyHint":true,"destructiveHint":false,"idempotentHint":true,"openWorldHint":false}},{"name":"get_plan","description":"Get Planned Workouts with match state, Training Phases and weekly planned-versus-actual sums for a date range of at most 400 days.","inputSchema":{"type":"object","properties":{"from":{"type":"string","description":"YYYY-MM-DD."},"to":{"type":"string","description":"YYYY-MM-DD."}},"required":["from","to"],"additionalProperties":false},"annotations":{"readOnlyHint":true,"destructiveHint":false,"idempotentHint":true,"openWorldHint":false}},{"name":"get_sync_status","description":"Get the state and Import Result of a Garmin sync job, or the latest job, and when the last sync succeeded.","inputSchema":{"type":"object","properties":{"jobId":{"type":"string","description":"From sync_garmin; omit for latest."}},"required":[],"additionalProperties":false},"annotations":{"readOnlyHint":true,"destructiveHint":false,"idempotentHint":true,"openWorldHint":false}},{"name":"set_lt_test_run","description":"Save a Run Activity as an LT Test Run, which becomes the latest Field-test Threshold; if it returns LT_TEST_NEEDS_CONFIRMATION ask the runner before retrying with confirm=true.","inputSchema":{"type":"object","properties":{"activityId":{"type":"string","description":"Id from list_activities."},"windowStartMinute":{"type":"number","minimum":0,"description":"Only when the laps do not show the test start."},"confirm":{"type":"boolean","description":"True only if the runner agreed."}},"required":["activityId"],"additionalProperties":false},"annotations":{"readOnlyHint":false,"destructiveHint":false,"idempotentHint":false,"openWorldHint":false}},{"name":"set_lt_threshold","description":"Set the current Field-test Threshold by hand, only when the runner asked you to in this chat; stored as source ai and the runner can change it.","inputSchema":{"type":"object","properties":{"lthrBpm":{"type":"number","minimum":80,"maximum":230},"ltPaceSecondsPerKm":{"type":"number","minimum":120,"maximum":900},"reason":{"type":"string","minLength":1,"maxLength":500}},"required":["reason"],"additionalProperties":false},"annotations":{"readOnlyHint":false,"destructiveHint":false,"idempotentHint":false,"openWorldHint":false}},{"name":"apply_plan_changes","description":"Create, update or delete several Planned Workouts and Training Phases in one all-or-nothing call (1-100 operations); on any invalid operation nothing is saved and the error lists {index, reason}.","inputSchema":{"type":"object","properties":{"operations":{"type":"array","minItems":1,"maxItems":100,"items":{"type":"object","properties":{"op":{"type":"string","enum":["upsert_workout","upsert_phase","delete_workout","delete_phase"]},"id":{"type":"string","description":"Existing id or earlier ref; omit to create."},"ref":{"type":"string","description":"Key for a created item, usable as id later in this batch."},"date":{"type":"string","description":"YYYY-MM-DD."},"kind":{"type":"string","enum":["Run","Strength","Rest"]},"slot":{"type":"string","maxLength":100},"title":{"type":"string","maxLength":200},"purpose":{"type":"string","maxLength":200},"targetDurationSeconds":{"type":"integer","minimum":1,"maximum":86400},"targetDistanceMeters":{"type":"integer","minimum":1,"maximum":1000000},"intensity":{"type":"string","maxLength":100},"notes":{"type":"string","maxLength":2000},"completedManually":{"type":"boolean","description":"Strength only."},"name":{"type":"string","maxLength":100,"description":"Phase or run type name."},"startDate":{"type":"string","description":"YYYY-MM-DD."},"endDate":{"type":"string","description":"YYYY-MM-DD, not before startDate."},"userConfirmed":{"type":"boolean","description":"True only if the runner said in this chat you may change their own item."}},"required":["op"]}}},"required":["operations"],"additionalProperties":false},"annotations":{"readOnlyHint":false,"destructiveHint":true,"idempotentHint":false,"openWorldHint":false}},{"name":"sync_garmin","description":"Pull the runner's new runs from Garmin now (incremental, once per 5 minutes); if it returns a jobId, call get_sync_status instead of retrying.","inputSchema":{"type":"object","properties":{},"required":[],"additionalProperties":false},"annotations":{"readOnlyHint":false,"destructiveHint":false,"idempotentHint":false,"openWorldHint":true}}]}
```

## Appendix B: drafted shoe definitions (1,878 chars)

```json
{"tools":[{"name":"list_shoes","description":"List the runner's shoes with total distance, activity count, last use, retired flag and Default Shoe settings.","inputSchema":{"type":"object","properties":{"includeRetired":{"type":"boolean","description":"Default false."}},"required":[],"additionalProperties":false},"annotations":{"readOnlyHint":true,"destructiveHint":false,"idempotentHint":true,"openWorldHint":false}},{"name":"apply_shoe_changes","description":"Add or edit shoes, set which shoes an activity used, and set Default Shoes in one all-or-nothing call (1-100 operations); errors list {index, reason}.","inputSchema":{"type":"object","properties":{"operations":{"type":"array","minItems":1,"maxItems":100,"items":{"type":"object","properties":{"op":{"type":"string","enum":["upsert_shoe","set_run_shoes","set_default_shoe"]},"id":{"type":"string","description":"upsert_shoe: existing shoe id; omit to create."},"brand":{"type":"string","maxLength":100},"model":{"type":"string","maxLength":100},"nickname":{"type":"string","maxLength":100},"size":{"type":"string","maxLength":50},"startingDistanceMeters":{"type":"integer","minimum":0},"retired":{"type":"boolean"},"activityId":{"type":"string","description":"set_run_shoes."},"usages":{"type":"array","description":"set_run_shoes: replaces all usages; [] clears.","items":{"type":"object","properties":{"shoeId":{"type":"string"},"distanceMeters":{"type":"integer","minimum":1,"description":"Omit for the whole activity."}},"required":["shoeId"]}},"shoeId":{"type":"string","description":"set_default_shoe; null clears."},"runType":{"type":"string","description":"set_default_shoe: Run Type name; omit for the general default."}},"required":["op"]}}},"required":["operations"],"additionalProperties":false},"annotations":{"readOnlyHint":false,"destructiveHint":true,"idempotentHint":false,"openWorldHint":false}}]}
```
