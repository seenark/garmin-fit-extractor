#!/usr/bin/env bash
# Starts a private PostgreSQL 18 + the debug API serving a fresh web build. Empty data dir each time.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"
if [ -e "$VERIFY_DIR/api.pid" ] || [ -e "$VERIFY_DIR/pgdata" ]; then
  echo "refusing: $VERIFY_DIR already exists. Run cleanup.sh first (or pick another VERIFY_DIR)." >&2; exit 1
fi
if lsof -iTCP:"$VERIFY_API_PORT" -sTCP:LISTEN >/dev/null 2>&1 || lsof -iTCP:"$VERIFY_PG_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "refusing: port $VERIFY_API_PORT or $VERIFY_PG_PORT is taken by someone else. Set VERIFY_API_PORT/VERIFY_PG_PORT." >&2; exit 1
fi
mkdir -p "$VERIFY_DIR" "$EVIDENCE_DIR"
cd "$ROOT"

initdb -D "$VERIFY_DIR/pgdata" -U verify --auth=trust >"$VERIFY_DIR/initdb.log" 2>&1
pg_ctl -D "$VERIFY_DIR/pgdata" -l "$VERIFY_DIR/pg.log" -w \
  -o "-p $VERIFY_PG_PORT -k $VERIFY_DIR -c listen_addresses=127.0.0.1" start >/dev/null
createdb -h 127.0.0.1 -p "$VERIFY_PG_PORT" -U verify "$VERIFY_DB"

# Debug build only: GARMIN_FIT_TEST_AUTH (test-login) is compiled out of release builds.
API_BIN="$(cargo build --locked -p garmin-fit-extractor-api --message-format=json-render-diagnostics \
  | jq -r 'select(.reason=="compiler-artifact" and .target.name=="garmin-fit-extractor-api" and (.target.kind|index("bin")) and .executable!=null) | .executable' | tail -1)"
test -x "$API_BIN"
(cd apps/web && bunx --no-env-file --no-install vite build --outDir "$WEB_OUT_NAME" --emptyOutDir >"$VERIFY_DIR/web-build.log" 2>&1)

# ADMIN_* are the e2e suite's test credentials (user e2e-admin / password e2e-admin-password).
/usr/bin/env -i PATH="$PATH" HOME="$HOME" \
  GARMIN_FIT_BIND="127.0.0.1:$VERIFY_API_PORT" DATABASE_URL="$VERIFY_DATABASE_URL" GARMIN_FIT_APP_ORIGIN="$VERIFY_URL" \
  GARMIN_FIT_STATIC_DIR="$WEB_OUT" GARMIN_FIT_TEST_AUTH=true RUNS_DECODER_EXECUTABLE="$API_BIN" \
  GARMIN_FIT_MAP_TILES="${GARMIN_FIT_MAP_TILES:-}" \
  ADMIN_USERNAME=e2e-admin \
  ADMIN_PASSWORD_HASH='$argon2id$v=19$m=19456,t=2,p=1$GcOFWYSWZF9hx4ydD49W4A$6caQTJoa4e71gliCEx7BstI7D3V5ZU8xlGnz9MNkn1k' \
  RUST_LOG=info /usr/bin/perl -MPOSIX -e 'exit 0 if fork; POSIX::setsid(); exit 0 if fork; open STDIN,"</dev/null"; open STDOUT,">",shift; open STDERR,">&STDOUT"; exec @ARGV' "$VERIFY_DIR/api.log" "$API_BIN"
# Double fork + setsid: the API must outlive this script (harness shells reap plain background children).
# $! can be a shell job id, not an OS pid: take the real pid from the listening socket.
echo "$API_BIN" >"$VERIFY_DIR/api.bin"

for _ in $(seq 1 100); do
  # Ready = health ok AND the SPA is served AND migrations ran (users table exists).
  page="$(curl -s -m 3 "$VERIFY_URL/" || true)"   # not piped into grep -q: SIGPIPE + pipefail
  [ -s "$VERIFY_DIR/api.pid" ] || lsof -tiTCP:"$VERIFY_API_PORT" -sTCP:LISTEN 2>/dev/null | head -1 >"$VERIFY_DIR/api.pid" || true
  if [ "$(curl -s -m 3 "$VERIFY_URL/healthz")" = '{"status":"ok"}' ] \
     && [[ "$page" == *'<div id="app"'* ]] \
     && psql -h 127.0.0.1 -p "$VERIFY_PG_PORT" -U verify -d "$VERIFY_DB" -Atc "select to_regclass('public.users') is not null" | grep -q t; then
    echo "ready: $VERIFY_URL (api pid $(cat "$VERIFY_DIR/api.pid"), pg port $VERIFY_PG_PORT)"; exit 0
  fi
  if [ ! -s "$VERIFY_DIR/api.pid" ]; then lsof -tiTCP:"$VERIFY_API_PORT" -sTCP:LISTEN 2>/dev/null | head -1 >"$VERIFY_DIR/api.pid" || true; fi
  sleep 0.3
done
echo "timed out waiting for readiness; see $VERIFY_DIR/api.log" >&2; exit 1
