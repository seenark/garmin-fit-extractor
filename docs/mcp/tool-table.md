# MCP tools: what shipped

Reference for the tools `POST /mcp` serves (garmin-fit-extractor-878, garmin-fit-extractor-j9z). Source of truth: `apps/api/src/routes/mcp.rs`. Protocol 2026-07-28 only; there is no `initialize` handshake (it returns -32022 `unsupported_protocol_version`) and no session. Every request carries its protocol version, so `server/discover` and `tools/list` need only a bearer token.

## Tools

`tools/list` returns only the tools the token's scopes allow, always in this order. Annotations are readOnlyHint / destructiveHint / idempotentHint / openWorldHint (T/F). No tool has a `title`; there are no aliases for the old tool names (`upsert_planned_workout`, `delete_planned_workout`, `upsert_training_phase`, `delete_training_phase` are gone: use `apply_plan_changes`).

| Tool | Use | Input (required in **bold**) | Scope | Annotations |
|---|---|---|---|---|
| `read_skill` | Read an AI Skill (handle `analyze-run`, `plan-training`, `lt-test`, `shoes` or `races`): a step-by-step guide for a whole job. The tool description lists the skills the token may read, one line each; reading returns a `<handle> (Runner's Garage <version>)` header and the Markdown body. An unknown or unavailable handle is a tool error listing the available handles | **handle** (enum of the available handles) | `activities:read` | T/F/T/F |
| `list_activities` | Run Activity summaries, newest first | from, to (`YYYY-MM-DD`), limit (1-50, default 10), offset, missingRunType (only runs with no Run Type; rows carry `runType` and `runTypeSource` user/ai/plan) | `activities:read` | T/F/T/F |
| `get_activity` | Coach JSON (schema 2.2.0, no samples) of one Run Activity; default is an overview with `lapCount` and `segmentCount`, `include` adds `laps` (each with its `stats`) and `segments` as `{items,total,nextOffset}` pages, including its effective Run Type (`runType`, `runTypeId`, `runTypeSource`) and its Shoe Usage (`shoeUsages` with `shoeId`, for `set_run_shoes`; the export `shoes` key is omitted) | **activityId**, include (`laps`, `segments`), lapsOffset, lapsLimit (1-10, default 10), segmentsOffset, segmentsLimit (1-30, default 30) | `activities:read` | T/F/T/F |
| `get_activity_samples` | Raw time-series rows for one narrow window | **activityId**, **fromElapsed**, **toElapsed**, **resolutionSeconds** (1, 5, 10, 30), metrics | `activities:read` | T/F/T/F |
| `get_thresholds` | Current Field-test Threshold and zone edges | none | `activities:read` | T/F/T/F |
| `get_plan` | Planned Workouts, Training Phases, weekly sums and Run Types for at most 400 days | **from**, **to** | `activities:read` | T/F/T/F |
| `get_sync_status` | State and Import Result of a Garmin sync job (or the latest) | jobId | `activities:read` or `garmin:sync` | T/F/T/F |
| `list_shoes` | All shoes, retired ones included (retired flag), with total distance, activity count, last use and Default Shoes | none | `activities:read` | T/F/T/F |
| `set_lt_test_run` | Save a Run Activity as an LT Test Run | **activityId**, windowStartMinute, confirm | `plan:write` | F/F/F/F |
| `set_lt_threshold` | Set the Field-test Threshold by hand (source `ai`) | lthrBpm, ltPaceSecondsPerKm, **reason** | `plan:write` | F/F/F/F |
| `apply_plan_changes` | Planned Workouts, Training Phases and Run Types in one all-or-nothing call | **operations** (1-100) | `plan:write` | F/T/F/F |
| `apply_shoe_changes` | Shoes, which shoes an activity used, and Default Shoes in one all-or-nothing call | **operations** (1-100) | `plan:write` | F/T/F/F |
| `set_run_types` | Run Type of several past Run Activities, stored as source `ai`; per-item result, not all-or-nothing | **items** (1-100 of **activityId**, **runType** id or name, confirm) | `plan:write` | F/F/F/F |
| `sync_garmin` | Pull new runs from Garmin now | none | `garmin:sync` | F/F/F/T |
| `find_races` | Race Events by name or date, one event with the runner's Race Entry and proposal, or a run's matching state; Race Editors also read proposals and hidden events | q, from, to, eventId, activityId, proposals, hidden, offset | `activities:read` (moderation data also needs `races:write` and the role) | T/F/T/F |
| `get_race_cabinet` | The runner's entries, unlinked Races, PBs and space, or other runners' Medal Cabinets as the app shows them | cabinetId, entryId, list, q, cursor, offset | `activities:read` | T/F/T/F |
| `apply_race_changes` | Race Events, Race Entries, run links, files, cabinet and moderation in one all-or-nothing call | **operations** (1-100) | `races:write` | F/T/F/F |
| `create_race_upload_link` | A `curl` command that adds one file, and the page to use instead | entryId + category, eventId, or cabinetPicture | `races:write` | F/F/F/F |

