# Changelog

## Unreleased — Race Replay, past races, and a calmer way back

- New "ย้อนเส้นทางงานวิ่ง 3 มิติ" for everyone who ran Bangsaen21 2026: the run second by second in 3D on the real place, with the start and finish arch, the roundabout sign, the Nezha shrine, Khao Sam Muk, Laem Thaen, the real sun and the real stars. It opens from the run's page and from the race in the Medal Cabinet, needs no link to the race first, and only the run's owner can open it.
- Four cameras, 30, 60 or 120 seconds, a race against the average pace or the runner's earlier PB, a man, a woman or a cartoon runner, and 24 colours for clothes. The choices stay on the device.
- It saves or shares an MP4 (1080 × 1920), made in the browser. Not yet measured on a phone.
- The replay needs about half the memory it did, so an iPhone should no longer close and reopen the page while it plays or while the runner's clothes are changed.
- The Races page has "ผ่านมาแล้ว" beside "กำลังจะมา": every past race in the library, newest first and by month, with the same search and filters, whether the runner ran it or not.
- Going back no longer slides the page to the right. It fades to the page before, at the place it was scrolled to. A very long word on a race's page no longer pushes the screen sideways.

## Unreleased — Sign in from other coding agents

- Coding agents without an OAuth client document of their own, such as omp, can connect to the MCP server: set the agent's client ID to `https://runner-garage.codesook.dev/oauth/agent-client.json`. Signing in without a client ID now says so instead of only `invalid_request`.
- Settings → "เชื่อมกับ AI" shows that client ID and a ready omp config to copy, and the sentence for an agent to set itself up includes it.

## Unreleased — Races page, and the nearest race on Home

- New tab "งานวิ่ง", between แผนซ้อม and LT: every upcoming race in the library by month, soonest first. Races the runner entered are marked. More load on scroll.
- Search by part of a name also finds past races, below the upcoming ones. Filters take several provinces, races abroad and several distance groups (5K, 10K, half, marathon, ultra), and combine with the search. The three provinces where the runner runs most come first in the list of provinces; only the runner sees them.
- A race can be added from the page's + button, or from a search that finds nothing.
- Home starts with the nearest race: the runner's own next one, else the soonest where they often run, else the soonest anywhere. The Medal Cabinet section on Home now shows the latest medal only.
- A race's page returns to the page it was opened from, or to งานวิ่ง when opened from a link. Deleting a race, the moderation page and an empty Medal Cabinet lead to งานวิ่ง instead of the calendar.

## Unreleased — Flyover, and Race Names on Share Cards

- New Share Style "Flyover": the Share Video starts on Thailand, flies down to the run and draws its route on a real, tilted map, then rests on the title, province, date and the chosen numbers. The PNG is that last picture. It works at 9:16, 4:5 and 1:1 and in every Color Theme.
- The runner chooses whether the video starts on the whole country or on the province, and how much of the map shows: full, streets and buildings, or the route only. The map shows where the run really started and finished.
- Flyover needs a run with GPS that started in Thailand; other runs say why it is not available. The photo and transparent backgrounds, the Split table and Map Context do not apply to it, and come back as they were in the other styles.
- A Race with a Race Name uses it as the title of every Share Card, before the planned workout's title. A title typed on the card still wins and does not change the Race Name.

## Unreleased — Year Races and Race Names

- New Year Wrap format "สนามที่ไปแข่ง" (Year Races): a clip that starts on Thailand, travels to each Race of the year in date order, draws its route on a real map with streets, buildings and water, and ends on the provinces raced in with the totals. Races without GPS or outside Thailand are left out. A year without a Race on the map does not offer it.
- The runner sets the seconds per Race (3 to 10, default 5.5), the map detail (full, streets and buildings, or the route only), the Color Theme and whether times show, and saves an MP4 or a PNG. The clip is as long as the Races need. It shows where each Race really started and finished.
- Race Names: in this format's settings the runner can name each Race. The name is kept in the account. A Race left unnamed takes the name other runners gave the same event, which is a Race on the same day that started within 1 km. Others see the name only, never who typed it.
- The Privacy Policy describes shared Race Names, so everyone is asked to accept the new version once.

## Unreleased — Expired exports are deleted, and AI reads create none

- An export whose 15-minute link has expired is deleted from the database, when the server starts and then every hour. A download still in progress keeps its export until it ends.
- The MCP tool `get_activity` no longer creates an export, so it answers while the account is importing or exporting. Its result is unchanged. Several calls at once no longer use up the database connections and fail.

## Unreleased — four more Year Wrap formats

- "ตารางเส้นทาง" (Year Grid): every route of the year in its own cell, in date order, while the totals count up. Races stay in the accent colour; without a race, the longest run does.
- "ปกประจำปี" (Year Cover): the year counts up over the runner's photo and ends on distance, runs and hours. It works for a year without routes too, so such a year now asks for the format instead of opening the story directly.
- "ภาพกับเส้นทาง" (Year Art): routes draw around the runner's own words, up to four lines, over a photo or a Color Theme. Repeated routes are left out, races and the longest runs come first.
- "จังหวัดที่ไปวิ่ง" (Year Provinces): a map of Thailand coloured by where each run started, with the distance per province and the count out of 77. Runs outside Thailand or without GPS are not on it.
- Each has its own length (8 to 30 s) and Color Theme, and saves an MP4 or a PNG. A photo stays in the browser and is never uploaded.

## Unreleased — Year Months, the third Year Wrap format

