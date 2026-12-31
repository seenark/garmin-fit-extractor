# Runner’s Garage

Runner’s Garage is the single workspace for runners. Its one area, `Runs`, is
the Garmin FIT workflow for importing immutable activity sources, inspecting
complete normalized/raw evidence, and keeping private history.

The repository still contains `@garmin-fit-extractor/cli`, the preserved
`garmin-coach analyze` CLI. The TanStack Router React web UI and Axum +
PostgreSQL API serve Runs; Google authentication protects it.

Runs retains immutable original FIT bytes and decoded/normalized/analysis revisions in owner-scoped PostgreSQL storage. Original ZIP/FIT bytes, temporary upload files, and client paths are never copied into public/static data. Share-card photos remain local to the browser.

## Requirements

- Bun 1.3.14
- rustup; `rust-toolchain.toml` pins the Rust version. If your shell sets `RUSTUP_TOOLCHAIN` (mise does), it overrides the pin
- Docker Engine with Buildx and Compose plugin for container verification
- At least 1 GiB memory for the production container; a ten-file, 20 MiB batch is intentionally bounded but decoding and JSON serialization add overhead.

## Run locally

Run PostgreSQL in Docker and the web app and API from source, with hot reload. For the full container instead, see [Local Docker deployment](#local-docker-deployment).

1. Create `.env` and use one password in both `POSTGRES_PASSWORD` and the password inside `DATABASE_URL`. Docker Compose reads this file. `bun run dev` does not pass it to the API, so every API setting in this section goes on the command line or in your shell.

   ```bash
   cp .env.example .env
   ```

2. Start PostgreSQL from Compose. It publishes `127.0.0.1:5432`, so that port must be free.

   ```bash
   docker compose up -d postgres
   ```

   Without Docker, install PostgreSQL 18 and create the role and database named in `.env`. Use the same `DATABASE_URL` as step 4.

3. Install dependencies.

   ```bash
   bun install --frozen-lockfile
   ```

4. Start the web server and API. Give the API a `DATABASE_URL` with the host `localhost`. The one in `.env` uses the host `postgres`, which only exists inside Compose, so leave `.env` alone for Docker.

   ```bash
   GARMIN_FIT_TEST_AUTH=true \
   DATABASE_URL=postgresql://garmin_fit_extractor:<password>@localhost:5432/garmin_fit_extractor \
   bun run dev
   ```

   The first `cargo run` compiles the whole workspace and takes several minutes. The API applies database migrations at startup.

5. Check it and sign in. Vite serves the app on `http://localhost:5173` and proxies `/api`, `/healthz` and `/map` to the API on `127.0.0.1:3000`. Use `localhost`, not `127.0.0.1`: Vite can listen on IPv6 only.

   ```bash
   curl --fail http://localhost:5173/healthz
   ```

   Open `http://localhost:5173/api/v1/auth/test-login`. It signs you in as an approved user and redirects to `/`. Add `?user=alice` to sign in as a different user, for example to check that owners are isolated.

   Test sign-in exists only in debug builds and only with `GARMIN_FIT_TEST_AUTH=true`. Never enable it on a host others can reach.

If port 3000 is busy, set `GARMIN_FIT_BIND` (for example `127.0.0.1:3100`) and `GARMIN_FIT_API_PROXY` (`http://127.0.0.1:3100`) together.

### Sign in with Google (optional)

Pass all three of `GARMIN_FIT_GOOGLE_CLIENT_ID`, `GARMIN_FIT_GOOGLE_CLIENT_SECRET` and `GARMIN_FIT_GOOGLE_REDIRECT_URI` to `bun run dev` as in step 4, or none. Register `http://localhost:5173/api/v1/auth/callback` as the redirect URI. A new Google user is `Pending` and every data API returns `403 ACCOUNT_NOT_APPROVED`. Approve the user in the Compose database:

```bash
docker compose exec postgres psql -U garmin_fit_extractor -d garmin_fit_extractor \
  -c "UPDATE users SET status = 'Approved' WHERE email = 'you@example.com';"
```

Use the `POSTGRES_USER` and `POSTGRES_DB` values from `.env` if you changed them.

### Optional features

Pass these to `bun run dev` the same way as `DATABASE_URL` in step 4.

- Garmin Sync: set `GARMIN_FIT_KEY_ENCRYPTION_KEY` (`openssl rand -base64 32`). Without it the Garmin endpoints answer 503.
- Map Context tiles: point `GARMIN_FIT_MAP_TILES` at a `.pmtiles` file. Without it the map backdrop is unavailable.
- Admin app: set `ADMIN_USERNAME` and `ADMIN_PASSWORD_HASH`, and run `bun run --filter @garmin-fit-extractor/admin dev`. Without both, every `/api/admin/*` answers 503.

## Workspace commands

```bash
bun install --frozen-lockfile
bun run dev       # Vite web server and Axum API
bun --no-env-file run check
bun --no-env-file run test
bun --no-env-file run build
bun --no-env-file run test:e2e
```

Tests require an explicitly owned disposable PostgreSQL 18 `_test` or
`_rehearsal` database. The Rust consumer tests truncate authentication and
application tables; never use production, shared data, or an ordinary existing
development database. Set `TEST_DATABASE_URL` and `DATABASE_URL` to that target,
and set absolute `PGDATA` to the actual server data directory. Both test modes
verify the target identity before building or starting the API. `test:e2e`
never falls back to an ambient `DATABASE_URL`. Run from a secret-free source
archive with the outer `bun --no-env-file`; do not load private `.env` files.

To let a script own that database, use `scripts/test-postgres.sh` (needs Docker).
It starts a throwaway PostgreSQL 18 and removes it afterwards:

```bash
scripts/test-postgres.sh                 # unit and Rust tests
scripts/test-postgres.sh parallel-load   # one browser spec; any Playwright arguments work
scripts/test-postgres.sh --admin         # admin browser tests
```

The web development server proxies `/api` and `/healthz` to Axum at `127.0.0.1:3000`. Production uses same-origin Google authentication and does not configure CORS. Set the Google OAuth variables before exposing the service publicly and use TLS so the callback and session cookie remain protected.

## Preserved CLI

```bash
bun run --filter @garmin-fit-extractor/cli build
bun run --filter @garmin-fit-extractor/cli test
bun run --filter @garmin-fit-extractor/cli garmin-coach analyze activity.fit --output runs/activity.json
```

The CLI writes two-space JSON ending in a newline, preserves `schemaVersion: "1.0.0"`, and prints the absolute output path. Its JavaScript FIT SDK normalization contract remains unchanged.

## Routes and API behavior

The Axum API listens on `GARMIN_FIT_BIND` (default `0.0.0.0:3000`) and exposes:

- `GET /api/v1/auth/login` and `GET /api/v1/auth/callback` for Google OAuth.
- `GET /api/v1/auth/me` and `POST /api/v1/auth/logout` for the current session.
- `POST /api/v2/runs/imports` with repeated multipart `files` containing FIT or ZIP.
- `GET /api/v2/runs?limit=50&offset=0&sort=startTime&order=desc`.
- `GET` and `DELETE /api/v2/runs/{id}` for coherent detail and permanent erasure.
- `POST /api/v2/runs/{id}/reprocess` to queue the existing immutable source.
- `GET /api/v2/runs/{id}/evidence` for event-time historical numerical evidence.
- `GET /api/v2/runs/thresholds/latest` and `/api/v2/runs/thresholds/trend`.
- `POST /api/v2/runs/exports` with an explicit Coach/Full selection and independent privacy consents.
- `GET` and `HEAD /api/v2/runs/exports/{token}` for owner-scoped pinned transport.
- `GET /healthz` (public).

The web routes `/`, `/upload`, `/history`, and `/extractions/{id}` are the
product entry points; `/upload`, `/history`, and `/extractions/{id}` retain
their Google-session behavior.

Runs accepts direct FIT and ZIP content with bounded archive inspection and
ordered per-item outcomes. Unsupported or failed members do not erase valid
siblings. Identical bytes deduplicate within one owner; another owner remains
isolated. Source-less legacy activities retain safe summaries and explicit
`LEGACY_SOURCE_UNAVAILABLE`, without fabricated source bytes or numerical data.

Detail and exports preserve native values, full sample/RR resolution, source
references and missingness. Coach declares aggregation; Full retains permitted
native evidence. Export defaults omit location, device identity and unknown
opaque/developer data. Each consent is independent; non-null developer identity
is never promoted by consent. Copy reads exact pinned server text; Download uses
native browser transport. Snapshots expire after 15 minutes. Permanent deletion
revokes dependent snapshots and erases source and cached evidence.

The old browser `/api/v1/extractions*` upload/list/detail/export/delete routes
are retired: authenticated callers receive `410 RUNS_ENDPOINT_RETIRED`, not an
unredacted compatibility fallback. CLI schema `1.0.0` remains separate and
preserved. See the
[Runs runtime contract](docs/runs-rebuild/runtime-contract.md) for limits,
experimental LT1/LT2 methods, exercised software evidence and scientific gates.

หลักฐาน integration รับรองเฉพาะ version และ scope ที่ตรวจ ไม่ใช่ release acceptance:
unchanged check/test/build ล่าสุดผ่าน 643.58 s: Bun 109, CLI TAP 8 และ Rust 221;
unchanged e2e ผ่าน 90.36 s โดย failed tests เป็น `[]` ไม่อนุมานจำนวน tests จาก buffered report
Current protected same-PG/API restart และ R5/R9 ทั้งเจ็ด gates รวม encrypted restore/native
re-decode ผ่านแล้ว Current isolated Linux faults ผ่าน; natural/worker/decode admission proofs
คง identity ก่อน builder-cancel fix ไม่ย้ายผลไปรับรอง ELF ใหม่ Browser 51 cases/privacy/selection
และ native Full 809,192,701 bytes/100k independent proof เป็น accepted pre-cancel evidence;
Current-source Full API runtime ผ่าน 141.81 s พร้อม frozen native100k oracle และ parent-memory
observations; fresh pin 809,192,713 bytes เป็นคนละ artifact กับ accepted browser pin เดิม
AT-34 exact-owned clone ผ่าน 27 cases/1235.26 s พร้อม independent review correct0.97/findings[]
Independent current-Full review correct0.96/findings[] ยืนยัน actual proof ตาม scope
สถานะและ final Git/workspace integration receipts ติดตามใน external evidence index;
selected-file receipts ไม่ใช่ whole-tree หรือ Docker-context identity

The grouping fix excludes only summary provenance source references from
observation identity: identical native streams with different FIT headers group
without changing preserved native references. The implemented `exact-stream-v2`
to `exact-stream-v3` observation-rule bump invalidates already stored caches
even though this integration is unreleased. Actual native reprocessing preserves
old revisions, source bytes, native references, sessions and pinned exports.
It does not change the scientific method, profile, schema or projection.

Final reviews found expired capacity leases could admit replacement while
physical CPU/decoder work remained alive. The implemented kernel-backed
physical-ownership fix and new-export/list/detail rule gates now have passing
scoped regressions; independent source reviews report no findings, not runtime
acceptance. The migration-directory tracking fix now passes scoped native
legacy verification and the unchanged full normal commands. The earlier
formatting/migration failures remain recorded, not hidden. หลักฐาน browser ก่อน builder-cancel
เก็บ debug timeout/stale state และ native reprocess ที่สำเร็จไว้โดยไม่เปลี่ยน caps/source bytes
Combined current-source review ไม่พบ findings แต่ไม่แทน AT-34 หรือ current Full runtime
ดู runtime contract สำหรับ exact identities/scopes และ scientific reference gates ที่ยังแยกอยู่


## Configuration

Copy `.env.example` to `.env` and replace placeholders with deployment values. Never commit `.env` or real credentials.

| Variable | Default | Purpose |
| `POSTGRES_DB` | required | PostgreSQL database name |
| `POSTGRES_USER` | required | PostgreSQL role |
| `POSTGRES_PASSWORD` | required | PostgreSQL password |
| `DATABASE_URL` | required | PostgreSQL URL used by Axum |
| `GARMIN_FIT_APP_ORIGIN` | unset | Public HTTP(S) origin of the app (no path/query/fragment). Required for the MCP server: it is the OAuth issuer and the base of the `/mcp` resource URL |
| `GARMIN_FIT_IMAGE` | `hadesgod/garmin-fit-extractor` | Docker image repository used by Compose |
| `GARMIN_FIT_TAG` | `latest` | Docker image tag used by Compose |
| `GARMIN_FIT_PORT` | `8100` | Host port published by Compose |
| `GARMIN_FIT_BIND` | `0.0.0.0:3000` | Axum bind address |
| `GARMIN_FIT_STATIC_DIR` | `/app/public` | Built SPA directory |
| `GARMIN_FIT_GOOGLE_CLIENT_ID` | unset | Google OAuth client ID |
| `GARMIN_FIT_GOOGLE_CLIENT_SECRET` | unset | Google OAuth client secret |
| `GARMIN_FIT_GOOGLE_REDIRECT_URI` | unset | Exact browser-visible OAuth callback URL |
| `ADMIN_USERNAME` | unset | Admin PWA username. With `ADMIN_PASSWORD_HASH`; if either is unset every `/api/admin/*` returns `503 ADMIN_NOT_CONFIGURED` |
| `ADMIN_PASSWORD_HASH` | unset | argon2id PHC hash from the `admin-hash` binary (password read from stdin, no echo). Escape `$` as `$$` in `.env` for Compose |
| `GARMIN_FIT_TEST_AUTH` | unset | Debug-only test login switch; ignored by release builds |
| `RUST_LOG` | `info` | tracing filter |

The admin app is served at `/admin/` from `<GARMIN_FIT_STATIC_DIR>/admin`. Make the hash with `docker compose run --rm -it --entrypoint admin-hash garmin-fit-extractor`. See `docs/adr/0007-admin-identity-and-pwa.md`.

The three Google variables are all-or-none. If none are set, the service starts but Google login returns `AUTH_NOT_CONFIGURED`; a partial group is a configuration error. Sessions use a fixed 30-day lifetime. New Google users start `Pending` and every data API (and OAuth authorize/token) returns `403 ACCOUNT_NOT_APPROVED` until their `users.status` is `Approved`; `/api/v1/auth/me` reports `status` for any user. The development callback is `http://127.0.0.1:5173/api/v1/auth/callback` through the Vite proxy.

## Local Docker deployment

Build the single production image (the runtime does not contain Bun, Cargo, source, fixtures, the TypeScript CLI, or SQLite):

The image also contains the standalone operator-only `runs-reset`. It plans
read-only by default and requires explicit target/scope fingerprints, verified
backup and apply confirmations. Startup, migrations and deployment never run a
Runs reset. Use only the documented disposable-clone acceptance procedure.

```bash
docker buildx build --load -t hadesgod/garmin-fit-extractor:local .
cp .env.example .env
# Edit .env with generated PostgreSQL credentials and OAuth values.
GARMIN_FIT_TAG=local docker compose up -d
curl --fail http://localhost:8100/healthz
```

`compose.yaml` runs PostgreSQL 18 as `postgres` and the unified Axum/web service as `garmin-fit-extractor`. PostgreSQL uses the required `./db-data:/var/lib/postgresql` bind mount, publishes `5432`, and is joined to the `intranet` network. The app waits for the `pg_isready` healthcheck and publishes `${GARMIN_FIT_PORT:-8100}` to container port `3000`. Do not expose `5432` beyond the intended intranet; host firewall policy is a deployment gate.

Recreate both services without deleting `db-data` to verify persistence:

```bash
docker compose down
GARMIN_FIT_TAG=local docker compose up -d
```

Build and publish both supported architectures after authenticating to Docker Hub:

```bash
docker login
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  -t hadesgod/garmin-fit-extractor:0.1.0 \
  -t hadesgod/garmin-fit-extractor:latest \
  --push .
```

On Ubuntu, install Docker Engine and the Compose plugin, keep `.env` private, run `docker compose pull && docker compose up -d`, and set `GARMIN_FIT_GOOGLE_REDIRECT_URI` to the public API callback URL with TLS enabled.


## Connect Claude

Runner's Garage is a remote MCP server (Streamable HTTP, `POST /mcp`) on the same origin as the web app, protocol `2026-07-28` only: there is no `initialize` handshake and no session, and older protocol versions are refused with `-32022`. `GARMIN_FIT_APP_ORIGIN` must be the public HTTPS origin (for example `https://runner-garage.codesook.dev`); it is the OAuth issuer and the MCP resource, and `/mcp` and the discovery documents answer 503 without it. The server URL is `<origin>/mcp`.

**claude.ai, Desktop or mobile:** Settings → Connectors → Add custom connector, paste `https://runner-garage.codesook.dev/mcp`, leave the OAuth client fields empty, then sign in with Google. Only an Approved user can authorize. The 401 challenge advertises all four scopes. The consent page shows one checkbox per requested scope in Thai: `activities:read` is required, the others are optional, and the token gets only the ones you leave ticked.

**Claude Code:** `claude mcp add --transport http runners-garage https://runner-garage.codesook.dev/mcp`, then run `/mcp` inside Claude Code and choose Authenticate. It opens the browser for the same Google sign-in and consent and receives the code on a loopback `http://localhost` URL.

**Other agents on your computer (omp, for example):** an agent that opens the sign-in without a `client_id` gets `invalid_request`. Set its OAuth client ID to the document this server publishes for that case, `https://runner-garage.codesook.dev/oauth/agent-client.json`. The agent must receive the code at `http://localhost:<any port>/callback` or `http://127.0.0.1:<any port>/callback`. For omp, add this under `mcpServers` in `~/.omp/agent/mcp.json`, then run `/mcp reload` and `/mcp reauth runners-garage`:

```json
"runners-garage": {
  "type": "http",
  "url": "https://runner-garage.codesook.dev/mcp",
  "oauth": { "clientId": "https://runner-garage.codesook.dev/oauth/agent-client.json" }
}
```

**Connected before CIMD?** Dynamic Client Registration is removed, so connectors made earlier stop working (the old client id is unknown). Remove the connector in Claude and add it again once; no data changes (see [ADR 0014](docs/adr/0014-mcp-modern-only-cimd.md)).

| Scope | Grants |
| `activities:read` | Read tools: `read_skill` (AI Skills: step-by-step guides for the AI; it lists only the skills your scopes allow), `list_activities`, `get_activity`, `get_activity_samples`, `get_thresholds`, `get_plan`, `list_shoes`, `find_races` (Race Events, your entry and a run's event), `get_race_cabinet` (your races, and other runners' Medal Cabinets exactly as the app shows them), and `get_sync_status` |
| `plan:write` | `apply_plan_changes` (Planned Workouts, Training Phases and Run Types, up to 100 operations in one all-or-nothing call), `apply_shoe_changes` (shoes, which shoes an activity used, Default Shoes; no delete), `set_run_types` (Run Type of past runs, labelled AI; your own choice is refused unless you told Claude to replace it), `set_lt_test_run` and `set_lt_threshold`. Everything Claude creates is labelled AI in the calendar. Claude may edit its own items freely, edits an item you wrote only when it passes `userConfirmed=true` after you asked in chat, and can delete only items it created |
| `garmin:sync` | `sync_garmin` (incremental pull, no date range, at most once per 5 minutes per account, waits up to 30 s then returns a job id) and `get_sync_status` |
| `races:write` | `apply_race_changes` (Race Events, Race Entries, run links, files, Medal Cabinet and, for a Race Editor, moderation, up to 100 operations in one all-or-nothing call; deleting, making something public, moderating and replacing your own choice need `confirm=true` after you asked in chat) and `create_race_upload_link` (a single-use, 10-minute link that adds one file). Connections made before this scope existed must be added again to get it |

`get_activity_samples` returns at most 600 rows per call at 1 s and 200 rows at 5, 10 or 30 s (a window of 600 s at 1 s, 1,000 s at 5 s, 2,000 s at 10 s, 6,000 s at 30 s; the window is half-open, `[fromElapsed, toElapsed)`) and refuses wider windows instead of truncating. Any tool result over 40,000 characters is returned as an error asking to narrow the request. `sync_garmin` needs a Garmin API key set in Settings and one finished import from the web button first. If the server's key-encryption secret changes, a stored key cannot be read: Settings shows "ต้องใส่ key ใหม่" (`needs_reentry`, `GARMIN_KEY_UNREADABLE`) and the owner enters the key again. The full tool list, limits and token report are in [docs/mcp/tool-table.md](docs/mcp/tool-table.md).

Claude identifies itself with a Client ID Metadata Document (the `client_id` is an https URL the server fetches at authorize time; public client, PKCE S256 required, redirect URIs must be in the document and limited to `https://claude.ai/api/mcp/auth_callback` and loopback `http://localhost`/`http://127.0.0.1` URLs). Access tokens last one hour and are bound to the `/mcp` resource; refresh tokens rotate. Suspending a user deletes their tokens. See [ADR 0008](docs/adr/0008-mcp-on-the-oauth-server.md). The former ChatGPT Actions API is removed.

**Inspect with MCP Inspector** (modern protocol era; needs an access token from a connected client, with the `Authorization` header sent as shown):

```bash
npx @modelcontextprotocol/inspector --cli https://runner-garage.codesook.dev/mcp \
  --transport http --protocol-era modern --method tools/list \
  --header "Authorization: Bearer $TOKEN"
```

Use `--method tools/call --tool-name list_activities --tool-arg limit=3` to call a tool.

คู่มือภาษาไทย:

- [Deploy เว็บแบบ production-like](docs/deploy-manual-th.md)

## Backups and rollback

Keep source volume archives and standalone SQLite snapshots private and immutable until cutover acceptance. The unified service must not mount the old SQLite volume. PostgreSQL backups must include original FIT `BYTEA`, immutable revisions/chunks, coherent manifests, durable jobs and protected auth/admin data. Before traffic cutover, retain restricted source archives, dumps and count/hash receipts. Authenticate encrypted backups before decrypting, restore only to a verified fresh disposable target, and prove exact original bytes, revision integrity, protected records and real native re-decoding. A preserved volume or CLI-only reset test does not establish backup/restore/reset acceptance.

Once PostgreSQL accepts new application writes, do not roll back to the old SQLite services: this project has no reverse synchronizer. Remove unified traffic, preserve `db-data` and the PostgreSQL dump, and use a validated roll-forward repair or a separately validated reverse migration.

## FIT fixture attribution

`apps/api/tests/fixtures/activity.fit` and its ZIP archive are copied from fitparser's MIT-licensed `tests/fixtures/Activity.fit` fixture and are used only for decoder, API, E2E, and container tests.
