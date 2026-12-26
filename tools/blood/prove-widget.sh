#!/usr/bin/env bash
# This runs only the reviewed first-party synthetic Blood fixture in a fresh
# workspace, never a downloaded community executable or user project.
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT="$PWD"
: "${BLOOD_BIN:?verified Blood v0.0.23 Linux x86_64 compiler}"
test "$(sha256sum "$BLOOD_BIN" | cut -d' ' -f1)" = 94a976eface5c6d2aa6e47ecc67791e0efbd041c6cc01b56c430428855e3d654
CLANG="$(command -v clang)"
"$CLANG" --version | head -1
TMP="$(mktemp -d)"
trap 'rm -rf -- "$TMP"' EXIT
mkdir -p "$TMP/project" "$TMP/home"
cp "$ROOT/examples/first-blood-widget/"{main.blood,package.blood} "$TMP/project/"
# Network namespace required: fallback invokes only standard disposable CI host
# namespace setup and drops immediately to the unprivileged runner identity.
OFFLINE=(unshare -Urn)
if ! unshare -Urn true; then
  test "${GITHUB_ACTIONS:-}" = true
  OFFLINE=(sudo -n unshare --net -- setpriv --reuid "$(id -u)" --regid "$(id -g)" --clear-groups --no-new-privs)
fi
"${OFFLINE[@]}" env -i HOME="$TMP/home" PATH=/usr/bin:/bin BLOOD_CC="$CLANG" BLOOD_OFFLINE=1 BLOOD_TOOLCHAIN_AUTO=0 BLOOD_NO_VERDICT_CACHE=1 bash -c '
set -euo pipefail
test "$(tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d " " | sort)" = lo
cd "$1/project"
bin="$2"
"$bin" --version
timeout 180 "$bin" test --engine vm
timeout 180 "$bin" check
timeout 180 "$bin" lint
timeout 240 "$bin" build -o "$1/first-widget"
test -x "$1/first-widget"
timeout 15 "$1/first-widget" > "$1/widget.json"
sha256sum package.blood main.blood "$1/first-widget" "$1/widget.json"
' _ "$TMP" "$BLOOD_BIN"
node "$ROOT/tools/blood/package-widget.mjs" "$TMP/project/main.blood" "$TMP/widget.json" "$TMP/package"
node "$ROOT/tools/blood/verify-widget.mjs" "$TMP/package" "$TMP/app-store"