- New format "12 เดือน" (Year Months): every route of the year draws into its own month in a grid of twelve while the totals count up, then all of them wrap around a turning globe that stops at the longest one. The runner sets the length (8 to 30 s, default 14), the Color Theme, and whether elevation and the globe show, and saves an MP4 or a PNG.
- The Year Wrap format choice now scrolls and marks the newest format.

## Unreleased — Year Lines and the Year Wrap format choice

- Opening a Year Wrap now asks which format to play, each shown with the runner's own year. Closing a player returns to the choice. A year with no Route Shape opens the story directly.
- New format "เส้นทางทั้งปี" (Year Lines): every route of the year draws in date order and piles up in one clip while the totals count up. Each race keeps its own colour. The runner sets the length (8 to 30 s, default 12), the closing line, the Color Theme and which parts show, and saves an MP4 or a PNG.
- New Color Theme "Sand", available on every card that uses Color Themes.

## Unreleased — BS21 race-slip Share Style and BS21 2026 theme

- New Share Style "BS21" in a new group "สลิปงานวิ่ง": a race E-Slip layout with the title and distance as the header, the two main numbers, start and finish time of day, Route Shape with optional Map Context beside the Split table, and the three extra numbers across the bottom. Works at all three sizes, over a photo or transparent background, and as a Share Video.
- New Color Theme "BS21 2026": navy on sky blue, last in the theme strip. Available on every card that uses Color Themes.

## Unreleased — Full route grid on the Summary Card and Year Wrap

- "แยกทีละรัน" now fills the grid for the image size: up to 24 maps on 1080×1920, 20 on 1080×1350 and 16 on 1080×1080, on the Summary Card and the Year Wrap routes slide. With more runs than maps it shows Races first, then the longest runs, skips a route that repeats one already shown, and orders the maps by date. It used to show the 12 latest runs.
- Grid maps render at a size that fits their cell instead of 2400 px each, one at a time, with the same streets and line weights.

## Unreleased — Year Wrap and Shoe Card

- Year Wrap (`/wrap/<year>`): story slides that sum up one calendar year of runs, opened from a year picker in the Calendar and from Home between 1 December and 31 January. Empty slides are skipped, any slide but the cover and summary can be hidden, and the routes slide is off until turned on. Save a slide as PNG, share every slide at once, or save one MP4 of all slides.
- Shoe Card: the share icon on a shoe's page makes a card of that pair (also a retired pair) with its photo or emblem and the stats the runner picks. No route or map.
- The shoe page's average pace is now weighted by distance, so a long run counts more than a short one.
- The save menu of every card can hand the MP4 to the share sheet when the browser can share it.
- API: summary rows carry `shoes` (`id`, `distanceMeters`); a shoe carries `retiredAt`.

## Unreleased — AI Skills for MCP clients

- New MCP tool `read_skill`, listed first. Its description lists the AI Skills the token may use, one line each, and it returns one by handle: `analyze-run` (with `activities:read`), and `plan-training`, `lt-test` and `shoes` (also need `plan:write`). Skills are English guides shipped with the app; the AI reads the one that fits before it works. The runner's request in the chat ranks first, then the server's hard rules, then a skill (ADR 0017).
- The server instructions keep the provenance definitions and the "never ... unless asked" rules; the workflow sentences moved into the skills, so the instructions did not grow. `list_activities` and `get_activity` now say `localDate` is the activity's local calendar date.
- A test fails the build when a skill names a tool or parameter that does not exist, uses a tool outside its declared scopes, or goes over 4,000 characters.

## Unreleased — Garmin auto sync finds today's morning run

- Garmin sync without a date range (auto sync on opening Runs or Home, the sync button, MCP `sync_garmin`) now reaches one day past today in UTC. Garmin files activities under their local date, so in Thailand a run finished before 07:00 was dated "tomorrow" in UTC and the sync finished with nothing new. It now imports, and the job's date range can end on tomorrow's date.

## Unreleased — Photos-style share editor

- Share screen is now a full-height editor in the style of iOS Photos. The card preview takes most of the screen; one scrolling tool bar at the bottom (สไตล์, ธีม, พื้นหลัง, ขนาด, ตัวเลข, ชื่อ, แผนที่, แสดง) shows only the chosen tool's controls above it. "บันทึก" (top right) saves the PNG or the video; "▶" plays the Replay. Replay no longer plays by itself, and "เล่นอัตโนมัติ" is gone.
- Map Context fade and roundness are continuous dials (0–100) like the Photos adjust ruler: drag, arrow keys, double-tap to reset. Saved 1–5 levels carry over (3 → 50).

## Unreleased — Room around the route on Map Context

