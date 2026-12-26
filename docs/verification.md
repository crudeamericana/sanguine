# Phase 1 verification

Baseline main: 2bfdd10da53097e5645de47b73d5c721916da433 (README only). Isolated branch phase1-foundation. No public deployment or live Inseros changes.

## Executed
- Rust 1.100.1 (20ddd0171), matching official Freenet 1.0.0 toolchain. Runtime 1.0.0 (7907b3fce619), verified official release SHA-256.
- 3/3 contract tests; 5/5 local identity tests; 6/6 Node HTTP/adapter tests (14 total, no failures).
- Actual wasm32-unknown-unknown release build (SHA-256 5d59e6dfc29f147361ce58ceb3fb9f59050f3de210fd2bf5261d5f26efccd50c).
- Actual synthetic two-peer proof completed twice on the exact Freenet release. Final pass: separate OS processes, independent data directories and keys, loopback-only bootstrap, signed cross-node updates, simultaneous writers converged, invalid signer explicitly rejected by WASM (unauthorized or out-of-range writer slot), altered signature explicitly rejected (signature verification failed), authenticated tombstone+replay, fresh reconnect, native validated read through actual local HTTP gateway, remaining peer read after first stops, then first restart, then both stop/restart. Final canonical full signed state identical on both: SHA-256 98234a1a61e54153e2e0a63c2a919c5a21c292f9135c67f9a7fb57bace2a8643. Only synthetic data; not a production resilience guarantee.
- Live anonymous public Inseros orientation HTTPS GET, no redirects, parsed by exact Rust identity adapter: https://inseros.io, contract inseros-agent-integration-v1, MCP https://inseros.io/mcp. No live mutation or credential use.
- Blood v0.0.23 official commit and 20 doc/skill/license file hashes pinned. Compiler not installed; offline bundle and fresh-agent widget acceptance are future framework/Mac gates.

## Remaining release constraints
Local human challenge/session proof is not browser human enrollment, account recovery or real Inseros identity federation. Browser gateway is deliberately read-only by default. No public bootstrap, browser sign-in/posting, route deployment, or platform-independent release is claimed. Native and HTTP tests are not a third-party security audit. The tested room is fixed-admission and bounded; tombstones hide posts, not erase all copies. Published artifacts use synthetic fixture keys only. Live Inseros remains untouched.

## Second local vertical slice (candidate)
Added browser-local Ed25519 identity (nonextractable WebCrypto key stored in IndexedDB), explicit AES-GCM encrypted recovery file with user-entered passphrase, exact signed public post envelope through trusted gateway, authoritative fixed-roster next slot, and explicit local operator enrollment of a public key. Native local challenge and offline Inseros returning-key Token Dance wire fixture and dual-key local consent proof are not remote identity federation. Reconstructed sources after disposable cloud computer reset; automated proof must run against this exact commit. Prior worker tests passed 7 identity and 9 web tests before reset; browser actual test was blocked by missing system executable and official Playwright CDN HTTP 403. The standard public CI proof is isolated, uses synthetic data, and does not modify live Inseros or deploy any service. Only real completed CI output will certify the candidate.
