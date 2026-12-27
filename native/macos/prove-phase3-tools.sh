#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
: "${PARADISE_RESOURCES:?absolute installed candidate Resources path}"
: "${PHASE3_FFMPEG:?reviewed runner ffmpeg executable}"
TMP="$(mktemp -d)";trap 'rm -rf -- "$TMP"' EXIT
TMP="$(cd "$TMP" && pwd -P)"
mkdir -m 700 "$TMP/state" "$TMP/assets" "$TMP/workspace"
"$PARADISE_RESOURCES/bin/node" "$ROOT/native/macos/phase3-fixture.mjs" "$TMP/assets"
"$PHASE3_FFMPEG" -v error -f lavfi -i 'testsrc2=size=160x90:rate=10:duration=1' -an -c:v libx264 -pix_fmt yuv420p "$TMP/assets/original.mp4"
# Exact packaged bridge preflight in the same network-denied sandbox, separate synthetic state.
mkdir -m 700 "$TMP/preflight"
"$PARADISE_RESOURCES/bin/node" -e 'console.log(JSON.stringify({kind:"catalog-import",path:process.argv[1],approved:true}))' "$TMP/assets/catalog.json" |
  sandbox-exec -p '(version 1) (allow default) (deny network*)' "$PARADISE_RESOURCES/bin/node" "$PARADISE_RESOURCES/packages/phase3-host/native-bridge.mjs" "$TMP/preflight" "$TMP/preflight-store" "$TMP/workspace" |
  "$PARADISE_RESOURCES/bin/node" -e 'let s="";process.stdin.on("data",x=>s+=x);process.stdin.on("end",()=>{const r=JSON.parse(s);if(!r.ok)throw Error("synthetic packaged bridge: "+r.text);console.log("PASS: exact installed bridge preflight")})'
sandbox-exec -p '(version 1) (allow default) (deny network*)' "$PARADISE_RESOURCES/bin/phase3-tools" --smoke "$PARADISE_RESOURCES/bin/node" "$PARADISE_RESOURCES/packages/phase3-host/native-bridge.mjs" "$TMP/state" "$TMP/store" "$TMP/workspace" "$TMP/assets/catalog.json" "$TMP/assets/publication.json" "$TMP/assets/original.mp4"
test -s "$TMP/assets/original.mp4"
