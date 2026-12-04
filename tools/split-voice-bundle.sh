#!/bin/sh
# Split voice-bundle.mp3 (clips joined with 1 s gaps, order/durations in voice-split.txt) into public/voice/.
# Usage: tools/split-voice-bundle.sh ~/Downloads/voice-bundle.mp3
set -e
here=$(cd "$(dirname "$0")" && pwd)
out="$here/../public/voice"; mkdir -p "$out"
t=0
while read f d; do
  ffmpeg -v error -y -ss "$t" -t "$d" -i "$1" -c:a libmp3lame -b:a 128k "$out/$f"
  t=$(echo "$t + $d + 1" | bc)
done < "$here/voice-split.txt"
ls "$out" | wc -l
