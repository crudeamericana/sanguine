# Phase 1 verification status

Baseline main: 2bfdd10da53097e5645de47b73d5c721916da433 (README only).

Executed local checks on candidate source: 3 contract Rust tests, 5 identity Rust tests, 6 Node HTTP/adapter tests, all passing. Actual wasm32-unknown-unknown release build SHA-256 `22bccc83f0ddd5991aee1367e90952d6651279a97ec1a4617cc35bfce5aaf2f3`. Freenet v1.0.0 binary and fdev release archive digests matched upstream release metadata (see upstream.lock). Rust 1.93.0.

Network and live browser-to-peer proof are still pending actual execution; native tests/HTTP fixture tests do not establish live network operation. Inseros discovery checks are fixture-only; no actual live auth or mutations. Blood manual is pinned source metadata, not yet packaged and tested. Production untouched.
