---
name: verify-garmin-fit-extractor
description: Drive and prove Runner's Garage (garmin-fit-extractor) end to end — Axum API + React web UI + PostgreSQL — in a real browser against a private, throwaway instance. Use when you changed anything under apps/api or apps/web and must show the FIT import, history, run detail or JSON export flows still work.
---

# Verify Runner's Garage

Surface: web UI (Thai-language SPA, TanStack Router) served by the Axum API, backed by PostgreSQL 18. Also exists: `apps/admin` (admin PWA at `/admin/`, not covered here), a Rust-only CLI path (not covered here), and an MCP endpoint (`/mcp`; launch.sh sets `GARMIN_FIT_APP_ORIGIN` to the verify URL, and `scripts/check-app.ts` calls it).

Needs on PATH: `cargo`, `bun`, `jq`, `curl`, `lsof`, PostgreSQL 18 binaries (`initdb`, `pg_ctl`, `createdb`, `psql`), Playwright chromium (`cd apps/web && bunx --no-env-file playwright install chromium` once).

## Launch

```bash
S=.omp/skills/verify-garmin-fit-extractor/scripts
bash $S/launch.sh      # ~5 s warm, minutes on a cold cargo build
```

Creates `/tmp/gfe-verify` (private PostgreSQL on :55499, empty DB `gfe_verify_test`), builds the **debug** API (release builds compile out `test-login`), builds the web app into `apps/web/.e2e-dist-verify-3199/` (gitignored), starts the API on `http://127.0.0.1:3199` fully detached. Ready = `/healthz` ok AND SPA served AND migrations applied; the script prints `ready: ...`. Override with `VERIFY_API_PORT`, `VERIFY_PG_PORT`, `VERIFY_DIR`, `EVIDENCE_DIR`. It refuses to run if its dir or ports already exist — it never touches the shared Postgres on :55432/:5432 or an app on :3000/:8100.

Auth: Google OAuth cannot run offline. The debug API accepts `GET /api/v1/auth/test-login?user=<slug>[&status=Pending][&consent=none]` (set by `GARMIN_FIT_TEST_AUTH=true`, which launch.sh sets), sets a real session cookie for an Approved test user `<slug>@example.test` with the current Privacy Policy already accepted, and redirects (303) to `/` (Home), not `/history`. `consent=none` leaves consent missing so the Privacy consent screen (`data-testid=privacy-consent`) shows instead of the app. Admin app test creds: `e2e-admin` / `e2e-admin-password`.

## Doctor

```bash
bash $S/doctor.sh      # read-only; exit 0 = worth driving
```
Checks: API pid alive, port owned by that pid, `/healthz`, binary newer than `apps/api/src` + migrations (else relaunch), `test-login` enabled, private Postgres reachable. Run it first whenever anything looks off.

## Drive

```bash
bun --no-env-file $S/drive.ts import     # upload garmin_run.fit via UI, verify list + DB rows
bun --no-env-file $S/drive.ts detail     # import, then open the run detail page
bun --no-env-file $S/drive.ts export     # import, select, prepare/preview/copy Coach JSON
bun --no-env-file $S/drive.ts import path/to/other.fit   # optional fixture override
```
Each run uses the cookie of user `verify`; re-running `import` with the same bytes yields `duplicate`, not `imported` (identical bytes dedupe per owner) — relaunch for a clean DB, or pass another fixture from `apps/api/tests/fixtures/runs/`. Handles used (stable): nav button `getByRole("button",{name:"เพิ่ม",exact:true})` → dialog `เพิ่ม` → button `เพิ่มไฟล์`, dialog `เพิ่มไฟล์`, label `เลือกไฟล์ FIT หรือ ZIP`, `data-testid` `add-files-submit`, `batch-result` (`data-status`), `history-table` with `a.runs-row-link`, detail radiogroup `เลือกข้อมูลที่แสดง`, status badge `.runs-processing .status-badge` = `พร้อมอ่าน`, `run-distance`, 5 × `.rd-stats > div.rd-stat`, button `เมนูเพิ่มเติม` → menuitem `AI-coach JSON` → dialog `AI-coach JSON` (`เตรียม Coach JSON`, `ตรวจ snapshot ก่อน Copy`, `Copy Coach JSON`). Per-feature recipes: `features/README.md`. For ad-hoc driving use the same `chromium` import as `drive.ts`; the repo's own Playwright specs live in `apps/web/e2e/` (mostly mocked API; `scripts/e2e.ts` is the full suite and needs a disposable `TEST_DATABASE_URL` + `PGDATA`).

