#!/usr/bin/env bash
# One operator-side clean build path; the recipient only opens the DMG.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
test "$#" = 0
test "$(uname -s)" = Darwin && test "$(uname -m)" = arm64
: "${SANGUINE_PRIVATE_PACKAGE_DIR:?existing canonical owner-only (0700) private package directory}"
test "$(node --version)" = v24.24.0
node --input-type=module - "$ROOT/native/macos/private-package.mjs" "$SANGUINE_PRIVATE_PACKAGE_DIR" <<'JS'
import {pathToFileURL} from 'node:url';
const {preflightHandoff}=await import(pathToFileURL(process.argv[2]));
await preflightHandoff(process.argv[3]);
JS
command -v swiftc >/dev/null && command -v clang >/dev/null && command -v python3 >/dev/null
python3 -c 'import tarfile; assert hasattr(tarfile,"data_filter")'
command -v hdiutil >/dev/null && command -v codesign >/dev/null
# Native media fixture encoder is a build/QA prerequisite only; not bundled.
PHASE3_FFMPEG="${PHASE3_FFMPEG:-$(command -v ffmpeg || true)}"
test -n "$PHASE3_FFMPEG" && test -x "$PHASE3_FFMPEG"
export PHASE3_FFMPEG PHASE3_TOOLS_SMOKE=1
test -z "$(git -C "$ROOT" status --porcelain --untracked-files=all)"
SOURCE_SHA="$(git -C "$ROOT" rev-parse HEAD)"
umask 077
TMP="$(mktemp -d)"
trap 'rm -rf -- "$TMP"' EXIT
mkdir "$TMP/blood" "$TMP/freenet" "$TMP/native"
bash "$ROOT/native/macos/fetch-runtime.sh" blood "$TMP/blood.tar.gz"
bash "$ROOT/native/macos/fetch-runtime.sh" freenet "$TMP/freenet.tar.gz"
python3 - "$TMP" <<'PY'
import sys,tarfile
from pathlib import Path
root=Path(sys.argv[1])
for name in ("blood","freenet"):
    with tarfile.open(root/(name+".tar.gz")) as archive:
        archive.extractall(root/name,filter="data")
PY
test -x "$TMP/blood/blood" && test -f "$TMP/freenet/freenet"
chmod 700 "$TMP/freenet/freenet"
export MACOSX_DEPLOYMENT_TARGET=15.0
BLOOD_BIN="$TMP/blood/blood" SANGUINE_NATIVE_OUTPUT="$TMP/native" bash "$ROOT/native/macos/prove-native.sh"
test "$(git -C "$ROOT" rev-parse HEAD)" = "$SOURCE_SHA"
test -z "$(git -C "$ROOT" status --porcelain --untracked-files=all)"
SANGUINE_EXPECTED_SOURCE_SHA="$SOURCE_SHA" BLOOD_BIN="$TMP/blood/blood" FREENET_BINARY="$TMP/freenet/freenet" SANGUINE_NATIVE_OUTPUT="$TMP/native" bash "$ROOT/native/macos/prove-beta.sh"
test "$(git -C "$ROOT" rev-parse HEAD)" = "$SOURCE_SHA"
