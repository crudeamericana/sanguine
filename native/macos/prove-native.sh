#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# Build both native surfaces only from the exact canonical presentation tokens.
node "$ROOT/tools/design/generate-native-theme.mjs" --check
: "${BLOOD_BIN:?verified official macOS arm64 Blood 0.0.23}"
test "$(uname -m)" = arm64
test "$(uname -s)" = Darwin
export MACOSX_DEPLOYMENT_TARGET=15.0
"$BLOOD_BIN" --version
TMP="$(mktemp -d)"
trap 'rm -rf -- "$TMP"' EXIT
mkdir -m 700 "$TMP/home" "$TMP/workspace" "$TMP/canvas" "$TMP/widget"
cp "$ROOT/native/macos/"{main.blood,smoke.blood,layout_tests.blood,package.blood,package.lock} "$TMP/canvas/"
cp "$ROOT/examples/first-blood-widget/"{main.blood,package.blood} "$TMP/widget/"
export HOME="$TMP/home" XDG_CACHE_HOME="$TMP/home/cache" BLOOD_PKG_CACHE="$TMP/home/pkgs" BLOOD_TOOLCHAIN_AUTO=0
export BLOOD_CC="$(command -v clang)"
"$BLOOD_CC" --version | head -1
# Only the pinned official package commit and locked transitive dependencies.
cd "$TMP/canvas"
"$BLOOD_BIN" pkg fetch
export BLOOD_OFFLINE=1 BLOOD_NO_VERDICT_CACHE=1
command -v sandbox-exec >/dev/null
OFFLINE=(sandbox-exec -p '(version 1) (allow default) (deny network*)')
cd "$TMP/widget"
"${OFFLINE[@]}" "$BLOOD_BIN" test --engine vm
"${OFFLINE[@]}" "$BLOOD_BIN" check
"${OFFLINE[@]}" "$BLOOD_BIN" lint
"${OFFLINE[@]}" "$BLOOD_BIN" build -o "$TMP/first-widget"
"${OFFLINE[@]}" "$TMP/first-widget" > "$TMP/widget.json"
node "$ROOT/tools/blood/package-widget.mjs" "$TMP/widget/main.blood" "$TMP/widget.json" "$TMP/package"
node "$ROOT/native/macos/prepare-projection.mjs" "$TMP/app-store" "$TMP/package" "$TMP/workspace"
cd "$TMP/canvas"
"${OFFLINE[@]}" "$BLOOD_BIN" check
"${OFFLINE[@]}" "$BLOOD_BIN" lint
# Canvas MemFs host-effect cases require native execution under Blood .23.
# Run the entire suite in the native engine; VM refusals are not a pass.
"${OFFLINE[@]}" "$BLOOD_BIN" test --engine native
"${OFFLINE[@]}" "$BLOOD_BIN" build -o "$TMP/Sanguine"
"${OFFLINE[@]}" "$BLOOD_BIN" build sanguine_desktop.smoke.main -o "$TMP/native-smoke"
file "$TMP/Sanguine" "$TMP/native-smoke"
# Build an actual app bundle on the Apple Silicon runner; no distribution,
# no paid certificates or developer account.
mkdir -p "$TMP/Paradise.app/Contents/MacOS"
cp "$TMP/Sanguine" "$TMP/Paradise.app/Contents/MacOS/Sanguine"
cat > "$TMP/Paradise.app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleExecutable</key><string>Sanguine</string><key>CFBundleIdentifier</key><string>io.inseros.sanguine</string><key>CFBundleName</key><string>Paradise</string><key>CFBundleDisplayName</key><string>Paradise</string><key>CFBundleVersion</key><string>0.1.0</string><key>CFBundleShortVersionString</key><string>0.1.0</string><key>CFBundlePackageType</key><string>APPL</string><key>NSHighResolutionCapable</key><true/></dict></plist>
PLIST
codesign --force --sign - "$TMP/Paradise.app"
codesign --verify --strict "$TMP/Paradise.app"
cd "$TMP/workspace"
(umask 077; printf 'sanguine-theme-v1:dark\n' > selected-theme.txt)
"${OFFLINE[@]}" "$TMP/native-smoke"
test "$(cat layout.txt)" = "sanguine-layout-v1:11"
"${OFFLINE[@]}" "$TMP/native-smoke"
test "$(cat layout.txt)" = "sanguine-layout-v1:00"
echo "PASS: separate native processes reopened persisted layout; actual Mac build and ad-hoc bundle verified; no publishing."
if [[ -n "${SANGUINE_NATIVE_OUTPUT:-}" ]]; then
  mkdir -p "$SANGUINE_NATIVE_OUTPUT"
  cp "$TMP/Sanguine" "$TMP/native-smoke" "$TMP/first-widget" "$SANGUINE_NATIVE_OUTPUT/"
  cp -R "$TMP/package" "$SANGUINE_NATIVE_OUTPUT/sample-package"
fi
