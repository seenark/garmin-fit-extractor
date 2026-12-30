#!/usr/bin/env bash
# One year of the owner's real runs, read-only, as the JSON GET /api/v2/runs/summary returns.
# Usage: real-runs.sh <year> [<user-id>]   prints the path of the JSON file; delete its folder when done
#        real-runs.sh --prove-read-only    exits 0 only when PostgreSQL refuses a write in the same session
# The SQL mirrors apps/api/src/routes/runs_summary.rs; change them together.
set -euo pipefail
umask 077

die() { echo "real-runs: $*" >&2; exit 1; }
usage="usage: real-runs.sh <year> [<user-id>] | --prove-read-only"

prove= year= user=
if [ "${1-}" = --prove-read-only ] && [ $# -eq 1 ]; then
  prove=1
else
  [ $# -ge 1 ] && [ $# -le 2 ] || die "$usage"
  [[ $1 =~ ^[0-9]{4}$ ]] || die "year must be four digits"
  year=$1 user=${2-}
  [[ -z $user || $user =~ ^[0-9a-fA-F-]{36}$ ]] || die "user id must be a UUID"
fi

# ssh.md is local only, so a linked git worktree has to borrow the main one's.
here=$(cd "$(dirname "$0")" && pwd)
notes=$(git -C "$here" rev-parse --show-toplevel)/ssh.md
[ -f "$notes" ] || notes=$(dirname "$(git -C "$here" rev-parse --path-format=absolute --git-common-dir)")/ssh.md
[ -f "$notes" ] || die "ssh.md not found in this worktree or the main one"

# First `code` value of the table row labelled $1; checked because it goes into a remote shell command.
note() {
  local value
  value=$(sed -n "s/^| *$1 *|[^\`]*\`\([^\`]*\)\`.*/\1/p" "$notes")
  [[ $value =~ ^[A-Za-z0-9_][A-Za-z0-9_.@-]*$ ]] || die "ssh.md needs one table row '$1' with a \`value\`"
  printf %s "$value"
}
host=$(note 'SSH host alias')
container=$(note 'DB container')

query() {
  ssh "$host" "docker exec -i $container sh -c 'psql -X -q -At -v ON_ERROR_STOP=1 -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\"'"
}
session='SET default_transaction_read_only = on;
BEGIN TRANSACTION READ ONLY;'

if [ -n "$prove" ]; then
  if reply=$(query 2>&1 <<SQL
$session
UPDATE users SET updated_at=updated_at WHERE false;
SQL
  ); then
    die "PostgreSQL accepted a write"
  fi
  [[ $reply == *"in a read-only transaction"* ]] || die "the check did not reach the write: $reply"
  echo "write refused: $reply"
  exit 0
fi

dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
out=$dir/runs-$year.json

query >"$out" <<SQL
$session
\set year '$year'
\set user '$user'
-- The Test Account holds synthetic runs, so it is never picked by itself.
SELECT COALESCE(NULLIF(:'user',''), (
  SELECT a.owner_id FROM runs_activities a JOIN users u ON u.id=a.owner_id
  WHERE a.processing_status='ready' AND u.google_subject<>'test-account'
    AND a.local_date BETWEEN make_date(:'year'::int,1,1) AND make_date(:'year'::int,12,31)
  GROUP BY a.owner_id ORDER BY count(*) DESC, a.owner_id LIMIT 1), '') AS owner
\gset
\warn real-runs: runs of account :owner
WITH runs AS (
  SELECT a.owner_id, a.id, a.local_date AS day, a.start_order, false AS legacy, a.summary, a.summary_projection AS projection, a.race_name
  FROM runs_activities a
  WHERE a.processing_status='ready' AND a.current_manifest_id IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM runs_tombstones t WHERE t.activity_id=a.id)
  UNION ALL
  SELECT l.owner_id, l.id, (l.start_order AT TIME ZONE 'UTC')::date, l.start_order, true, l.summary, NULL::jsonb, NULL::text
  FROM runs_legacy_summaries l
  WHERE l.processing_status='ready'
), in_year AS (
  SELECT * FROM runs WHERE day BETWEEN make_date(:'year'::int,1,1) AND make_date(:'year'::int,12,31)
)
SELECT json_build_object(
  'from', :'year' || '-01-01',
  'to', :'year' || '-12-31',
  'items', COALESCE(json_agg(json_build_object(
    'id', r.id,
    'localDate', r.day::text,
    'legacy', r.legacy,
    'distanceMeters', r.summary->'distanceMeters',
    'timerTimeSeconds', r.summary->'timerTimeSeconds',
    'elevationGainMeters', r.projection->'elevationGainMeters',
    'runType', kind.type,
    -- Own names only: the API also fills a shared one from other accounts, and this script reads one account's data.
    'raceName', CASE WHEN r.race_name IS NOT NULL AND lower(kind.type->>'name') ~ 'race|แข่ง'
      THEN json_build_object('name', r.race_name, 'source', 'own') END,
    'shoes', (
      SELECT COALESCE(json_agg(json_build_object('id', s.id,
        'distanceMeters', COALESCE(to_jsonb(u.distance_meters), r.summary->'distanceMeters'))
        ORDER BY u.created_at, s.id), '[]'::json)
      FROM shoe_usages u JOIN shoes s ON s.id=u.shoe_id
      WHERE u.owner_id=r.owner_id AND u.activity_id=r.id
    ),
    'routeShape', r.projection->'routeShape',
    -- Production serves the map tiles, so 'tiles_unavailable' is never reported here.
    'mapFrame', CASE
      WHEN COALESCE(jsonb_typeof(r.projection->'frame'),'null')='null'
        THEN json_build_object('status','unavailable','reason','no_gps')
      WHEN r.projection->'covered' IS DISTINCT FROM 'true'::jsonb
        THEN json_build_object('status','unavailable','reason','outside_coverage')
      ELSE json_build_object('status','available','frame',r.projection->'frame','tilesUrl','/map/tiles.pmtiles')
    END
  ) ORDER BY r.day, r.start_order, r.id), '[]'::json)
)
FROM in_year r
LEFT JOIN LATERAL (
  SELECT json_build_object('id', COALESCE(own.id,pt.id), 'name', COALESCE(own.name,pt.name),
    'color', COALESCE(own.color,pt.color), 'pattern', COALESCE(own.pattern,pt.pattern)) AS type
  FROM runs_activities a
  LEFT JOIN run_types own ON own.id=a.run_type_id AND own.owner_id=a.owner_id
  LEFT JOIN LATERAL (
    SELECT rt.id, rt.name, rt.pattern, rt.color FROM planned_workouts p
    JOIN run_types rt ON rt.id=p.run_type_id AND rt.owner_id=p.owner_id
    WHERE p.owner_id=a.owner_id AND p.matched_run_activity_id=a.id LIMIT 1
  ) pt ON true
  WHERE a.id=r.id AND a.owner_id=r.owner_id AND COALESCE(own.id,pt.id) IS NOT NULL
) kind ON true
WHERE r.owner_id=:'owner';
COMMIT;
SQL

trap - EXIT
echo "$out"
