# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Runners who want a practical place for the data and decisions around running: people who use Garmin watches and want to inspect their activity data.

## Product Purpose

Runner’s Garage is a small collection of useful tools for runners. Its Runs workspace makes verified Garmin-running FIT data inspectable and portable through selected privacy-filtered JSON and a manual AI handoff.

## Positioning

Runner’s Garage keeps one job clear: Garmin FIT data becomes portable outside the Garmin website, app, and watch interface. The app does not claim that it measures anything beyond what the FIT file records or replaces a runner’s own judgment.

## Operating Context

For Runs, a runner signs in with Google, uploads direct FIT files or ZIP exports, reviews per-file outcomes and processing state, then inspects activity history, linked Pace/HR/Power charts, recorded laps, and detected segments. The runner selects one or many ready activities and copies or downloads Coach JSON or Full JSON. Editable ChatGPT and Claude prompts are copied separately; the runner decides what to share externally. There is no runtime LLM request or AI API key.

## Capabilities and Constraints

- Google sign-in protects the authenticated Runs workflow.
- Users can upload 1–10 direct FIT or ZIP files per batch. Source support requires valid CRC, a verified Garmin manufacturer, and exactly one running session. Unsupported manufacturers, sports, and session layouts receive explicit reasons; valid siblings can succeed independently.
- Original FIT bytes are immutable private sources. Original ZIP archives are not retained. Decoded archives, normalized data, analysis, and historical evidence have separate revisions with one coherent published manifest.
- Stable activity IDs survive reprocessing. Durable jobs expose queued, processing, ready, or failed states separately from stale last-good results and experimental analysis availability.
- History uses activity event time rather than upload time. Late imports, changed evidence, and deletion invalidate affected historical results; checkbox selection never determines automatic history evidence.
- Permanent activity deletion erases source and derived storage, cancels work, and revokes affected exports. Already downloaded or externally shared data cannot be recalled.
- Coach JSON discloses boundary-preserving aggregation and carries the runner's current Field-test Threshold (LTHR, pace, source, test date) with the zone edges computed from its LTHR; it carries no DFA-a1 LT estimates or `ltStatus` (ADR 0009). Full JSON retains decoder-supported fields, full-resolution samples and the DFA-a1 analysis subject to the same privacy policy. Both modes have separate Copy and browser-native Download actions using identical pinned pretty JSON bytes, not a truncated preview.
- Export snapshots require the exact complete owner-scoped ready selection, pin revisions and privacy flags, and expire after 15 minutes. Deletion revokes snapshots; reprocessing does not rewrite their pinned bytes. Clipboard or transfer failure never means success.
- Both location and device identifiers are omitted by default, with independent opt-ins. Unknown or unclassified native/developer fields remain omitted even with both opt-ins. Safe omission metadata explains filtering without revealing hidden values.
- Exports never include original FIT/base64, filenames, private paths, account data, unselected activity payloads or raw evidence contributors, or the account-wide trend. “Full” does not mean unfiltered or anonymized.
- Source-less legacy rows retain stable IDs and safe summaries with fidelity warnings. They do not have a fabricated original, strict-v2 normalized detail, reprocess support, or Full/Coach export support. Obsolete browser extraction APIs are retired, not privacy bypasses.
- LT for beginners is the Field-test Threshold from an LT Test Run: a deliberate 30-minute road effort whose last 20 minutes give LTHR and LT pace (ADR 0009). It is a field estimate, not a validated blood-lactate measurement. The current value is the latest test unless the runner chooses an average of two tests within 14 days or types a value; an AI-set value (MCP `set_lt_threshold`, reason required) is stored with source `ai`, labelled "ตั้งค่าโดย AI", and the runner can change or remove it.
- Heart-rate zones can be taken from the current LTHR: Z1 below 85%, Z2 85–89%, Z3 90–94%, Z4 95–99%, Z5 100% and above; LT guidance is descriptive only and builds no plan (ADR 0010).
- The MCP tools `set_lt_test_run` and `set_lt_threshold` need the plan scope and share the web rules; `get_thresholds` returns the current Field-test Threshold, its source and test date, and the zone edges. The MCP server makes no LT1/LT2 estimate claims. DFA-a1 stays in the backend and Full JSON, not in the UI or Coach JSON; device-reported thresholds remain separate.
- The MCP server (`<origin>/mcp`, Streamable HTTP) speaks only protocol 2026-07-28: no `initialize` handshake and no session; each request carries its version, and older versions are refused with `-32022`. Clients identify themselves with a Client ID Metadata Document (CIMD, public client, PKCE S256); Dynamic Client Registration is removed, so connections made before it must be added again once (ADR 0014). Access tokens last one hour, are bound to the `/mcp` resource and carry only the scopes the runner ticked on the consent page (ADR 0008).
- The MCP tool set is 15 tools, listed per scope: `activities:read` gives `read_skill`, `list_activities`, `get_activity`, `get_activity_samples`, `get_thresholds`, `get_plan`, `list_shoes` and `get_sync_status`; `plan:write` gives `set_lt_test_run`, `set_lt_threshold`, `set_hr_zones`, `apply_plan_changes`, `apply_shoe_changes` and `set_run_types`; `garmin:sync` gives `sync_garmin` and `get_sync_status`. Writes are batches of 1–100 operations that save all or nothing; AI-created items are labelled AI; nothing in MCP deletes activities, shoes or the account. Limits: tool results over 40,000 characters are refused with a request to narrow; `list_activities` returns 1–50 rows (default 10); `get_activity_samples` returns at most 600 rows at 1 s or 200 aggregated rows at 5/10/30 s and refuses wider windows; `get_plan` covers at most 400 days; `sync_garmin` runs once per 5 minutes per account. `tools/list` for all scopes stays at most 14,000 characters (the last measurement, before `read_skill`, was 9,726 characters against 28,445 before the redesign): [docs/mcp/tool-table.md](docs/mcp/tool-table.md).
- AI Skills are short English guides for AI clients (ADR 0017): `analyze-run`, `plan-training`, `lt-test` and `shoes`. `read_skill` lists the ones the token's scopes allow and returns one by handle. The runner's request in the chat ranks first, then the server's hard rules, then a skill. Skills ship with the app; runners cannot see or edit them.
- A Shoe has brand, model, nickname, size and at most one photo. Its total distance is its Starting Distance (typed by the runner, tied to no Run Activity) plus every Shoe Usage. A Retired Shoe stays in totals and history but is not offered for new activities and cannot be a Default Shoe; shoes are retired, not deleted from MCP.
- A Shoe Usage is the distance one Shoe covered in one Run Activity: either the whole activity (it follows the activity's current distance) or a fixed distance that survives reprocessing. One activity can have several, split by Garmin Lap or by typed kilometres in the run page, with a total no larger than the activity distance.
- Shoe photos are re-encoded in the browser to at most 1024 px WebP or JPEG under 300 KiB (the canvas output carries no EXIF) and the API accepts only JPEG or WebP; the bytes are kept in PostgreSQL, not in the file system.
- A Default Shoe is one general shoe plus at most one per Run Type. An Auto Shoe Usage is put on a Run Activity only when it comes from a Garmin Sync (not Garmin Backfill or file import), may be re-applied when the Planned Workout match changes, and becomes a Manual Shoe Usage that the system never touches again once the runner or AI sets or confirms it.
- A Run Type (for example Easy or Race) is set by the runner or AI on a Planned Workout and used only to choose the Default Shoe; the system never infers it from activity data. Runners and AI can add their own. `get_plan` returns Run Types and `apply_plan_changes` creates, renames and deletes them.
- Coach JSON schema 2.2.0 and Full JSON carry a `shoes` array per activity (brand, model, nickname, distance), listing shoes by distance; shoe photos are never exported.
- Linked charts preserve missing-data and pause gaps; display sampling does not change stored samples or numerical input. Recorded laps remain separate from detected segments.
- Numeric PNG cards offer three layouts, square/portrait sizes, and Light/Dark/Transparent themes without requiring a photo. Optional raster photos stay in the browser; exported PNG pixels do not carry original EXIF. Prompt text is not embedded in JSON or PNG.
- A Summary Card sums the ready Run Activities of a Summary Range the runner picks (this or last week, this or last month, or any 1–366 days, by activity date) into a PNG or an 8-second video made in the browser. The runner chooses which items it shows: total distance, total timer time, run count, average pace, elevation gain, a daily (weekly past 31 days) distance chart, distance per Run Type ("ไม่ระบุ" when unset), and Route Shapes drawn on Map Context, either one run per map or every run on one map. One run per map fills up to 24 maps on 1080×1920, 20 on 1080×1350 and 16 on 1080×1080; with more runs than maps it shows Races first, then the longest runs, skips a route that repeats one already shown, and orders the maps by date. The Year Wrap routes slide follows the same rule. It has its own Paper, Glass and Minimal styles and shares the Share Card's Color Themes, sizes and photo background. Runs outside Thai map coverage or without GPS still count in the totals but are not drawn (ADR 0016). The Calendar opens it for the shown week or month.
- A Year Wrap sums one calendar year of ready Run Activities (by activity date; the current year up to today) as story slides: cover, totals (with the change against the previous year once the year is over), monthly distance, longest run, longest streak of weeks with a run, distance per Run Type, the shoe of the year, an optional routes slide that is off by default, and a closing summary. Empty slides are skipped and the runner can hide any slide but the cover and summary. Each slide saves as a PNG, "share all" hands every visible slide to the share sheet (or downloads them one by one), and one MP4 plays every visible slide for about 3 seconds each. It opens from the Calendar and from Home between 1 December and 31 January.
- A Shoe Card shares one Shoe, active or retired: its photo or emblem, name, total distance, run count, distance-weighted average pace, first and latest run dates, longest run, distance per Run Type, and the retirement date of a Retired Shoe, each item optional. It has no route, no map and no milestones. The shoe page uses the same distance-weighted pace. Both cards use the Summary Card's Paper, Glass and Minimal styles with the shared Color Themes, sizes and photo background, and the save menu can hand the MP4 of any card to the share sheet.
- The CLI `garmin-coach analyze` schema 1.0.0 and Google sessions remain protected boundaries outside the Runs v2 export contract.

## Brand Commitments

The product name is Runner’s Garage, with the byline `by น้ำเน่ารันคลับ`. The site has one product area, `Runs`, for Garmin FIT data. The interface uses direct, human-readable language and does not use Garmin as the name of the whole product.

## Evidence on Hand

Decoder, analysis, and web implementations are merged into the integration branch. Core persistence/API implementation is still on its unmerged branch. This document describes the frozen cutover contract, not a released or fully verified deployment. Final combined runtime, browser, recovery, and full-suite evidence is still outstanding; worker-scoped checks do not prove these workflows.

Numerical synthetic fixtures and independent mathematical comparators can establish software correctness, not physiological validity. Licensed paired human running RR with independent gas-exchange references, participant-level validation, and empirical uncertainty remain required for validated VT claims; validated lactate claims require paired running lactate references. Quantified segment-detection accuracy also requires independent human annotations.

No production deployment, reset, or legacy migration apply is claimed. No customer testimonials, usage counts, production performance guarantees, pricing, or other commercial proof were provided; product surfaces must not invent them.

## Product Principles

- Show the detailed data the watch already captured.
- Keep the selected, privacy-filtered handoff inspectable and usable by AI assistants.
- Keep recorded data, normalization, independent analysis, and experimental estimates distinct.
- Preserve originals and explain missing evidence rather than manufacturing values.
- Explain the workflow with concrete terms instead of vague promises.
- Never fill a proof slot with an invented metric or testimonial.