Operations:

* `apply_plan_changes`: `upsert_workout`, `upsert_phase`, `upsert_run_type`, `delete_workout`, `delete_phase`, `delete_run_type`. A workout op takes `runType` (Run Type name, any case; `null` clears; an unknown name rejects the batch). A `ref` on a creating upsert can be used as `id` later in the same batch. Any invalid operation saves nothing and the error lists `{index, reason}`. Edits to an item the runner wrote need `userConfirmed=true`; AI-created items are labelled AI.
* `apply_shoe_changes`: `upsert_shoe` (brand and model to create; nickname, size, `startingDistanceMeters`, `retired`; no photo), `set_run_shoes` (replaces every Shoe Usage of one activity; a usage without `distanceMeters` is the whole activity and then only one shoe is allowed; stored as Manual Shoe Usage), `set_default_shoe` (general Default Shoe when `runType` is omitted or null, otherwise per Run Type; `shoeId: null` clears; a Retired Shoe is rejected). There is no delete-shoe operation.
* `set_run_types`: an item whose Run Type the runner set (source `user`) is refused with a reason unless it has `confirm=true`; the other items still save. Result `{set, refused: [{index, reason}]}`. A value with source `ai` or none is overwritten freely. The app shows an AI badge until the runner re-selects or changes the type.
* `apply_race_changes`: `add_event` (answers with similar events unless `notDuplicate`), `edit_event` (needs `version`), `delete_event`, `enter_race`, `update_entry`, `delete_entry`, `link_run`, `reject_run`, `update_file`, `delete_file`, `update_cabinet`, `decide_proposal`, `hide_event`, `merge_events`, `restore_event`. A `ref` on `add_event` or `enter_race` can be used as an id later in the same batch. `confirm=true` is needed for: any delete and every moderation; `isPublic`, `showBib`, `showBeforeRace` set to true; the first cabinet name while it is public; moving, unlinking or replacing a confirmed run or an event the runner rejected; a link that replaces a Run Type the runner set.
* Nothing in MCP deletes activities, shoes or the account.

## Scopes

| Scope | Tools |
|---|---|
| `activities:read` | `read_skill`, `list_activities`, `get_activity`, `get_activity_samples`, `get_thresholds`, `get_plan`, `get_sync_status`, `list_shoes`, `find_races`, `get_race_cabinet` |
| `plan:write` | `set_lt_test_run`, `set_lt_threshold`, `apply_plan_changes`, `apply_shoe_changes`, `set_run_types` |
| `garmin:sync` | `sync_garmin`, `get_sync_status` |
| `races:write` | `apply_race_changes`, `create_race_upload_link` |

A `tools/call` for a tool outside the token's scopes gets HTTP 403 with a `WWW-Authenticate` `insufficient_scope` challenge.

## Limits

