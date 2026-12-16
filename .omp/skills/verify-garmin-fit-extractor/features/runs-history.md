# Runs history list

The user's activities, grouped by month, newest first, loaded by infinite scroll.

## Sub-features
- Page title `Runs`, subtitle `N กิจกรรม`; rows grouped under `data-testid=runs-month` (Buddhist-era month heading, e.g. `กันยายน 2564`).
- Infinite scroll in pages of 50 via sentinel `runs-more` (`กำลังโหลด…`, then `ครบทุกกิจกรรมแล้ว`). No previous/next buttons; the URL keeps only `?order=asc|desc`.
- Sort: icon `runs-sort` (aria-label `เรียงลำดับ`) opens `runs-sort-sheet` with radios `ใหม่สุดก่อน` (default) / `เก่าสุดก่อน` → `/history?order=asc`.
- Select mode: nav button `เลือก` (`aria-pressed`, becomes `เสร็จ`; disabled with 0 runs). Row checkboxes `เลือกกิจกรรม <uuid>` (visually hidden, use `check({force:true})`), strip `เลือก N กิจกรรม` / `เลือกที่โหลดแล้ว` / `ล้างการเลือก`, export bar `เลือกไว้ N กิจกรรม` + `ส่งออก JSON` (see export-json.md). The tab bar hides while selecting.
- Garmin entry points (not exercised; need a Garmin connection): sync icon `runs-sync` (`data-state`, `connect` offline), `garmin-invite` card, `ดึงย้อนหลังจาก Garmin` in the `+` sheet, pull-to-refresh.
- List polls every 3 s while a run is queued or processing.

## How to get to it (user POV)
Sign in (lands on Home `/`) → Runs tab (`nav[aria-label="เมนูหลัก"]` link `Runs`, `/history?order=desc`).

## Driving it with Playwright
After `drive.ts import`, `getByTestId("history-table").locator("a.runs-row-link")` has one row per activity (up to 50 before scrolling); each `href` is `/extractions/<uuid>?order=desc`. Row count must equal `select count(*) from runs_activities where owner_id = (select id from users where email = '<slug>@example.test')`.

## Gotchas
- Empty state: heading `ยังไม่มีกิจกรรมวิ่ง` plus a `เพิ่มไฟล์` button; `history-table` is not in the DOM.
- List is owner-scoped: use the same `?user=` slug for UI and SQL (`runs_activities.owner_id`).
- Row delete lives on run detail, not here.
