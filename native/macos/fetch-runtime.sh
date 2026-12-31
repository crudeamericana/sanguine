#!/usr/bin/env bash
# Build operator only. Never invoked by installed Paradise.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd -P)"
test "$#" = 2
case "$1" in blood|freenet|node|python) ;; *) exit 2;; esac
test ! -e "$2" && test ! -L "$2"
URL="$(node -e 'const r=require(process.argv[1])[process.argv[2]];if(!r.url.startsWith("https://"))process.exit(1);console.log(r.url)' "$ROOT/runtime-lock.json" "$1")"
SHA="$(node -e 'const r=require(process.argv[1])[process.argv[2]];if(!/^[a-f0-9]{64}$/.test(r.sha256))process.exit(1);console.log(r.sha256)' "$ROOT/runtime-lock.json" "$1")"
curl -fLsS --proto '=https' --proto-redir '=https' --max-time 240 "$URL" -o "$2"
printf '%s  %s\n' "$SHA" "$2" | shasum -a 256 -c -
