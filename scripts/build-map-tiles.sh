#!/usr/bin/env bash
# Build Thailand basemap tiles (Protomaps, OSM data) for Map Context.
# Usage: scripts/build-map-tiles.sh [output-dir]   (default: map-data)
set -euo pipefail

# Keep in sync with the coverage bbox constant in the API (west,south,east,north).
BBOX="97.3,5.6,105.7,20.5"
MAXZOOM=15
OUT_DIR="${1:-map-data}"
OUT="$OUT_DIR/thailand.pmtiles"

if ! command -v pmtiles >/dev/null; then
  command -v go >/dev/null || { echo "need go or pmtiles on PATH" >&2; exit 1; }
  go install github.com/protomaps/go-pmtiles@latest
  export PATH="$(go env GOPATH)/bin:$PATH"
  # the go binary is named after the module
  command -v pmtiles >/dev/null || pmtiles() { go-pmtiles "$@"; }
fi

# Latest daily build: walk back from today (UTC) until a HEAD succeeds.
build=""
for i in $(seq 0 14); do
  d=$(date -u -v-"${i}"d +%Y%m%d 2>/dev/null || date -u -d "-$i day" +%Y%m%d)
  if curl -fsSI "https://build.protomaps.com/$d.pmtiles" >/dev/null; then build=$d; break; fi
done
[ -n "$build" ] || { echo "no Protomaps build found in the last 15 days" >&2; exit 1; }
url="https://build.protomaps.com/$build.pmtiles"

mkdir -p "$OUT_DIR"
tmp=$(mktemp "$OUT_DIR/.thailand.XXXXXX")
trap 'rm -f "$tmp"' EXIT
rm -f "$tmp" # pmtiles extract refuses to overwrite an existing file
pmtiles extract "$url" "$tmp" --bbox="$BBOX" --maxzoom="$MAXZOOM"
mv "$tmp" "$OUT"

echo "source build: $build"
echo "output: $OUT ($(du -h "$OUT" | cut -f1))"
