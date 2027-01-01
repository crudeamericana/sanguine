#!/usr/bin/env bash
# Explicit developer-only native one-response bridge proof. Not packaged.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
test "$#" = 0;test "$(uname -s)" = Darwin && test "$(uname -m)" = arm64
test "$(node --version)" = v24.24.0
TMP="$(mktemp -d)";trap 'rm -rf -- "$TMP"' EXIT
swiftc -swift-version 5 -target arm64-apple-macos15.0 -D PARADISE_BRIDGE_TRANSPORT_FIXTURE -framework AppKit "$ROOT/native/macos/paradise-theme.swift" "$ROOT/native/macos/paradise-responsiveness.swift" "$ROOT/native/macos/companion.swift" "$ROOT/native/macos/companion-pet-view.swift" -o "$TMP/bridge-qa"
sandbox-exec -p '(version 1) (allow default) (deny network*)' "$TMP/bridge-qa" --bridge-transport-fixture "$(command -v node)" "$ROOT/native/macos/bridge-transport-fixture.mjs"
