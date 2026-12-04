#!/usr/bin/env bash
# Stops only what launch.sh started (by recorded pid / data dir). Evidence in $EVIDENCE_DIR is kept.
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"
if [ -f "$VERIFY_DIR/api.pid" ]; then
  pid="$(cat "$VERIFY_DIR/api.pid")"
  kill "$pid" 2>/dev/null || true
  for _ in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.25; done
  kill -9 "$pid" 2>/dev/null || true
fi
[ -d "$VERIFY_DIR/pgdata" ] && pg_ctl -D "$VERIFY_DIR/pgdata" -m fast -w stop >/dev/null 2>&1 || true
rm -rf "$WEB_OUT"
case "$VERIFY_DIR" in /tmp/*|"${TMPDIR%/}"/*) rm -rf "$VERIFY_DIR" ;; *) echo "not removing unusual VERIFY_DIR=$VERIFY_DIR" >&2 ;; esac
echo "cleaned; evidence kept in $EVIDENCE_DIR"
