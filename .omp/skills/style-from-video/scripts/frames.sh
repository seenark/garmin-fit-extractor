#!/usr/bin/env bash
# Contact sheet of a video, frames in reading order.
# Usage: frames.sh VIDEO OUT.png [FPS=1] [START=0] [SECONDS=to the end]
set -euo pipefail

video=$1 out=$2 fps=${3:-1} start=${4:-0}
columns=7
duration=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$video")
seconds=${5:-$(awk "BEGIN { print $duration - $start }")}
rows=$(awk "BEGIN { n = $seconds * $fps / $columns; r = int(n); print (r < n || r == 0) ? r + 1 : r }")
ffmpeg -v error -y -ss "$start" -t "$seconds" -i "$video" -vf "fps=$fps,scale=300:-2,tile=${columns}x${rows}" -frames:v 1 "$out"
echo "$out: $columns x $rows frames, $fps per second from ${start}s"
