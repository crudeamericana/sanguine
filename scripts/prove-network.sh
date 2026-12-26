#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${FREENET_BINARY:?absolute path to verified Freenet v1.0.0 release binary}"
test -x "$FREENET_BINARY"
case "$("$FREENET_BINARY" --version)" in *1.0.0*) ;; *) echo 'wrong Freenet version' >&2; exit 1;; esac
ROOT="$(pwd)"
MANIFEST="$ROOT/crates/sanguine-contract/Cargo.toml"
export CARGO_TARGET_DIR="$ROOT/target/sanguine-contract"
cargo test --manifest-path "$MANIFEST" --lib
cargo build --manifest-path "$MANIFEST" --release --target wasm32-unknown-unknown --features contract --lib
cargo run --manifest-path "$MANIFEST" --features network-proof --bin sanguine-board-cli -- proof "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/sanguine_contract.wasm" "$FREENET_BINARY"
