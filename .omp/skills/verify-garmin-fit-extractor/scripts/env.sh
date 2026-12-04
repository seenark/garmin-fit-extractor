# Sourced by the other scripts. Override any value from the caller's env.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
export VERIFY_DIR="${VERIFY_DIR:-/tmp/gfe-verify}"      # scratch: pgdata, web build, logs, pids (deleted by cleanup)
export EVIDENCE_DIR="${EVIDENCE_DIR:-$ROOT/test-results/verify}" # proof; cleanup never touches it
export VERIFY_PG_PORT="${VERIFY_PG_PORT:-55499}"
export VERIFY_API_PORT="${VERIFY_API_PORT:-3199}"
export VERIFY_URL="http://127.0.0.1:$VERIFY_API_PORT"
# Relative to apps/web (a build plugin breaks on absolute outDirs); name matches the .gitignore e2e pattern.
export WEB_OUT_NAME=".e2e-dist-verify-$VERIFY_API_PORT"
export WEB_OUT="$ROOT/apps/web/$WEB_OUT_NAME"
export VERIFY_DB="gfe_verify_test"
export VERIFY_DATABASE_URL="postgresql://verify@127.0.0.1:$VERIFY_PG_PORT/$VERIFY_DB"