- Share card: with Map Context on, the route is drawn a little smaller inside its frame (12% of the frame's shorter side on every side), so the streets around the start, the finish and the turns show instead of the line running edge to edge. With the map off the card is unchanged.
- Share Video: every number now reads the run at the moment the route has reached: distance and time so far, average pace, heart rate, cadence and power so far, and elevation gained so far. They no longer count up from zero, and the last frame still equals the still card.

## Unreleased — Map Context on every style with a route

- Share card: Map Context now works on Sheet, Ring, Medal, Receipt, Matrix, Trail, Postcard, Listing, Course and Campaign too, inside each style's own route frame and in an ink that reads on that frame. Every style with a route supports it; only Checklist, which draws no route, keeps the switch off.

## Unreleased — Map Context, Privacy Policy and account deletion

- Share card: "แสดงแผนที่ด้านหลังเส้นทาง" draws the streets and buildings around the run, without any names, under the route inside the route's own frame. The map is tinted from the colour theme and fades toward the frame edge. "ความจาง" and "ความกลม" each have 5 steps. It is off by default, the choice is remembered, and the map appears in the PNG, the video and Replay with "© OpenStreetMap" on the card. Supported by 29 styles. Not supported: Sheet, Ring, Medal, Receipt, Matrix, Trail, Postcard, Listing, Checklist, Course and Campaign, where the route has no frame or the map would fight the design. Runs without GPS or outside Thailand say why the switch is off. ADR 0013.
- Map tiles are self-hosted: `scripts/build-map-tiles.sh` builds `map-data/thailand.pmtiles` (Protomaps/OSM, 846 MiB), compose mounts it, and the API serves it same-origin at `/map/tiles.pmtiles` with Range support. Locations never leave the server. `GET /api/v2/runs/{id}/map-frame` gives the owner the route's map frame; public, MCP and export payloads still carry no coordinates.
- Privacy Policy in Thai at `/privacy`, readable without signing in. Signing in requires ticking acceptance first, and the server refuses a login without it. Each user's accepted version and time are stored (migration `0029`). Existing users, and everyone after a policy change, see an accept screen before using the app; until then the API answers `PRIVACY_CONSENT_REQUIRED` and MCP tokens are refused.
- Settings → "ลบบัญชี" deletes the account and all its data after typing the email, then signs out. A deletion record (email and time) is kept, the same as when the admin deletes a user.

## Unreleased — Route head and new app icon

- Share Video: while the route draws, the part already run dims, the latest stretch stays bright, and a marker shows where the runner is now, so out-and-back and repeated laps stay readable. The final frame is unchanged.
- New paper-cut app icon for the home screen, PWA and browser tab (the tab and the header logo use the runner crop). Light theme colour now matches the icon blue. `scripts/make-icons.py` regenerates every size from `docs/brand/app-icon-source.png`.
- Heritage: the big distance numeral keeps its decimal point (21.49, not 2149).

## Unreleased — Share Video

- Share card: every style now has an 8-second Share Video. Parts of the card rise in, the route draws at the run's real pace (from its splits), distance counts with the line, other numbers count up from zero, splits appear as the line reaches them, and the last 2 seconds hold the still card exactly.
- The share screen plays a Replay of the video in the preview. It plays when a style is picked unless "เล่นอัตโนมัติ" is off (remembered on the device; off by default with reduced motion). "▶ เล่นอีกครั้ง" plays it again.
- "ดาวน์โหลดวิดีโอ" saves an H.264 MP4 at the chosen card size, made in the browser; nothing is uploaded. A transparent background uses the theme background in the video. Browsers without H.264 WebCodecs see why the button is off. ADR 0012.
- Style buttons have one fixed width with a small gap, long names end with "…", and the strip no longer jumps when switching group.
- Run detail: a share icon button beside ⋯ opens the share screen; ⋯ no longer lists it.

## Unreleased — 36 more share styles and 22 more themes

- Share card: 36 new styles, 40 in all. The style picker groups them as คลาสสิก (Glass, HUD, Paper, Minimal), ดีไซน์ (Sheet, Ring, Bento, Poster, Neon, Stack, Medal, Bib, Receipt, Matrix, Scoreboard, Cover, Trail, Timeline, Swiss, Postcard), สไตล์แอป (Playing, Post, Chat, Feed, Bubble, Moments, Directions, Guide, Listing, Notes, Checklist, Gram, Cinema, Reel, Cart, Course) and สปอร์ตแบรนด์ (Drop, Campaign, Retro, Heritage). Only the open group's previews are drawn.
- App-inspired styles borrow layouts only. They draw no logos or brand names, take every colour from the chosen theme, and fill like/price/rating slots with the run's own numbers.
- Every style draws each metric the runner picks, at every size, and handles runs with no route, splits, heart rate or date.
- 22 more colour themes, 38 in all: Ayu Mirage, Ayu Light, Everforest Dark, Everforest Light, Kanagawa, Rosé Pine Moon, Catppuccin Frappé, Gruvbox Light, Solarized Dark, Tokyo Night Day, One Light, Material Palenight, Poimandres, Vesper, Oxocarbon, Flexoki Light, Cobalt2, plus Volt, Track, Pool, Sunrise and Forest Trail.
- `scripts/deploy.sh` waits for the Main workflow, which builds the image since tests moved to pull requests.

## Unreleased — Lap chart, Card calendar, MCP batch and guides

- Run detail: the lap table is now one fixed-height column chart (taller = faster, width = lap distance, dashed line = the run's average pace). Tap, drag, arrow keys or ‹ › pick a lap; the strip shows distance, time, pace, heart rate, seconds per km faster or slower than average, and whether the runner pressed Lap. Laps under 500 m are drawn but do not set the scale or the fastest/slowest tags. The light detail view now carries each lap's `trigger`.
- Training plan: opens on today's week with a 7-day strip and one day's workout card (why, how, result). Intensity such as `Z2` or `Z3–Z4` shows a heart-rate range from the runner's chosen zones and a feel sentence; notes show as numbered steps. Days slide sideways and can be swiped; "ดูทั้งเดือน" opens a month grid with Training Phase bands and the weekly plan-vs-actual chart. One bottom sheet adds and edits workouts and phases. The plan range response includes the runner's current HR zone edges.
- Planned Workouts have an optional Workout Purpose (up to 200 characters; migration `0028`), shown as "ทำไม" and settable over MCP.
- MCP: `apply_plan_changes` (plan scope) applies 1–100 workout/phase upserts and deletes all-or-nothing in one transaction, reports each failing operation as `{index, reason}`, and lets later operations refer to items created earlier in the batch by `ref`.
- Settings has a "เชื่อมกับ AI" guide (Claude custom connector steps, the server URL, a generic MCP config, starter prompts, and why ChatGPT is not supported yet), linked from the dashboard. The Garmin sheet lists Garmin's seven steps for creating a Personal API key, with warnings and fixes for common mistakes.

## Unreleased — Beginner LT field test

- LT page explains what the runner gets, why, and the 55–60 minute road LT Test Run step by step (warm-up, Lap at 15:00, 25:00 and 45:00, cool-down); one tap adds it to the training plan.
- "ใช้ run นี้คำนวณ LT" in a run's ⋯ menu computes the Field-test Threshold (LTHR and LT pace) from the 20 minutes between the 2nd and 3rd manual laps (Auto Lap ignored), falls back to the last 20 minutes of a ~30-minute manual lap or a runner-chosen start minute, and explains pauses, HR gaps or uneven pacing politely. Flawed results can still be kept with a permanent note (migration `0025`).
- The current value is the latest test; the runner can choose the average of two tests within 14 days, type a value, or let the AI set one with a reason; every value shows its source (migration `0026`).
- HR zones can come from LTHR (Friel %, migration `0027`); the LT page shows zones, descriptive guidance and the last 4 weeks' time in zone.
- MCP: `set_lt_test_run` and `set_lt_threshold` (plan scope); `get_thresholds` returns the Field-test Threshold and zone edges. Coach JSON carries `fieldTestThreshold` and no longer the DFA-a1 estimates (Full JSON unchanged).
- Normalized laps record their FIT lap trigger (normalizer `native-runs-stream.5`; stored runs reprocess).
- ADR 0009 (field test replaces DFA in the UI) and ADR 0010 (zones from LTHR, descriptive guidance).

## Unreleased — UI revamp

- Visitors get a landing page; signed-in `/` is a dashboard (latest run, this week vs plan, next workouts, LT, Garmin status).
- Navigation: Home · Runs · แผนซ้อม · LT · ตั้งค่า, a bottom tab bar on phones; the paper scene shows only on `/`.
- Runs is the run history: tap a row to open it, select mode for exports, a sync button and a "+" menu (add files, Garmin), drop files anywhere. The upload page is gone. Import and sync failures read as Thai reasons, never codes.
- Garmin is managed from a step-by-step sheet; Runs and Home start an incremental sync on open, limited to once per 5 minutes per account (shared with MCP).
- Run detail: summary cards, one chart with a Pace/HR/Cadence/Elevation switch over kilometres, a lap table with pace bars, one HR-zone bar, and a ⋯ menu for delete and reprocess. Detected Segments, LT1/LT2 cards and raw JSON are no longer shown.
- Weekly plan vs actual: actual as solid bars, plan as dashed outlines, values on the bars.
- Settings holds HR zones, theme and account.

## Unreleased — Run pages load what they show

- `GET /api/v2/runs/{id}` returns a light server-built view (a 31-minute run went from 12 MB to under 500 KB) and the service worker never fails a response when a cache write fails.

## Unreleased — Remote MCP for Claude

- `POST /mcp` (Streamable HTTP, stateless JSON-RPC) with OAuth discovery (RFC 9728/8414), dynamic client registration limited to the Claude callback and loopback, PKCE S256, resource-bound tokens and a per-scope consent page (`activities:read` required; `plan:write`, `garmin:sync` optional). Migrations `0018`, `0019`, `0021`.
- Tools: `list_activities`, `get_activity` (AI-coach JSON 2.1), `get_activity_samples` (1/5/10/30 s, half-open window, 1,200-row cap), `get_thresholds`, `get_plan`, plan write tools (AI-authored items; User items need `userConfirmed` to edit and are never deleted by AI), `sync_garmin` (incremental, once per 5 minutes) and `get_sync_status`.
- Refresh-token replay revokes the token family; Google sign-in state is bound to the browser with a cookie.

## Unreleased — Garmin Personal API sync

- Store one encrypted Personal API key per user (AES-256-GCM, `GARMIN_FIT_KEY_ENCRYPTION_KEY`; migration `0015`); Settings shows status, expiry and a warning under 14 days, and asks for re-entry when the key can no longer be decrypted.
- "ดึงจาก Garmin" pulls running activities incrementally or as a chunked backfill through the shared import pipeline; one job per account, receipts and deleted-run tombstones keep deleted activities from returning (migrations `0016`, `0017`).

## Unreleased — Admin PWA

- Separate admin identity (`ADMIN_USERNAME`, argon2id `ADMIN_PASSWORD_HASH`, `admin-hash` bin) and an installable Admin PWA at `/admin/` to approve, reject, suspend, reactivate and delete accounts, with an audit log (migrations `0014`, `0020`).
- Admin login counts attempts before hashing, caps concurrent checks, trusts `CF-Connecting-IP` only from `GARMIN_FIT_TRUSTED_PROXIES`, and refuses cross-site writes. The app port is published on `127.0.0.1` only.

## Unreleased — Coach JSON 2.1, charts, calendar and PWA

- AI-coach JSON 2.1: per-interval min/max, lap statistics with Pace:HR decoupling, time in HR zone, the matched Planned Workout, data-quality distance check and per-section provenance.
- Pace-per-lap and time-in-HR-zone charts (device zones, user override in Settings; migration `0012`); small-multiple metric charts on `@tanstack/charts` 1.5.
- Plan matching by local date (migration `0013`), weekly planned vs actual Timer Time and distance on the calendar and home overview, Run Activities shown on calendar days.
- Installable main-app PWA with offline viewing of opened runs and the calendar; editing is disabled offline.
- Decoder accepts real Garmin session timestamps and no longer pauses the timer on HR alert events (normalizer `native-runs-stream.2`); `tools/decoder-verify` compares against `fitdecode`.
- Real Garmin files (session timestamp equal to start) failed import with `INVALID_RUN_DOCUMENT`: the stream validator now accepts the derived session end, which rounds up to the whole second of the timer stop (normalizer `native-runs-stream.3`). `tools/decoder-verify` now also runs the full import validation (`import-verify` bin), and rejections log the internal check location.
- Migration `0022` drops the unused Fit Coach `activities` table.

## Unreleased — User approval status

- Add `users.status` (`Pending`, `Approved`, `Rejected`, `Suspended`; migration `0011`). Existing users become `Approved`; new Google sign-ins start `Pending`.
- Every data API (via the session extractor) returns `403 ACCOUNT_NOT_APPROVED` with the user's `status` for non-approved users; `/oauth/authorize` and OAuth token exchange/refresh refuse them. `/api/v1/auth/me` still works and now returns `user.status`.
- Remove `ADMIN_EMAILS` and `isAdmin` from `/api/v1/auth/me`; a separate admin identity replaces them.
- Web shows a "รออนุมัติ" page for pending users and a notice for rejected or suspended ones; sign-out stays in the header.
- Debug-only `/api/v1/auth/test-login` accepts `status=` (default `Approved`).

## Unreleased — Calendar and manual plan CRUD

- Add `planned_workouts` and `training_phases` (migration `0010`) with owner-scoped REST under `/api/v2/plan`: `GET ?from&to` lists workouts and overlapping phases; `POST`/`PUT`/`DELETE` on `/workouts` and `/phases`. Another owner's rows return `404`; invalid input returns `INVALID_PLAN_REQUEST`. Author is always `User` here. Match columns exist but matching is not implemented yet.
- Add the `/calendar` page: Monday-first month grid, Training Phase bands, several workouts per day with slot, kind and author badges, and a create/edit/delete dialog.

## Unreleased — Design tokens, Latte/Mocha theme, app shell

- `tokens.css` is now the single source of colour, font and space tokens (OKLCH via `light-dark()`), with metric colours (pace blue, HR red/pink, power peach, cadence teal, elevation green). `src/lib/tokens.test.ts` asserts every text token is at least 4.5:1 on every surface in both themes.
- Latte (white) and Mocha themes follow the OS by default. The header toggle stores the choice in `localStorage` (`rg-theme`); an inline script in `index.html` sets `data-theme` before first paint, so there is no flash.
- New app shell: Diorama paper-cut hero scene (hand-drawn SVG, SVG-filter shadows and paper grain, petals respect `prefers-reduced-motion`), floating header with nav and theme toggle. Fonts are now IBM Plex Sans Thai Looped and Geist Mono.
- New paper-cut runner favicon (SVG, follows `prefers-color-scheme`) and `icon-192`, `icon-512`, `maskable-512`, `apple-touch-icon` PNGs rendered by `bun run icons` (`apps/web/scripts/render-icons.ts`).

## Unreleased — Subtract fixups

- Remove the one-time `legacy-data-migrator` tool and `docs/postgresql-migration.md`; the production cutover is done. Legacy summaries stay readable in Postgres (`runs_legacy_summaries`).
- Unknown `/api/*` paths return the JSON `404` instead of the SPA `index.html`.

## Unreleased — Remove FIT Coach (ChatGPT Actions)

- Remove `GET /api/v1/activities*` and its bearer-token extractor; the paths now return the standard `404`.
- Remove `docs/fit-coach-*`, the Thai prompt editor on the history and detail pages, the `GARMIN_FIT_CHATGPT_*` variables, and related error codes.
- Keep the OAuth authorization server for the upcoming MCP server. Its client registry is now empty (no environment-configured client), so authorize and token requests are rejected until dynamic client registration lands.
- Keep the Runs Coach/Full JSON export. Legacy `activities` projection writes remain; dropping that table needs a separate migration.

## Unreleased — Runs cutover integration

### Removed

- Remove the running-shoe feature: the `/shoes` catalog and detail routes, the
  static catalog, images and size-recommendation logic, the home-page shoe
  sections, the `Shoes` navigation link, and the `/admin/transcripts` queue UI.
- Remove the `/api/admin/transcript-entries` API. Migration `0009` drops the
  `transcript_entries` table, which deletes any stored transcript rows.

บันทึกนี้เป็นงาน integration branch ไม่ใช่ production release Unchanged check/test/build
ล่าสุดผ่าน 643.58 s: Bun 109, CLI TAP 8 และ Rust 221 ใน 25 groups, 0 fail,
3 existing ignored ตามเดิม; unchanged e2e ผ่าน 90.36 s โดย failed tests เป็น `[]`
Current protected same-PG/API restart ผ่าน 19.02 s และ R5/R9 ผ่านทั้งเจ็ด gates ใน 337.05 s
รวม actual encrypted PostgreSQL restore/native re-decode Current isolated faults ผ่าน 104.71 s
Accepted browser 51/native Full 100k และ natural/worker/decode proofs คง pre-cancel identities
Current-source Full API runtime ผ่าน 141.81 s กับ fresh809,192,713-byte pin/frozen native100k
oracle/parent-memory observations ไม่ relabel pre-cancel browser artifact เป็น current binary
AT-34 exact-owned clone ผ่าน 27 cases/1235.26 s และ independent review correct0.97/findings[]
Independent current-Full review correct0.96/findings[] ยืนยัน actual scoped proof
สถานะและ final Git/workspace integration receipts ติดตามใน external evidence index;
software/source evidence ไม่แทน independently licensed physiological reference gates
เก็บ failed/inconclusive/timeout attempts เดิม ไม่อ้าง production หรือ whole-tree source hash

### Merged decoder and analysis changes

- Add a profile-verified Garmin-running decoder with CRC, manufacturer, and
  single-running-session checks and explicit unsupported reasons.
- Separate decoded archive and normalized schema 2.0.0. Retain ordered FIT
  identities, validity, supported native/developer values, provenance,
  full-resolution samples, recorded laps, timer events, and genuine recorded RR.
  Unknown metrics stay null; unsupported RR timing stays unanchored.
- Stream decoder JSON to a writer instead of returning a whole-archive runtime
  JSON value. Vendor MIT fitparser fixes for header CRC handling, packed
  components, accumulation, numeric metadata, and field preservation.
- Add observed-workload segmentation, quality/rejection reasons, immutable
  numerical-input projections, and independent experimental DFA-a1 VT1/VT2
  proxies under LT1/LT2 labels. Preserve device-reported thresholds separately.
- Record method versions, actual numerical traces, event-time historical
  cutoffs, seven-day recency, distinct observation groups, and target-specific
  abstention. Version the open selector adaptation; do not infer maximal intent
  or extrapolate beyond observed evidence.
- Add licensed synthetic Garmin/RR fixtures, independent numerical comparator
  artifacts, and capacity generators with manifests. These do not establish
  physiological validity or production performance.

### Merged web changes

- Move authenticated upload/history/detail consumers to Runs v2 while retaining
  existing web route paths. Accept direct FIT or ZIP and show per-item outcomes,
  processing/freshness, legacy source-unavailable state, and experimental labels.
- Preserve explicit selection across pagination, filtering, and ordering;
  separate Coach and Full Copy/Download actions with independent privacy opt-ins.
  Clipboard reads exact pinned server text. Download delegates the authenticated
  snapshot URL to the native browser rather than materializing the full file
  in JavaScript. Failure messages do not claim a completed save.
- Add linked Pace/HR/Power inspection and zoom, recorded-lap and detected-segment
  overlays, gap handling, and disclosed display-only sampling.
- Add numeric Canvas PNG cards with three layouts, square/portrait sizes,
  Light/Dark/Transparent themes, and optional local raster photos. Keep photos
  off the API and original EXIF out of the generated PNG.
- Provide editable ChatGPT/Claude prompts copied separately from activity JSON
  and PNG. No runtime LLM request or AI API key is added.
- Read native numeric timer event enums for pause boundaries. Keep duplicate
  timestamps individually inspectable by stable native sample index, including
  keyboard and pointer selection. Allow each dismissed LT target suggestion to
  reopen independently through an accessible control.

### Root integration changes

- Include vendored decoder dependencies and migrator source in Docker's locked
  Rust build stage; retain the existing single non-root API/web runtime image.
- Guard both root test modes with explicit disposable `TEST_DATABASE_URL`,
  exact server `PGDATA`, and PostgreSQL 18 checks before build/startup/migrations.
  Build a fresh native API and use Cargo's reported executable for decoder-child
  tests; do not fall back to an ambient application database or old binary.
- Disable Bun dotenv loading in test/build/check entrypoints and document the
  required outer `bun --no-env-file`. Keep Docker test storage uniquely owned.
- Align README and product guidance with selected privacy-filtered exports,
  immutable sources/revisions, experimental science limits, and protected
  CLI, FIT Coach OAuth, Shoes, Google sessions, and transcript administration.
- Add standalone operator-only `runs-reset` with read-only default planning,
  explicit target/scope fingerprints, restricted backup binding, and destructive
  apply confirmations. It is never invoked by startup, migration, or deployment.
  Actual exact-owned clone ผ่าน27 casesตามหลักฐานด้านบน; production applyยัง unauthorized
- Document native privacy/type fidelity with MIT fitparser 0.11.0's generated
  profile 21.202.0 callbacks as the sole wire/scaling/component/enum authority.
  Supplemental shape facts are only 212 `array: true` declarations from
  [first-party `garmin_fit_sdk/profile.py`](https://github.com/garmin/fit-python-sdk/blob/06bd8910bcf84d832d6cc98071a467f5a13e2339/garmin_fit_sdk/profile.py),
  tag `21.202.0`, header `Profile Version = 21.202.0Release`, commit
  `06bd8910bcf84d832d6cc98071a467f5a13e2339`, source SHA-256
  `43168b75f7db62c3f16dfd68fbf54722048eeedf6d4fbfa21fd50affaaff9eb4`.
  Boolean facts supply no fixed/dynamic element counts and no SDK parity claim.
  The in-code guard uses 73 flags for 18 callback-covered global messages, not
  blanket support for all 212 source declarations.
- Require native primitive/wire/shape/semantic checks before privacy export;
  unknown, undeclared, malformed, and developer-context-colliding fields fail
  closed even with opt-ins. Allowed arrays retain every valid source position,
  null/zero, raw value, and source reference without caps. Preserve actual
  scale/offset and Event subfield meaning instead of trusting decoded labels.
  Keep earlier native privacy/API proofs distinct from the accepted pre-cancel
  19/19 API, native Full, and completed four-consent UI privacy proofs. Preserve
  their executable identities; no current cancellation-ELF browser rerun is
  claimed. No restricted SDK runtime, processor,
  bridge, library use, benchmark, or comparative evaluation is claimed.
- Gate Full normalized and Coach fields with bounded compact proof from the same
  already-stored decoded revision, once per selected activity. Reject wrong-wire
  values hidden by older canonical numeric caches; remove optional unprovable
  values, matching references, and dependent derived permissions. Required
  unprovable values fail atomically with `422 RUNS_EXPORT_SOURCE_UNPROVABLE`.
  Require stored profile version `21.202.0` and exact chosen MIT profile/vendor
  source receipts before canonical authorization; missing/mismatched receipts
  fail with `422 RUNS_EXPORT_SOURCE_UNPROVABLE` before publication.
  Valid older data from that producer remains eligible despite different
  raw/normalizer/archive hashes, without forced reupload/reprocess; this is not
  blanket acceptance of older profiles.
- Stamp successful stored snapshots with internal policy
  `native-source-proof-v1`, without adding a public envelope field. Missing or
  old stamps fail GET/HEAD with `404 EXPORT_UNAVAILABLE`; transport checks abort
  incompatible admitted bodies. Never rewrite immutable snapshot bytes.
- Preserve storage-read failure categories: actual database/connection failures
  return `500 RUNS_STORAGE_FAILED`, stored-document integrity failures return
  `500 RUNS_DOCUMENT_INTEGRITY_FAILED`, and malformed/schema/input-budget failures
  remain semantic. An already-started stream fails rather than cleanly ending
  a shortened download. Earlier full API proof remains pre-grouping-fix;
  ต่อมา pre-cancel API proof ผ่าน19/19; current cancellation/runtime proofs แยก scopeด้านบน
- Preserve original typed visitor errors in the shared streaming scanner.
  A real PostgreSQL export-chunk INSERT failure inside a Coach callback remains
  HTTP 500 rather than becoming an invalid-document HTTP 422; no snapshot
  publishes, and a healthy later export recovers.
- Preserve explicit null native developer identity through Full export instead
  of mistaking a missing identity for developer data. Non-null developer
  identities and unknown developer fields still fail closed. Verify real-native
  values, raw values, source references and privacy under all four consents.
- Make export regression guards use explicit absolute `PGDATA` matched against
  the actual PostgreSQL 18 server and a loopback `_test`/`_rehearsal` URL, rather
  than requiring a disposable directory to live beneath `/tmp`. Keep the full
  normal test commands and privacy assertions; do not ignore failing tests.
- Match legacy import/verify to the native Runs activity schema. Keep same-owner
  legacy extraction checks and prove genuine native source/manifest integrity
  without manufacturing extractions or weakening protected-table fingerprints.
  The destructive regression fixture requires an explicit disposable `_test`
  or `_rehearsal` URL, matching actual PGDATA, PostgreSQL 18, and a fresh native
  decoder executable.
- Limit transport-reader death recovery to the same boot and PID namespace.
  Foreign scopes remain fenced without trusted supervisor death proof; no
  cross-host or replacement-container recovery is claimed.
- Correct observation identity in the shared stream producer: identical native
  records under 14-byte and 16-byte FIT headers differ only in summary
  `sourceReferences` byte offsets, but hashing the whole summary incorrectly
  separates their observation groups. The implemented fix excludes only those
  provenance references from the hash and restores the exact native references
  without cloning or rewriting immutable revisions.
- Bump only observation rule `exact-stream-v2` to `exact-stream-v3`, through
  the shared constant/hash domain, stored metadata and desired versions.
  Existing version scanning forces native processing; initial store and atomic
  publication update current fingerprints/groups and three-peer evidence;
  current history is rule-gated. Already-stored duplicate groups must not mix
  old and corrected identity even before release. Decoder/profile, normalizer,
  source authority, scientific method, schema and projection versions stay unchanged.
- Retain actual fail-before/pass-after native header and three-peer regressions,
  plus actual v2-to-v3 native HTTP reprocessing of two genuine immutable sources.
  Source IDs/bytes/summary references and old v2 metadata remain unchanged;
  current v3 fingerprints/groups agree. The same old session and old Full
  pinned bytes remain available after restart and native reprocessing.
  This proof predates the final physical-capacity and new-export/history fixes.
- แก้ expiry-only admission ด้วย kernel-backed physical completion guard ครบสาม stages,
  native CPU/thread lifetime และ inherited child FD; decode callers ทั้ง 13 จุดรับ actual
  parent admission Genuine before-test fail 3.72 s และ after-test pass 0.09 s
  (รวม build 28.12 s) มี source table และ migration `0008` รองรับงานนี้
  ไม่เปลี่ยน method, decoded/normalized schema, caps, TTL หรือ slot count
- Correct new-export/list/detail observation-rule precedence: an old manifest
  remains pending/stale even with failed history; new Full/Coach creation rejects
  it while old pinned GET/HEAD bytes stay unchanged. The genuine archived-native
  regression passes in 1.34 s, also preserving current-rule failed/ready
  precedence and source/profile/method receipts. Final scoped runtime proofs are recorded above.
- Add build-script migration-directory tracking for both API migrations and
  the legacy migrator's shared API migration directory, with matching Docker
  build copies. An earlier unchanged full run fails `MigrationFailed` because
  PostgreSQL has migration 8 but cached legacy SQLx metadata contains only 1–7.
  After both directory trackers and Docker copies, actual native legacy scoped
  proof passes in 3.72 s and the unchanged full normal run passes. Earlier
  missing `RUNS_DECODER_EXECUTABLE` is a scoped setup issue, not a product error.
  CLI errors/schema checks/assertions remain unchanged.
- Retain actual R8 Linux native faults/recovery and automatic global admission
  proof: all 11 gates pass with 79 queued jobs, real-time overlap, live leases
  and kernel hard caps on the pre-grouping-fix binary. Keep the older manual
  non-overlapping attempt explicitly inconclusive. Historical source fingerprint
  `74a0e5da68f0f6fb2107b426c6167daa6df46bae4f0bf5f747c441d0746e05e0`
  covers only its 204 enumerated files, not the current tree or Docker context.
- Retain the accepted pre-cancel debug 100k timeout with stale old revision
  and disabled new export preparation. Source-identical optimized native
  release reprocessing succeeds at generation 12/rule 3 without cap/TTL changes.
  Accepted pre-cancel Full Download has 809,192,701 bytes and SHA-256
  `427788e4550961fae93ecde80e7bf1163d589fbbc7952864fe0b2ed1ec97392c`;
  independent native verification checks all 100k samples, values, raw fields,
  source references, missingness and default privacy. Full Copy exposes a
  truthful native-download fallback, not an inferred underlying exception.
  Coach Copy succeeds and its native Download matches the same pinned bytes.
- Correct source-receipt boundaries: historical 204 includes 13 web tests and
  the vendor component test, but excludes API/legacy tests, docs, FIT, DB,
  generated/private environment files. Selected 207 และ E9d selected208 เป็นประวัติ;
  selected208 ล่าสุดมี SHA-256
  `7a9e7440254489ffae91b3ea059cdff080d456b30ad87694f34e6a3cf873c238`
  ไม่ใช่ whole-tree, Docker context, private environment, PostgreSQL หรือ generated identity
- จำกัด builder cancellation mapping ให้ `404 EXPORT_UNAVAILABLE` เฉพาะ watch failure
  ที่ independent affected-tombstone query ได้ `Ok(true)` ไม่ remap PG/serialization/storage
  errors แบบเหมารวม ไม่เพิ่ม positive-path query; `JoinError` คง 500
  Actual no-tombstone materialization callback failure ยังเป็น `500 RUNS_STORAGE_FAILED`
  และ corrupt GET ยังเป็น 500 R5/R9 current proof ครบเจ็ด gates รวม rollback/no pin,
  transport revocation, no rebirth, actual encrypted restore และ offline corrupt-copy refusal
  Transport guard ใช้ Arc/Weak กับ token `activeReads`/`readProcesses`; SQL shared-owner lock
  commit ก่อน chunk transport จึงไม่อ้างว่าถือ ShareLock ตลอด stream
- AT-34 exact-owned clone ผ่านครบ 27 cases: 24 retained negative cases และสาม actual
  confirmed applies ใน 1235.26 s Original source 200 rows, Shoes, schema, protected state,
  FK และ source bytes ไม่เปลี่ยน Clone owner-native 2/all-native 198/running-legacy หนึ่งคู่
  ถูกลบตาม scope ที่ยืนยัน โดยคง other-owner/legacy/cycling/NULL rows ตามแต่ละ stage
  Final source dump/encrypted backup ใหม่ verified แต่ไม่ physically restore dump ใหม่นี้
  Prior real clone restore/83 unique native re-decodes/121 declared hashes คง receipt เดิม
  Failed/timeout attempts เดิมยังคงอยู่ ไม่มี Drop/Truncate/source reset หรือ product-cap change
- Current Full pin `f2597886-e52e-40a2-a1fd-e467fd0394fd`/SHA-256
  `60e45793b11cf6d62a0940945676e1bc6d7344a3ca5eb0e858dd8651cb85f31c`
  ผ่าน streamed GET/no truncation/default privacy และ frozen native100k oracle
  API parent sampled VmRSS peak/kernel lifetime VmHWM 116,195,328 bytes; ไม่ใช่ isolated-run
  peak หรือ 512 MiB/60 s parent bound ไม่อ้าง UI/new decode/global rerun

### Merged Core implementation

Core implements immutable original FIT storage, stable owner-scoped
IDs/deduplication, coherent revision manifests, durable bounded jobs, reprocess
and version scanning, event-time evidence invalidation, permanent deletion,
and authenticated pinned Coach/Full exports. Export defaults omit location and
device identifiers independently; unknown fields remain omitted even with both
opt-ins. Snapshots expire after 15 minutes and deletion revokes them.

Core also retires obsolete extraction APIs without an unsafe download
fallback, preserves source-less legacy summaries without inventing FIT, and
keeps FIT Coach's v1 OAuth activity projection separate. This paragraph is a
merged implementation inventory, not evidence of exercised behavior.

- Keep decoder cancellation in the child-owning scope and await kill/reaping
  before releasing its workspace or capacity; drain non-abortable worker CPU
  work when job/global-slot authority is lost.
- Complete historical jobs in their publication transaction with final live
  lease, generation, current-manifest, evidence-manifest, and tombstone fences.
  Accepted pre-cancel natural/worker/decode global overlap receipts retain
  their original executable identities. Current Linux09f isolated fault/native
  recovery and Darwin074 protected/R5/R9 recovery proofs are complete. No
  current09f global overlap rerun is claimed.

### Remaining release limits

- Paired licensed human running RR and independent gas-exchange references,
  participant-level holdout validation, and empirical uncertainty are missing
  for validated VT claims. Lactate claims additionally require paired running
  lactate references. Synthetic numerical agreement does not close these gates.
- Quantified workload-detector accuracy needs independent human annotations.
- Actual production hardware/storage budgets, physical mobile/browser support,
  provider login, backup policy, and deployment authorization remain separate
  from disposable integration verification.