## Test data (required before deploy)

Load the synthetic dataset (every data shape that has broken before) into the running instance, then **look at the surface you changed with it** in a browser. Do not deploy a user-visible change without that look.

```bash
B=http://127.0.0.1:3199
TEST_DATA_SESSION=$(curl -s -o /dev/null -c - "$B/api/v1/auth/test-login?user=dataset" | awk '$6=="garmin_fit_session"{print $7}') \
  bun --no-env-file scripts/test-data.ts --base-url $B
```
Then open `$B/api/v1/auth/test-login?user=dataset` and go to the changed page. The dataset follows the current Thai week; `--reference-date YYYY-MM-DD` picks another. Needs `python3`.

## Signed-in check (what a deploy runs)

`scripts/check-app.ts` signs in as the Test Account, reloads its dataset when the week has changed, opens Home, the half marathon and Year Wrap, and calls MCP `list_activities`, `get_activity` and `get_activity_samples`. Against the launched instance it takes credentials from the debug `test-account` binary beside the API binary:

```bash
source $S/env.sh
TEST_ACCOUNT_COMMAND="DATABASE_URL=$VERIFY_DATABASE_URL GARMIN_FIT_APP_ORIGIN=$VERIFY_URL $(dirname "$(cat "$VERIFY_DIR/api.bin")")/test-account" \
  bun --no-env-file scripts/check-app.ts --base-url $VERIFY_URL
```
A failure prints `check failed at <step>: <reason>` and exits 1. `scripts/check-production.sh` runs the same check on production over SSH; `scripts/deploy.sh` calls it.

## Evidence

Written to `test-results/verify/<feature>/` (gitignored; **survives cleanup**): numbered screenshots (`1-history-before`, `2-file-selected`, `3-imported`, `4-detail`, `5-export`), `db.txt` (row counts before/after), `coach.json` (exact clipboard text). Proof standard:
- Go through the UI path a user takes; don't POST to `/api/v2/runs/imports` and call it done (use API calls only for setup of a *different* feature's precondition, and say so).
- Capture the action and the result, and check side effects in Postgres: `psql -h 127.0.0.1 -p 55499 -U verify -d gfe_verify_test -Atc "select count(*) from runs_activities"` (also `runs_sources`).
- `test-login` is a debug-only shortcut for the *login* step only; everything after it is the real app. Note it in your report.
- Screenshots are `fullPage`; a sheet animating closed/open can look faded — take `shot` after `expect` if it matters.
- Server log for failures: `/tmp/gfe-verify/api.log`.

## Cleanup

```bash
bash $S/cleanup.sh
```
SIGTERM (then SIGKILL after 5 s) to the recorded API pid, `pg_ctl stop` on the private data dir, removes `/tmp/gfe-verify` and the web build dir. Never `pkill`. Run it after a failed launch or drive too. Evidence stays in `test-results/verify/`.

## Known limits

- One instance at a time per port pair; use `VERIFY_API_PORT`/`VERIFY_PG_PORT` for parallel runs.
- `drive.ts` asserts a single `batch-result` row: only `garmin_run.fit`, `garmin_run.zip` and other one-run fixtures work as the override. Multi-member ZIPs or failing fixtures need the recipe in `features/import-runs.md`.
- Garmin sync and Google OAuth are not scripted (need external services). MCP is scripted only for the three read tools in `scripts/check-app.ts`. The admin PWA has a recipe only (`features/admin-approval.md`).
- Surfaces with no feature file yet (all reachable offline): Home `/`, plan calendar `/calendar` (Run Types sheet), Shoes `/shoes`, `/shoes/<id>`, `/shoes/unassigned`, LT `/lt`, Share Card editor `/extractions/<id>/share`, Summary Card `/summary?from=&to=`, Settings `/settings` (account self-deletion), Privacy Policy `/privacy` and the consent screen. Map Context needs `GARMIN_FIT_MAP_TILES` (a `.pmtiles` file); without it the Map tool shows `แผนที่ยังไม่พร้อม`.
