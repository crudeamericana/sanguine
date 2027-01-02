#!/usr/bin/env bash
# Exact existing signed image; isolated network-denied operator diagnostic.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
test "$#" = 4
IMAGE="$1"; SHA="$2"; SOURCE="$3"; EVIDENCE="$4"
test "$(uname -s)" = Darwin && test "$(uname -m)" = arm64
test "$(node --version)" = v24.24.0
test "$(git -C "$ROOT" rev-parse HEAD)" = "$SOURCE"
test -z "$(git -C "$ROOT" status --porcelain --untracked-files=all)"
IMAGE_JSON="$(node "$ROOT/native/macos/acceptance-evidence.mjs" preflight "$IMAGE" "$SHA" "$SOURCE" "$EVIDENCE")"
umask 077
TMP="$(mktemp -d)";TMP="$(cd "$TMP" && pwd -P)"
MOUNT="$TMP/mount";mkdir "$MOUNT"
trap 'hdiutil detach "$MOUNT" -quiet 2>/dev/null || true; rm -rf -- "$TMP"' EXIT
LOCAL_IMAGE="$TMP/Paradise.dmg";cp -p "$IMAGE" "$LOCAL_IMAGE";chmod 600 "$LOCAL_IMAGE"
test "$(node "$ROOT/native/macos/acceptance-evidence.mjs" digest "$LOCAL_IMAGE" "$SHA")" = "$IMAGE_JSON"
hdiutil attach "$LOCAL_IMAGE" -readonly -nobrowse -owners on -mountpoint "$MOUNT" -quiet
node "$ROOT/native/macos/bundle-inventory.mjs" layout "$MOUNT"
APP="$MOUNT/Paradise.app";codesign --verify --deep --strict "$APP"
node "$ROOT/native/macos/acceptance-evidence.mjs" provenance "$APP/Contents/Resources/BUILD-PROVENANCE.json" "$SOURCE"
INVENTORY="$TMP/inventory.json";node "$ROOT/native/macos/bundle-inventory.mjs" capture "$APP" "$INVENTORY"
mkdir "$TMP/relocated" "$TMP/states" "$TMP/report";INST="$TMP/relocated/Paradise.app";ditto "$APP" "$INST"
hdiutil detach "$MOUNT" -quiet
codesign --verify --deep --strict "$INST"
node "$ROOT/native/macos/bundle-inventory.mjs" compare "$INST" "$INVENTORY"
python3 "$ROOT/native/macos/measure-package-performance.py" "$INST/Contents/MacOS/Paradise" "$TMP/states" "$SOURCE" "$IMAGE_JSON" "$TMP/report"
node "$ROOT/native/macos/bundle-inventory.mjs" compare "$INST" "$INVENTORY"
codesign --verify --deep --strict "$INST"
test "$(node "$ROOT/native/macos/acceptance-evidence.mjs" digest "$IMAGE" "$SHA")" = "$IMAGE_JSON"

node --input-type=module - "$TMP/report/performance.json" "$EVIDENCE/performance.json" <<'JS'
import {copyFileSync,constants,chmodSync} from "node:fs"; copyFileSync(process.argv[2],process.argv[3],constants.COPYFILE_EXCL);chmodSync(process.argv[3],0o600);
JS
