# Step 21: reviewed local Paradise gateway
The existing real Freenet two-peer/three-room proof remains untouched. This increment exposes a local room directory and a reviewed startup manifest that replays retired epochs across restarts. It does not install a new runtime, mutate Inseros, federate identities, or deploy a public route.

## Host integration
Use the existing fixed native adapter boundary. The reviewed manifest is operator-owned input, not an upload or endpoint. No private keys, executable paths, URLs or credentials are accepted in its records. An explicitly listed room appears in the directory; **unlisted is not private** and must not be used for confidential data. HTTP requests cannot change the manifest or choose adapters.

```js
import { readFileSync } from "node:fs";
import { createReviewedGateway } from "./web/room-config.mjs";
import { listenLoopback } from "./web/server.mjs";
// trustedAdapters maps exact room IDs to existing reviewed createBoardAdapter values.
// The host chooses a local owner-reviewed path, never a request parameter.
const gateway = createReviewedGateway({
  manifestText: readFileSync(operatorReviewedManifestPath, "utf8"),
  resolveAdapter: roomId => trustedAdapters.get(roomId),
  origin: "http://127.0.0.1:8780",
  allowWrites: false,
});
listenLoopback(gateway.server, 8780);
```

Open http://127.0.0.1:8780/sanguine to see only explicitly listed room routes. GET /sanguine/api/rooms returns the same bounded directory (slug, epoch, relative path and configured write state only), not the peer key roster or publishing credentials. Individual rooms retain the signed-identity workflow and native signature enforcement. Writes are disabled unless both the individual reviewed active record has `writeApproved: true` and the trusted operator explicitly enables `allowWrites`; missing write adapter is rejected. A configured write permission is not a live health claim.

## Manifest v1 and restart
Use a JSON object containing exactly `version: 1` and `records`. Each record contains exactly:
- `name` (lowercase ASCII slug), `epoch` (starts at 1), `roomId` (32-byte lowercase hex), `moderator` (same encoding), `writers` (1–8 unique sorted 32-byte hex keys, including moderator);
- `approved: true`, explicit booleans `retired`, `listed` and `writeApproved`.

Maintain the complete reviewed historical sequence on persistent owner-only storage: a retired record must set listed and writeApproved false; after retirement, add a new epoch with a fresh room ID. Existing room IDs cannot repeat, and stale routes remain unavailable on restart. Replay all retained history in order, beginning with retired records as needed to stay within eight active rooms. Manifest limit 128 KiB, 64 records, 32 unique room names, eight active rooms. Do not compact retired history or reuse IDs. Before changing live memory, validate and atomically save the updated complete manifest separately in the trusted operator host; this module intentionally has no file-write authority or automatic config reload. On restart, fail closed if config or fixed adapter resolution is invalid. Never listen until construction succeeds. Keep persistent native node state, reviewed manifest, and signed contract assets backed up separately; only the operator can restore an approved snapshot. Retirement does not revoke direct peer access or recall already replicated posts.

## Verified scope
Node 24.24.0 in-memory ES-module loading (the only test adaptation is loading the exact static asset bytes in memory instead of reading repository files on the read-only executor): three new tests passed against actual local HTTP sockets, and both prior room registry tests passed. No new peer bootstrap or repeated flagged action. Full file-based test command on a normal source checkout: `node --test web/room-config.test.mjs web/room-preview.test.mjs`.

## Public launch gates — not completed
1. Keep preview bound to loopback. Do not expose it through a proxy; this implementation explicitly rejects non-loopback sockets and unrecognized Host. Require separately tested TLS origin, trusted proxy configuration, authentication/admission and transport controls before a public binding.
2. Verify real Inseros account enrollment, consent, recovery, revocation and federation in an approved environment with actual public integration authorization. Current local identity and signed room rosters are not public account federation.
3. Define peer-wide moderation, complaint/reporting procedure, abuse policy, privacy disclosure and measurable availability/limits; make explicit what replication cannot delete. Run adversarial and load tests on reviewed infrastructure.
4. Separate immutable room epoch retirement from direct peer-wide revocation; keep public bootstrap/persistent hosting, cost and operational ownership out of this local preview until authorized and actually verified.

Operator local runnable entrypoint: `node web/room-run.mjs /canonical/private/manifest.json /canonical/private/adapters.json 8780 read-only` (or explicit `reviewed-writes`). Mapping JSON fields `executable`, `wasm`, `adapters:[{roomId,node,params}]`; exact array covers active reviewed room IDs only, fixed trusted absolute files, private owner-only manifest/config/params, actual native params roster preflight before listening; pinned previous adapter interface. Loopback only. Actual entrypoint with live nodes remains to be exercised; no production route or federation.
