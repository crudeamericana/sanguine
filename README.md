# PARADISE

*written in blood.*

Paradise is the user-facing name; Sanguine remains the underlying repository and protocol identity. The signature color is sanguine (`#8C1D2C`).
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

See [verified results](docs/verification.md). Public enrollment, real Inseros agent-held sign-in, and deployment require subsequent work; the local proof is not public beta availability.

## Local browser-write proof
The browser creates its own key, downloads an encrypted recovery file and stores the nonextractable private key in IndexedDB. An operator explicitly admits the public key to a fixed bounded test room. The gateway never receives the private key or recovery passphrase and does not expose the raw node socket. Real Chromium enrollment, recovery, signed writes and peer restart tests passed on the standard public runner. There is no public signup/federation or deployment. To exercise the candidate, after installing Playwright 1.62.1 and a supported Chromium executable, run the proof with `--browser` and `SANGUINE_CHROMIUM=/path/to/chrome`. The `--crypto` mode is independent Node WebCrypto + real peers, not a browser UI claim.