| Limit | Value |
|---|---|
| Request body | 4 MiB |
| Tool result text | 40,000 characters; larger results come back as a tool error |
| `list_activities` | 1-50 rows per call, default 10; `nextOffset` pages |
| `get_activity` | laps 10 per page, segments 30 per page; `nextOffset` pages each section |
| Busy account | export-backed tools may return `EXPORT_BUSY` (retry after a few seconds) while an import or deletion holds the account |
| `get_activity_samples` | window at most 600 s at 1 s, 1,000 / 2,000 / 6,000 s at 5 / 10 / 30 s; wider windows are refused, not truncated. At 1 s a window returns at most 600 recorded rows. Aggregated windows (5, 10, 30 s with min and max) hold 200 intervals, plus one extra row wherever an interval splits at a lap, segment, pause or gap boundary |
| `get_plan` | at most 400 days |
| Batches | 1-100 operations; all-or-nothing |
| `sync_garmin` | once per 5 minutes per account; waits up to 30 s, then returns a `jobId` for `get_sync_status` |
| Caching | `server/discover` `ttlMs` 300,000; `tools/list` `ttlMs` 60,000; both `cacheScope: private` |

Server `instructions` (from `server/discover`) hold the reading rules once: Recorded Metric, Device-reported Threshold, Derived Analysis, Field-test Threshold sources, how to label coaching, the hard "never ... unless asked" rules, and one pointer to `read_skill` with the precedence (the runner's request in this chat, these rules, a skill, general advice). Workflow sentences live in the AI Skills in `apps/api/mcp-skills/`, embedded in the binary; tool descriptions carry only field facts (for example `localDate` is the activity's local calendar date).

## Token report

Tokens are approximate: tiktoken `o200k_base` (OpenAI tokenizer). No `ANTHROPIC_API_KEY` was available for Claude's `count_tokens`; Claude's tokenizer usually counts roughly 10-25% more, so treat token figures as a lower bound. Characters are compact JSON `{"tools":[...]}`, all ASCII. Measured on the real `tools/list` response through the HTTP router with a token holding all three scopes of that time.

| | Tools | Characters | Tokens (o200k_base) | cl100k_base |
|---|---|---|---|---|
| Baseline before M2 (garmin-fit-extractor-878.1) | 14 | 28,445 | 6,222 | 6,106 |
| **Final, all scopes** | 12 | **9,726** | **2,296** | 2,214 |
| Final, `activities:read` only | 7 | 3,913 | 905 | 873 |

The measurements above predate AI Skills and `set_hr_zones`. The server now serves 15 tools, `read_skill` first (8 with `activities:read` only). Budgets enforced by tests: `tools/list` at most 20,000 characters for all scopes (14,000 before the four race tools, which are not in the measurements above), `read_skill` description (with its skill catalog) at most 600 characters, every other read tool under 400, `instructions` no longer than the 1,596 characters it had before AI Skills (1,282 now), each skill body at most 4,000 characters.

Final versus baseline, all scopes: 65.8% fewer characters, 63.1% fewer tokens, with Shoes and Run Types added. The target was under 5,000 tokens. The token-budget test (`tools_list_fits_the_token_budget_...` in `apps/api/tests/mcp_http.rs`) caps `tools/list` at 20,000 characters.

Server `instructions` (not part of `tools/list`, sent in `server/discover`): 1,130 characters (the test caps it at 1,131) / about 230 tokens. The old `initialize` text was about 1,300 characters / 280 tokens.

Per tool (characters / tokens):

| Tool | Chars | Tokens |
|---|---|---|
| `apply_plan_changes` | 2,402 | 583 |
| `apply_shoe_changes` | 1,716 | 415 |
| `get_activity_samples` | 1,005 | 245 |
| `set_lt_test_run` | 701 | 156 |
| `list_activities` | 641 | 150 |
| `set_lt_threshold` | 612 | 150 |
| `get_activity` | 590 | 125 |
| `get_plan` | 475 | 113 |
| `get_sync_status` | 428 | 100 |
| `list_shoes` | 409 | 90 |
| `sync_garmin` | 377 | 92 |
| `get_thresholds` | 347 | 84 |

Why it is smaller: the 898-character reading rule is no longer repeated in every description; the four single-item plan tools became one batch tool; no `title` fields; short parameter descriptions.
