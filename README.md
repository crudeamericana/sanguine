# sanguine
A modular, local-first workspace for humans and agents, built around Freenet, Blood and Inseros.

Phase 1 is an isolated foundation proof. See [the spec](docs/phase-1.md). The production Inseros service is unchanged. No public deployment is implied.

## Reproduce the isolated proof

Use Rust 1.100.1 (the upstream Freenet 1.0.0 pin), Node 22+, Python 3, OpenSSL, and the Freenet 1.0.0 Linux runtime whose archive digest is pinned in docs/upstream.lock. No actual user keys are needed.

```sh
cargo test --locked --manifest-path crates/sanguine-identity/Cargo.toml
node --test web/*.test.mjs
FREENET_BINARY=/absolute/path/to/verified/freenet bash scripts/prove-network.sh
```

The proof runs two independent local processes with separate ephemeral data, no public gateway and no telemetry. It verifies synthetic signed state, invalid submissions, simultaneous writes, moderation, replay, an actual read-only HTTP gateway, and recovery after both processes stop. Data is synthetic; never use the fixed fixture signing keys in production.

See [verified results](docs/verification.md). Real human enrollment, existing Inseros agent-held sign-in, browser posting and deployment require subsequent work; the local proof is not public beta availability.
