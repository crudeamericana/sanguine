#!/usr/bin/env bash
# Explicit build-operator QA; special binary stays outside the installed DMG.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
test "$#" = 0;test "$(uname -s)" = Darwin && test "$(uname -m)" = arm64
test "$(node --version)" = v24.24.0
TMP="$(mktemp -d)";trap 'rm -rf -- "$TMP"' EXIT
swiftc -swift-version 5 -target arm64-apple-macos15.0 -D PARADISE_AGENT_STREAM_FIXTURE -framework AppKit -framework CryptoKit "$ROOT/native/macos/paradise-theme.swift" "$ROOT/native/macos/paradise-responsiveness.swift" "$ROOT/native/macos/companion-pet-view.swift" "$ROOT/native/macos/agent-stream.swift" "$ROOT/native/macos/companion.swift" -o "$TMP/agent-stream-qa"
sandbox-exec -p '(version 1) (allow default) (deny network*)' "$TMP/agent-stream-qa" --agent-stream-fixture-smoke "$(command -v node)" "$ROOT/packages/agent-host/stream-fixture-host.mjs"
