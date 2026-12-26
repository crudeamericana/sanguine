#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
test "$(uname -s)" = Darwin
test "$(uname -m)" = arm64
TMP="$(mktemp -d)"
trap 'rm -rf -- "$TMP"' EXIT
swiftc -swift-version 5 -framework AppKit "$ROOT/native/macos/companion.swift" -o "$TMP/companion"
sandbox-exec -p '(version 1) (allow default) (deny network*)' "$TMP/companion" --smoke
sandbox-exec -p '(version 1) (allow default) (deny network*)' "$TMP/companion" --demo-smoke "$(command -v node)" "$ROOT/packages/agent-host/demo-bridge.mjs"
mkdir -m 700 "$TMP/recall"
sandbox-exec -p '(version 1) (allow default) (deny network*)' "$TMP/companion" --recall-smoke "$(command -v node)" "$ROOT/packages/recall/native-bridge.mjs" "$(cd "$TMP/recall" && pwd -P)"
