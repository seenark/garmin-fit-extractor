#!/usr/bin/env bash
# Signed-in check of production with the Test Account (ADR 0019). Changes only that account.
# Runs from the operator's machine; scripts/deploy.sh calls it. Usage: scripts/check-production.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

# Same defaults as scripts/deploy.sh.
HOST=${DEPLOY_HOST:-local-ubuntu-server}
REPO_DIR=${DEPLOY_REPO_DIR:-/home/codesook/garmin-fit-extractor-repo}
PUBLIC_URL=${DEPLOY_PUBLIC_URL:-https://runner-garage.codesook.dev}

(cd apps/web && bunx --no-env-file --no-install playwright install chromium) </dev/null

# check-app.ts may append " --reset"; ssh joins it onto the remote command.
remote="cd '$REPO_DIR' && docker compose exec -T garmin-fit-extractor test-account"
TEST_ACCOUNT_COMMAND="ssh $(printf %q "$HOST") $(printf %q "$remote")" \
  exec bun --no-env-file scripts/check-app.ts --base-url "$PUBLIC_URL" </dev/null
