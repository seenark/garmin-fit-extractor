# Import FIT/ZIP files

Upload `.fit` or `.zip` activity files; each file gets an ordered per-item outcome.

## Sub-features
- Add-files sheet (button `เพิ่มไฟล์`, also in the `+` menu) with client validation (only `.fit`/`.zip`).
- Drag-and-drop onto `.runs-drop-zone` (overlay `runs-drop-overlay`).
- Statuses in `batch-result`: `imported`, `duplicate`, `unsupported`, `failed` (Thai reason, never the raw code).
- ZIP: up to 50 FIT members, partial success keeps valid siblings.

## How to get to it (user POV)
Sign in → Runs (`/history`) → `เพิ่มไฟล์` → choose file → submit.

## Driving it with Playwright
`bun --no-env-file $S/drive.ts import [fixture]`. Fixtures: `apps/api/tests/fixtures/runs/garmin_run.fit` (valid), `garmin_run.zip`, `garmin_mixed.zip` (ZIP with good + bad members), `corrupt.fit`/`bad_file_crc.fit` (expect `failed`). Observable end state: `batch-result[data-status=imported]`, one more `a.runs-row-link` in `history-table`, `runs_activities` +1 and `runs_sources` ≥1 in Postgres.

## Gotchas
- Same bytes twice → `duplicate` (not an error); the journey expects `imported`, so use a fresh DB or a new fixture.
- Decode runs in a child of the API binary (`RUNS_DECODER_EXECUTABLE`); launch.sh sets it to the built binary.
