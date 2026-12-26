#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${FREENET_BINARY:?absolute path to verified Freenet v1.0.0 release binary}"
test -x "$FREENET_BINARY"
case "$("$FREENET_BINARY" --version)" in *"1.0.0 (7907b3fce619)"*) ;; *) echo 'wrong Freenet version' >&2; exit 1;; esac
ROOT="$(pwd)"
MANIFEST="$ROOT/crates/sanguine-contract/Cargo.toml"
cargo test --locked --manifest-path "$MANIFEST" --lib
cargo build --locked --manifest-path "$MANIFEST" --release --target wasm32-unknown-unknown --features contract --lib
cargo build --locked --manifest-path "$MANIFEST" --features network-proof --bin sanguine-board-cli
TARGET="${CARGO_TARGET_DIR:-$ROOT/crates/sanguine-contract/target}"
python3 scripts/prove-network.py "$FREENET_BINARY" "$TARGET/debug/sanguine-board-cli" "$TARGET/wasm32-unknown-unknown/release/sanguine_contract.wasm" "$@"
