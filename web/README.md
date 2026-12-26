# Sanguine phase-one web gateway
Dependency-free Node 22+. Start `node web/run.mjs`, visit http://127.0.0.1:8780/sanguine/. Without a configured real local node adapter the UI explicitly reports unavailable while allowing offline identity creation. Tests use injected fixtures only, not a network proof.

Set `SANGUINE_BOARD_READER`, `SANGUINE_NODE`, `SANGUINE_WASM`, and `SANGUINE_PARAMS` to the reviewed native board CLI, loopback endpoint, absolute WASM path and absolute parameters file. The fixed operations are `read`, `params`, and `submit` with fixed arguments. No arbitrary module loading, no inherited credentials, no shell, no request-controlled executable or arguments. Native CLI validates the exact contract, signed envelope, room admission and state; browser uses only the public roster and next-slot projection. The public gateway is not a signing oracle.

The trusted browser surface creates an Ed25519 identity on explicit user request, encrypts the temporary exportable key for a downloadable recovery file using PBKDF2-SHA256 (600,000 iterations) and AES-256-GCM (random salt/IV, public-key-bound associated data), then reimports a nonextractable key. Only that nonextractable CryptoKey is persisted in IndexedDB, after the user explicitly acknowledges the backup download. Recovery validates the restored private/public pair by local signature before storage. The recovery file and passphrase are never transmitted. Temporary in-memory key material is not persisted; JavaScript cannot guarantee complete heap zeroization. Backup and identity permissions are trusted UI controls, never delegated to custom widgets. The browser identity is bound to the local origin; users must preserve the encrypted backup. No existing local identity is automatically overwritten. Room enrollment requires operator authorization and immutable roster creation, not self-enrollment.

Publishing requires a user click, a current enrolled key, and a fresh native next-slot read. Browser signs the exact contract bytes; only the signed event is transmitted. No automatic retry after an ambiguous write. Public posts may persist after moderation. This is loopback-only, not a public reverse-proxy configuration; public deployment requires separately verified TLS, gateway abuse/rate control and safe device recovery UX.

For a genuine isolated network verification, after another peer publishes a signed visible post:
```
node web/live-check.mjs /absolute/sanguine-board-cli 127.0.0.1:7509 /absolute/contract.wasm /absolute/params.json "expected text"
```
This read-only checker compares the exact moderated public projection from the native reader over HTTP. It requires a live node and expected signed post. It never publishes state or substitutes fixture data.
