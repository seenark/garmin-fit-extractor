#!/usr/bin/env bash
# Deploy a CI-built image to the home server. Runs from the operator's machine
# (GitHub cannot reach the server). Usage: scripts/deploy.sh [<sha>]
set -euo pipefail

HOST=${DEPLOY_HOST:-local-ubuntu-server}
REPO_DIR=${DEPLOY_REPO_DIR:-/home/codesook/garmin-fit-extractor-repo}
PUBLIC_URL=${DEPLOY_PUBLIC_URL:-https://runner-garage.codesook.dev}
IMAGE_REPO=hadesgod/garmin-fit-extractor
SVC=garmin-fit-extractor

die() { echo "deploy: $*" >&2; exit 1; }
remote() { ssh "$HOST" "cd '$REPO_DIR' && $1"; }

# 1. resolve sha, wait for CI, verify image
git fetch origin main --quiet
sha=$(git rev-parse "${1:-origin/main}^{commit}")
short=${sha:0:7}
tag=main-$sha
echo "deploy: sha=$sha"

run_id=$(gh run list --workflow main.yml --commit "$sha" --json databaseId,status --jq '.[0].databaseId // empty')
[ -n "$run_id" ] || die "no Main workflow run for $sha (was it pushed to main?)"
gh run watch "$run_id" --exit-status >/dev/null || die "CI run $run_id not successful"
gh run view "$run_id" --json jobs --jq '.jobs[] | select(.name=="image" or (.name|test("image";"i"))) | .conclusion' \
  | grep -qx success || die "CI image job missing or not successful"
docker buildx imagetools inspect "$IMAGE_REPO:$tag" >/dev/null 2>&1 || die "image $IMAGE_REPO:$tag not found"

# 2-5. server side: checkout, record rollback image, backup, deploy
out=$(ssh "$HOST" bash -s -- "$REPO_DIR" "$sha" "$short" "$tag" "$IMAGE_REPO" "$SVC" <<'REMOTE'
set -euo pipefail
cd "$1"; sha=$2; short=$3; tag=$4; repo=$5; svc=$6
[ -z "$(git status --porcelain)" ] || { echo "deploy: server repo has uncommitted changes" >&2; exit 1; }
echo "PREV_SHA=$(git rev-parse HEAD)"
git fetch origin --quiet
git checkout --detach --quiet "$sha"

cid=$(docker compose ps -q "$svc" || true)
prev=
[ -z "$cid" ] || prev=$(docker inspect --format '{{.Config.Image}}' "$cid")
echo "PREV_IMAGE=$prev"

mkdir -p backups; chmod 700 backups

# race files: one copy that follows the store. It runs on both sides of the dump, so every object the
# dump refers to is in it: deletions only before, additions again after. Nothing to copy when the store
# is not configured, or on the first deploy that brings it
store=
if [ -n "$(docker compose ps -q --status running rustfs 2>/dev/null)" ] \
  && docker compose exec -T rustfs sh -c '[ -n "$RUSTFS_ACCESS_KEY" ]' < /dev/null; then
  store=1
  mkdir -p backups/race-files
fi
mirror_race_files() {
  [ -n "$store" ] || return 0
  docker compose run --rm -T --no-deps --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD/backups/race-files:/backup" \
    --entrypoint sh rustfs -c 'rc alias set app http://rustfs:9000 "$RUSTFS_ACCESS_KEY" "$RUSTFS_SECRET_KEY" >/dev/null \
      && rc mirror "$@" --overwrite "app/$RACE_FILES_BUCKET/" /backup/' sh "$@" < /dev/null >&2
}
mirror_race_files --remove

dump=backups/pg-$(date -u +%Y%m%dT%H%M%SZ)-$short.dump
trap 'rm -f "$dump"' ERR
# stdin from /dev/null: otherwise `exec` swallows the rest of this heredoc script
( umask 077; docker compose exec -T postgres sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' < /dev/null > "$dump" )
[ -s "$dump" ] || { echo "deploy: pg_dump produced an empty file" >&2; exit 1; }
chmod 600 "$dump"
trap - ERR
# secrets travel with the dump: a restored DB is useless without the key that decrypts its Garmin keys
( umask 077; cp .env "${dump%.dump}.env" )
echo "DUMP=$PWD/$dump"
mirror_race_files

export GARMIN_FIT_IMAGE=$repo GARMIN_FIT_TAG=$tag
docker compose pull "$svc" < /dev/null >&2
docker compose up -d < /dev/null >&2
running=$(docker inspect --format '{{.Config.Image}}' "$(docker compose ps -q "$svc")")
[ "$running" = "$repo:$tag" ] || { echo "deploy: $svc runs $running, expected $repo:$tag" >&2; exit 1; }
echo "DEPLOYED=$running"
REMOTE
) || die "server step failed"
echo "$out"
prev=$(sed -n 's/^PREV_IMAGE=//p' <<<"$out")
prev_sha=$(sed -n 's/^PREV_SHA=//p' <<<"$out")
dump=$(sed -n 's/^DUMP=//p' <<<"$out")
[ -n "$dump" ] && grep -qx "DEPLOYED=$IMAGE_REPO:$tag" <<<"$out" || die "server step did not complete (no dump or image mismatch)"

# 6. health
healthy() {
  local i
  for i in $(seq 1 30); do
    if curl -fsS -m 5 "$PUBLIC_URL/healthz" >/dev/null 2>&1 \
      && remote 'curl -fsS -m 5 http://localhost:8100/healthz' >/dev/null 2>&1; then
      curl -fsS -m 10 -o /dev/null -w '%{http_code} %{content_type}\n' "$PUBLIC_URL/" | grep -Eq '^200 text/html' && return 0
    fi
    sleep 3
  done
  return 1
}

if ! healthy; then
  echo "deploy: health check failed for $tag" >&2
  if [ -n "$prev" ]; then
    echo "deploy: rolling back to $prev" >&2
    remote "git checkout --detach --quiet '$prev_sha' && export GARMIN_FIT_IMAGE='${prev%:*}' GARMIN_FIT_TAG='${prev##*:}' && docker compose up -d $SVC < /dev/null" >&2 || true
  fi
  echo "deploy: DB dump at $HOST:$dump" >&2
  echo "deploy: schema migrations from $short may have run; if the old image fails on the new schema, restore with pg_restore --clean --if-exists from that dump" >&2
  exit 1
fi

# 7. pin the deployed image in .env so a manual `docker compose up` converges to it
remote "sed -i -e 's|^GARMIN_FIT_IMAGE=.*|GARMIN_FIT_IMAGE=$IMAGE_REPO|' -e 's|^GARMIN_FIT_TAG=.*|GARMIN_FIT_TAG=$tag|' .env"

# 8. signed-in check with the Test Account, then summary. No rollback here: migrations may already
# have run, and the health check above passed.
summary="sha=$sha image=$IMAGE_REPO:$tag dump=$HOST:$dump"
if ! "$(dirname "${BASH_SOURCE[0]}")/check-production.sh" </dev/null; then
  echo "deploy: post-deploy check failed. The new version IS live and was not rolled back." >&2
  echo "deploy: repeat the check with scripts/check-production.sh" >&2
  echo "deploy: $summary" >&2
  exit 1
fi

# 9. keep the three newest deploy dumps, each with its .env. Only names this script writes are deleted, so
# dumps made by hand stay. The new version is already live, so a failure here only warns.
ssh "$HOST" bash -s -- "$REPO_DIR" <<'PRUNE' || echo "deploy: warning: could not delete old dumps in $HOST:$REPO_DIR/backups" >&2
set -euo pipefail
cd "$1/backups"
ls -1 | { grep -E '^pg-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{7}\.dump$' || true; } | sort -r | tail -n +4 \
  | while IFS= read -r old; do
    rm -f -- "$old" "${old%.dump}.env"
    echo "deploy: deleted old dump $old"
  done
PRUNE
echo "deploy: OK $summary"
