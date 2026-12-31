#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
test "$(uname -s)" = Darwin
test "$(uname -m)" = arm64
TMP="$(mktemp -d)"
trap 'rm -rf -- "$TMP"' EXIT
swiftc -swift-version 5 -framework AppKit "$ROOT/native/macos/paradise-theme.swift" "$ROOT/native/macos/paradise-responsiveness.swift" "$ROOT/native/macos/companion.swift" "$ROOT/native/macos/companion-pet-view.swift" -o "$TMP/companion"
sandbox-exec -p '(version 1) (allow default) (deny network*)' "$TMP/companion" --smoke
sandbox-exec -p '(version 1) (allow default) (deny network*)' "$TMP/companion" --demo-smoke "$(command -v node)" "$ROOT/packages/agent-host/demo-bridge.mjs"
mkdir -m 700 "$TMP/recall"
sandbox-exec -p '(version 1) (allow default) (deny network*)' "$TMP/companion" --recall-smoke "$(command -v node)" "$ROOT/packages/recall/native-bridge.mjs" "$(cd "$TMP/recall" && pwd -P)"
mkdir -m 700 "$TMP/code"
cp "$ROOT/examples/first-blood-widget/"{main.blood,package.blood} "$TMP/code/"
: "${BLOOD_BIN:?verified Blood compiler required}"
export BLOOD_CC="$(command -v clang)"
sandbox-exec -p '(version 1) (allow default) (deny network*)' "$TMP/companion" --coding-smoke "$(command -v node)" "$ROOT/packages/coding-workspace/native-bridge.mjs" "$(cd "$TMP/code" && pwd -P)" "$BLOOD_BIN" "$ROOT/examples/first-blood-widget/main.blood"
cmp "$TMP/code/main.blood" "$ROOT/examples/first-blood-widget/main.blood"
mkdir -m 700 "$TMP/cleanup-seeded" "$TMP/cleanup-clean"
cp "$ROOT/examples/first-blood-widget/"{main.blood,package.blood} "$TMP/cleanup-seeded/"
cp "$ROOT/examples/first-blood-widget/"{main.blood,package.blood} "$TMP/cleanup-clean/"
node --input-type=module - "$ROOT" "$TMP/cleanup-seeded/main.blood" <<'JS'
import fs from "node:fs";import path from "node:path";import {pathToFileURL} from "node:url";
const {FIXTURE_DUPLICATE}=await import(pathToFileURL(path.join(process.argv[2],"packages/global-cleanup/cleanup.mjs")));
fs.appendFileSync(process.argv[3],FIXTURE_DUPLICATE);
JS
cp "$TMP/cleanup-seeded/main.blood" "$TMP/seeded-original.blood"
sandbox-exec -p '(version 1) (allow default) (deny network*)' "$TMP/companion" --cleanup-smoke "$(command -v node)" "$ROOT/packages/global-cleanup/native-bridge.mjs" "$(cd "$TMP/cleanup-seeded" && pwd -P)" "$(cd "$TMP/cleanup-clean" && pwd -P)" "$BLOOD_BIN" "$ROOT/examples/first-blood-widget/main.blood"
cmp "$TMP/cleanup-seeded/main.blood" "$TMP/seeded-original.blood"
cmp "$TMP/cleanup-clean/main.blood" "$ROOT/examples/first-blood-widget/main.blood"
if [[ -n "${SANGUINE_NATIVE_OUTPUT:-}" ]]; then
  mkdir -p "$SANGUINE_NATIVE_OUTPUT"
  cp "$TMP/companion" "$SANGUINE_NATIVE_OUTPUT/"
fi
