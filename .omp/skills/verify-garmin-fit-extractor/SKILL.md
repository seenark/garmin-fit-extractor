---
name: verify-garmin-fit-extractor
description: Drive and prove Runner's Garage (garmin-fit-extractor) end to end — Axum API + React web UI + PostgreSQL — in a real browser against a private, throwaway instance. Use when you changed anything under apps/api or apps/web and must show the FIT import, history, run detail or JSON export flows still work.
---

# Verify Runner's Garage

Surface: web UI (Thai-language SPA, TanStack Router) served by the Axum API, backed by PostgreSQL 18. Also exists: `apps/admin` (admin PWA at `/admin/`), a Rust-only CLI path, and an MCP endpoint (`/mcp`, needs `GARMIN_FIT_APP_ORIGIN`) — not covered here.

Needs on PATH: `cargo`, `bun`, `jq`, `curl`, `lsof`, PostgreSQL 18 binaries (`initdb`, `pg_ctl`, `createdb`, `psql`), Playwright chromium (`cd apps/web && bunx --no-env-file playwright install chromium` once).

## Launch

```bash
S=.omp/skills/verify-garmin-fit-extractor/scripts
bash $S/launch.sh      # ~5 s warm, minutes on a cold cargo build
```

Creates `/tmp/gfe-verify` (private PostgreSQL on :55499, empty DB `gfe_verify_test`), builds the **debug** API (release builds compile out `test-login`), builds the web app into `apps/web/.e2e-dist-verify-3199/` (gitignored), starts the API on `http://127.0.0.1:3199` fully detached. Ready = `/healthz` ok AND SPA served AND migrations applied; the script prints `ready: ...`. Override with `VERIFY_API_PORT`, `VERIFY_PG_PORT`, `VERIFY_DIR`, `EVIDENCE_DIR`. It refuses to run if its dir or ports already exist — it never touches the shared Postgres on :55432/:5432 or an app on :3000/:8100.

Auth: Google OAuth cannot run offline. The debug API accepts `GET /api/v1/auth/test-login?user=<slug>[&status=Pending]` (set by `GARMIN_FIT_TEST_AUTH=true`, which launch.sh sets) and returns a real session cookie for an Approved test user. Admin app test creds: `e2e-admin` / `e2e-admin-password`.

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
Each run uses the cookie of user `verify`; re-running `import` with the same bytes yields `duplicate`, not `imported` (identical bytes dedupe per owner) — relaunch for a clean DB, or pass another fixture from `apps/api/tests/fixtures/runs/`. Handles used (stable): nav button `getByRole("button",{name:"เพิ่ม",exact:true})` → dialog `เพิ่ม` → button `เพิ่มไฟล์`, dialog `เพิ่มไฟล์`, label `เลือกไฟล์ FIT หรือ ZIP`, `data-testid` `add-files-submit`, `batch-result` (`data-status`), `history-table` with `a.runs-row-link`, detail region `กราฟ`, `run-distance`, `.rd-stats > .rd-stat`, button `เมนูเพิ่มเติม` → menuitem `AI-coach JSON` → dialog `AI-coach JSON` (`เตรียม Coach JSON`, `ตรวจ snapshot ก่อน Copy`, `Copy Coach JSON`). Per-feature recipes: `features/README.md`. For ad-hoc driving use the same `chromium` import as `drive.ts`; the repo's own Playwright specs live in `apps/web/e2e/` (mostly mocked API; `scripts/e2e.ts` is the full suite and needs a disposable `TEST_DATABASE_URL` + `PGDATA`).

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
- Garmin sync, Google OAuth, MCP and the admin PWA are not scripted (need external services / extra config).
