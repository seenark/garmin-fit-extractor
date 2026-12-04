#!/usr/bin/env bash
# Read-only: is this instance ours, alive, the current build, and logged-in-able? Exit 0 = worth driving.
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"
fail=0; ok(){ echo "ok   $*"; }; bad(){ echo "FAIL $*"; fail=1; }
pid="$(cat "$VERIFY_DIR/api.pid" 2>/dev/null)"
[ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && ok "api pid $pid alive" || bad "api not running (run launch.sh)"
owner="$(lsof -tiTCP:"$VERIFY_API_PORT" -sTCP:LISTEN 2>/dev/null | head -1)"
[ -n "$pid" ] && [ "$owner" = "$pid" ] && ok "port $VERIFY_API_PORT owned by our api" || bad "port $VERIFY_API_PORT owner '$owner' != our pid '$pid'"
[ "$(curl -s -m 3 "$VERIFY_URL/healthz")" = '{"status":"ok"}' ] && ok "/healthz" || bad "/healthz"
bin="$(cat "$VERIFY_DIR/api.bin" 2>/dev/null)"
if [ -n "$bin" ] && [ -z "$(find "$ROOT/apps/api/src" "$ROOT/apps/api/migrations" -newer "$bin" -type f 2>/dev/null | head -1)" ]; then ok "api binary newer than source"; else bad "api source changed since build (relaunch)"; fi
[ "$(curl -s -m 3 -o /dev/null -w '%{http_code}' -c /dev/null "$VERIFY_URL/api/v1/auth/test-login?user=doctor")" = 303 ] || [ "$(curl -s -m 3 -o /dev/null -w '%{http_code}' "$VERIFY_URL/api/v1/auth/test-login?user=doctor")" = 302 ] && ok "test-login enabled (debug build)" || bad "test-login not enabled"
psql -h 127.0.0.1 -p "$VERIFY_PG_PORT" -U verify -d "$VERIFY_DB" -Atc "select count(*) from users" >/dev/null 2>&1 && ok "private postgres :$VERIFY_PG_PORT" || bad "postgres unreachable"
exit $fail
