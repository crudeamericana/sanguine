#!/usr/bin/env bash
# Native acceptance operator only. No install into /Applications, no access
# to the person's existing app state, no Gatekeeper settings changes.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
test "$#" = 4
IMAGE="$1";IMAGE_SHA="$2";SOURCE_SHA="$3";EVIDENCE="$4"
test "$(uname -s)" = Darwin && test "$(uname -m)" = arm64
test "$(node --version)" = v24.24.0
MACOS="$(sw_vers -productVersion)";test "${MACOS%%.*}" -ge 15
MODEL="$(sysctl -n hw.model)"
command -v sandbox-exec >/dev/null
command -v spctl >/dev/null
IMAGE_JSON="$(node "$ROOT/native/macos/acceptance-evidence.mjs" preflight "$IMAGE" "$IMAGE_SHA" "$SOURCE_SHA" "$EVIDENCE")"
git -C "$ROOT" cat-file -e "$SOURCE_SHA^{commit}"
umask 077
TMP="$(mktemp -d)";TMP="$(cd "$TMP" && pwd -P)"
MOUNT="$TMP/mount";mkdir "$MOUNT"
trap 'hdiutil detach "$MOUNT" -quiet 2>/dev/null || true; rm -rf -- "$TMP"' EXIT
LOCAL_IMAGE="$TMP/Paradise.dmg";cp -p "$IMAGE" "$LOCAL_IMAGE";chmod 600 "$LOCAL_IMAGE"
test "$(node "$ROOT/native/macos/acceptance-evidence.mjs" digest "$LOCAL_IMAGE" "$IMAGE_SHA")" = "$IMAGE_JSON"
hdiutil verify "$LOCAL_IMAGE"
hdiutil attach "$LOCAL_IMAGE" -readonly -nobrowse -owners on -mountpoint "$MOUNT" -quiet
node "$ROOT/native/macos/bundle-inventory.mjs" layout "$MOUNT"
APP="$MOUNT/Paradise.app";R="$APP/Contents/Resources"
codesign --verify --deep --strict "$APP"
node "$ROOT/native/macos/acceptance-evidence.mjs" provenance "$R/BUILD-PROVENANCE.json" "$SOURCE_SHA"
git -C "$ROOT" show "$SOURCE_SHA:native/macos/runtime-lock.json" > "$TMP/expected-lock.json"
cmp "$TMP/expected-lock.json" "$R/RUNTIME-LOCK.json"
test "$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$APP/Contents/Info.plist")" = 15.0
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist")" = io.inseros.sanguine
INVENTORY="$TMP/signed-app.json"
node "$ROOT/native/macos/bundle-inventory.mjs" capture "$APP" "$INVENTORY"
node "$ROOT/native/macos/macho-audit.mjs" "$APP" "$INVENTORY"
mkdir "$TMP/Relocated app" "$TMP/Second copy"
INST="$TMP/Relocated app/Paradise.app"
ditto "$APP" "$INST"
hdiutil detach "$MOUNT" -quiet
codesign --verify --deep --strict "$INST"
node "$ROOT/native/macos/bundle-inventory.mjs" compare "$INST" "$INVENTORY"
GATEKEEPER_EXIT=0
spctl --assess --type execute --verbose=4 "$INST" > "$TMP/spctl.txt" 2>&1 || GATEKEEPER_EXIT=$?
# Gatekeeper observation is not bypassed or mistaken for Finder acceptance.
OFFLINE=(sandbox-exec -p '(version 1) (allow default) (deny network*)')
R="$INST/Contents/Resources"
"${OFFLINE[@]}" "$R/bin/node" --experimental-vm-modules "$ROOT/native/macos/verify-package.mjs" "$R"
STATE="$TMP/isolated-synthetic-owner";mkdir -m 700 "$STATE"
"${OFFLINE[@]}" "$INST/Contents/MacOS/Paradise" --package-smoke "$STATE"
# Clean launcher smoke has no approved layout edit. Verify its no-op invariant.
LAYOUT="$STATE/workspace/layout.txt"
test ! -e "$LAYOUT" && test ! -L "$LAYOUT"
test "$(cat "$STATE/workspace/approved-widget.txt")" = "Sample checklist: 3/4 ready"
# Operator-created synthetic persisted layout; NOT a physical GUI gesture.
# The canonical build already tests real accessible layout edits separately.
printf 'sanguine-layout-v1:11\n' > "$TMP/expected-layout.txt"
(set -o noclobber; umask 077; cat "$TMP/expected-layout.txt" > "$LAYOUT")
cmp "$TMP/expected-layout.txt" "$LAYOUT"
node "$ROOT/native/macos/bundle-inventory.mjs" compare "$INST" "$INVENTORY"
SECOND="$TMP/Second copy/Paradise.app";ditto "$INST" "$SECOND"
codesign --verify --deep --strict "$SECOND"
node "$ROOT/native/macos/bundle-inventory.mjs" compare "$SECOND" "$INVENTORY"
"${OFFLINE[@]}" "$SECOND/Contents/MacOS/Paradise" --package-smoke "$STATE"
cmp "$TMP/expected-layout.txt" "$LAYOUT"
test "$(cat "$STATE/workspace/approved-widget.txt")" = "Sample checklist: 3/4 ready"
node "$ROOT/native/macos/bundle-inventory.mjs" compare "$SECOND" "$INVENTORY"
codesign --verify --deep --strict "$SECOND"
test "$(node "$ROOT/native/macos/acceptance-evidence.mjs" digest "$IMAGE" "$IMAGE_SHA")" = "$IMAGE_JSON"
node "$ROOT/native/macos/acceptance-evidence.mjs" receipt "$EVIDENCE" "$SOURCE_SHA" "$IMAGE_JSON" "$MACOS" "$MODEL" "$GATEKEEPER_EXIT" "$INVENTORY" arm64
echo "Automated native proof complete. Finder, clean standard account, real interaction and performance remain manual acceptance."
