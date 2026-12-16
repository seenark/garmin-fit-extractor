# Import FIT/ZIP files

Upload `.fit` or `.zip` activity files; each item gets its own outcome row.

## Sub-features
- Runs nav-bar `+` button (aria-label `เพิ่ม`) opens sheet `เพิ่ม` (`runs-add-sheet`) with rows `เพิ่มไฟล์` and `ดึงย้อนหลังจาก Garmin`. The empty state also has a `เพิ่มไฟล์` button.
- Sheet `เพิ่มไฟล์`: picker `เลือกไฟล์ FIT หรือ ZIP`, `selected-file` list, submit `add-files-submit`. Client validation (inline `role=alert`, submit disabled): 1–10 files, `.fit`/`.zip` only (`X ต้องลงท้ายด้วย .fit หรือ .zip`), not empty, ≤ 20 MiB, name ≤ 255 bytes, no control characters.
- Submit closes the sheet at once; the result card renders above the list (`กำลังนำเข้าไฟล์…` while busy).
- Drag-and-drop onto `.runs-drop-zone` shows `data-testid=runs-drop-overlay` and imports without the sheet.
- Result card: heading `ผลการนำเข้า` (or `นำเข้าสำเร็จบางส่วน` on mixed outcomes), count line `นำเข้า N · ซ้ำ N · ไม่รองรับ N · ไม่สำเร็จ N · คำเตือน N`, one `batch-result` row per item (`data-status` = `imported`, `duplicate`, `unsupported`, `failed`) with a Thai reason (never the raw code). `imported`/`duplicate` rows link `ดูรายละเอียด`.
- ZIP: one row per member (`garmin_mixed.zip::garmin_run.fit [member 1]`). The 50 FIT members / 1000 entries / 100 MiB extracted caps are per request across all ZIPs; exceeding one aborts the whole batch with no rows and a page `role=alert` `ไฟล์ ZIP มีข้อมูล FIT มากเกินกว่าที่ระบบรองรับ`.

## How to get to it (user POV)
Sign in → Runs tab (`/history`) → `+` → `เพิ่มไฟล์` → choose file → `นำเข้าไฟล์`.

## Driving it with Playwright
`bun --no-env-file $S/drive.ts import [fixture]`. Observable end state: `batch-result[data-status=imported]`, one more `a.runs-row-link` in `history-table`, `runs_activities` +1 and `runs_sources` ≥1 in Postgres.

`drive.ts` reads `getByTestId("batch-result")` strictly, so the override must yield one `imported` row: `garmin_run.fit`, `garmin_trail.fit`, `garmin_run.zip`. For other fixtures, wait for the `POST /api/v2/runs/imports` response, then count rows by `data-status`:
- `garmin_mixed.zip` (members `garmin_run.fit`, `cycling.fit`, `non_garmin_run.fit`, `corrupt.fit`): fresh user → imported 1, unsupported 2, failed 1; if `garmin_run.fit` was imported before, that member is `duplicate`.
- `corrupt.fit` → one `failed` row, reason `ไฟล์ FIT เสียหายหรืออ่านไม่ได้…`.

## Gotchas
- Same bytes twice → `duplicate` (not an error), per owner.
- Result rows from the previous upload stay on screen until the next response lands; wait for the response, not just for a `batch-result`.
- Decode runs in a child of the API binary (`RUNS_DECODER_EXECUTABLE`); launch.sh sets it to the built binary.
