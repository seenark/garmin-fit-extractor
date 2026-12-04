# Runs history list

Paged, sortable list of the user's activities.

## Sub-features
- Sort selector (newest first default), `ก่อนหน้า`/`ถัดไป` paging, `เลือก` multi-select mode.
- Sync/backfill entry points (`ซิงก์ Garmin`, `+` menu) need a Garmin connection — not exercised.

## How to get to it (user POV)
Sign in → `/history` (also the Runs tab).

## Driving it with Playwright
After `drive.ts import`, `getByTestId("history-table").locator("a.runs-row-link")` has one row per activity; each links to `/extractions/<uuid>`. Row count must equal `select count(*) from runs_activities` for that user.

## Gotchas
- Empty state shows the `เพิ่มไฟล์` button instead of rows.
- List is owner-scoped: use the same `?user=` slug for UI and for SQL checks (`runs_activities.user_id`).
