#!/bin/bash
# Developer QA only: not staged or compiled by the recipient installer.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
test "$(uname -s)" = Darwin && test "$(uname -m)" = arm64
OUT="$(mktemp -d)"
trap 'rm -rf -- "$OUT"' EXIT
swiftc -parse-as-library -swift-version 5 -target arm64-apple-macos15.0 -framework AppKit "$ROOT/native/macos/spatial-point-preview.swift" -o "$OUT/spatial-preview"
"$OUT/spatial-preview" --self-test
"$OUT/spatial-preview"
