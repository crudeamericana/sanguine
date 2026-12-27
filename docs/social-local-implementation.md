# Unified social local implementation candidate

This is a standalone synthetic preview of S1–S6, not a production deployment or a new identity authority. Existing Inseros and Freenet proof are preserved. No actual user/personhood data, public peer seeding, paid providers, remote browsing or external account actions. Prior phase3-design-integration Apple Silicon job 160918413858 canceled before steps; its bounded stop remains intact.

## Run

Node 24, no runtime dependencies:
```sh
node --test packages/social-network/*.test.mjs
node packages/social-network/preview.mjs
```
Open the exact loopback address printed by the second command. It is an ephemeral **synthetic** two-identity fixture; switching Alex/Morgan is not real login, authority or user identity. State is in memory and disappears on exit; browser reload preserves state while the process runs. No production credentials or real/private user data should be entered. It does not expose a public listener or raw signing API. A local session token, exact Host/Origin, bounded body and strict CSP protect fixture actions. It displays plain text only, not arbitrary widgets or HTML.

## Architecture
- core: deterministic bounded canonical JSON and domain-separated Ed25519 verification; actor ID is SHA256 of raw public key; keys prove ownership/continuity, not personhood. Envelope types are exact and signed.
- identity: four routes, synthetic injected personhood proof and unique opaque commitment, optional disclosure, mutual link and scoped delegation/revocation/dual-key rotation. No real personhood provider, lost-key recovery or live federation.
- feed: public signed posts, threads, follows, likes/reposts, block/mute, moderation gate; exact share-approved public release projection only, chronological default. No automatic draft/commit/fork flooding.
- publication: repository, signed exact artifact draft and review, independent reviewer, explicit first/release Publish, immutable version and lineage, atomic projection, private drafts and no auto-execution. Reuses existing community manifest and signing verifier. Small signed bundles only.
- collaboration: signed private rooms/DM membership, invitations, roles, notifications, redaction and revocation; member-scoped projection, no E2EE or public dissemination. Explicit rights-confirmed local byte retention, digest+size, quota, expiry/stop. Fresh local copy count is not geographically independent peers or permanent availability.
- graph: bounded in-memory local composition, global nonce conflict/retry rejection, scoped identity authorization, reconstruct candidate state to commit release and feed together. Never exports private journal, keys or retained bytes. This is single-process transaction semantics, not network consensus or durable commit.
- preview: synthetic local UI, curated home/feed, work/repository page, exact prefilled publication review and Publish button, private rooms, retention controls. No native Mac acceptance or public deployment.

## Evidence
Local exact combined source test: 33/33 pass, including integrated draft→distinct review→Publish card, local exact seed/stop, private room consent and actual loopback HTTP origin/session rejection. Four specialist modules independently verified. Cloud Chromium launcher existed but its actual executable was missing (/usr/lib/chromium/chromium), so local GUI browser proof did not execute. Hosted run 52052995232 job 160948195254 passed 33/33 and launched actual sandboxed Chrome, then failed a test selector matching both room and draft title. Exact selector correction b58c5feaf7cfa3c76008312ca9e54a2602109017. Corrected hosted run [52053106001](https://github.com/crudeamericana/sanguine/actions/runs/52053106001) job 160948552775 SUCCESS: 33/33, zero failures, actual sandbox-enabled Google Chrome 158.0.8127.88 in isolated loopback-only namespace passed draft → independent review → Publish card, explicit retain/stop and browser reload. No Mac rerun. Previous Phase3 Linux 69/69 and real Chromium proof remain separately verified, not this UI. No Mac rerun.

## Remaining gates
Durable private storage with safe removed-byte lifecycle and replay, distributed multi-peer signed event convergence and revocation, actual live Inseros compatibility/identity and authority adapter, real privacy-preserving personhood verifier with appeal/recovery, native UI integration and lean package proof, public gateway/authorization/TLS/moderation/abuse review, independent retention availability, actual reviewed install/fork and community publication end-to-end with existing runtime. Keep exact prior signed local artifacts and Phase3 results. No production deployment or distribution until separately authorized.

## Durable local follow-on (isolated candidate)
The optional trusted `openJournal({root,key})` is a private authenticated AES-256-GCM signed-event log. It requires a real canonical owner-only root, a caller-held 32-byte key, exclusive private writer lock, exact bounded canonical records, nofollow, atomic rename and file/directory fsync; stale locks, corruption, wrong keys, unexpected files and uncertain changes fail closed. The supplied key is not stored or logged. There is no automatic lost-key recovery or rollback resistance against hostile same-owner access. Only identity/feed/repository/publication events are durable; rooms and retention claims/bytes remain explicitly ephemeral until their private membership, time and deletion lifecycle can be replayed safely. On exact signed publication, the candidate graph is committed only after durable append succeeds; rejected appends do not expose feed cards or drafts.

Local source tests: **42/42 actual** including private journal file restart, wrong key/ciphertext tamper, canonical framing, lock/mode/link/size checks and actual HTTP preview close/reopen with the same trusted synthetic keys. Exact signed history and reviewed Publish release survived restart, separate room/seed state intentionally did not; an append failure did not expose mutation. The CLI default remains ephemeral; the durable preview API takes a trusted synthetic journal and fixture accounts, not real credentials. No actual native Keychain, public graph replication, public seeding or deployment. Prior successful browser run 52053106001 tested the original ephemeral candidate, not this new durability revision.
