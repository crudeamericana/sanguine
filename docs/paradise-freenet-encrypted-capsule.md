# Experimental Freenet recipient-encrypted capsule transport

This is an **operator-only, unshipped** successor to the isolated plaintext
capsule conformance lane. It does not change the prior room or plaintext
capsule WASM protocol, product feed, permission model, private storage,
production networking or recipient installation.

## Threat model and exact wire contract

* The user/operator must independently pin the intended recipient's Ed25519
  public key. A recipient-signed, domain-separated binding authenticates the
  corresponding X25519 public key; it is not personhood, peer discovery, or a
  PKI. An attacker substituting either key cannot inherit the expected pin.
* Sender verifies the original signed CC0 capsule and independently approves
  its exact SHA-256. It uses a new ephemeral X25519 key, fresh 128-bit random
  session and 96-bit nonce, Node/OpenSSL HKDF-SHA256 (shared secret IKM, session
  salt, exact descriptor prefix info), and AES-256-GCM with a 128-bit tag.
* Fixed domain prefix `paradise-freenet-encrypted-capsule-v1\0`, session,
  raw sender and recipient Ed25519 public keys, raw intended recipient and
  ephemeral X25519 public keys, nonce, ciphertext byte length (big-endian u32)
  and rights-confirmed byte constitute AAD. Ciphertext plus tag is bounded to
  64 KiB + 16 bytes. No plaintext content, plaintext digest, original creator,
  capsule kind, filename or board arrangement is in contract parameters.
* The sender signs domain-separated `offer\0` + AAD + ciphertext digest.
  The intended recipient validates pinned sender and exact key binding,
  authenticates/decrypts the selected preview ciphertext, revalidates the
  original creator/arrangement graph and separately approves the **exact
  plaintext digest** before signing `accept\0` + AAD + ciphertext digest +
  exact offer signature. The operator fixture transfers this preview in
  memory; real discovery, consent UX and private preview rendezvous are held.
* Separate Rust/WASM contract, existing locked sha2 and Ed25519 dependencies:
  strict fixed descriptor and two independent signatures, empty or one immutable
  exact ciphertext, bounded updates, digest/size, deterministic idempotent
  replay/merge. Contract cannot inspect plaintext or attest AEAD; trusted
  recipient must perform AEAD and original proof verification before any
  user-facing retention review. Expected session is pinned independently at
  readback; not a general replay ledger or automatic retention path.
* Private keys are generated only for synthetic fixtures in a dedicated endpoint
  process and remain there across unrelated Freenet node restarts; no key
  export or persistence. Both synthetic roles live in that process, not
  independent real devices. The two Freenet node processes, node transport
  keys and stores are independent. They receive only signed public metadata
  and ciphertext. Receipt contains synthetic original digest/size for QA only,
  never sent to the nodes.
* Replicated content is encrypted, **not metadata-private**. Peer keys,
  timing, session, ciphertext sizes, network topology and ciphertext digest
  remain observable; recipient private key compromise can decrypt retained
  ciphertext, and immutable replication means no reliable recall/deletion
  after publication. No claim of full forward secrecy or OS-wide encryption
  at rest. Node file KEKs and any future recipient key storage need independent
  security review. No production approval, public peers, real user key/feed,
  auto-keep/place/execute/seed, provider or new mandatory dependency.

## Proof

Run existing exact pinned Rust toolchain with `--locked --offline`, use
`encrypted-capsule-core` for native CLI/library tests and
`encrypted-capsule-contract` for separate WASM build (explicitly enables the pinned Freenet macro's main-contract exports even with default features disabled). Run the operator
`scripts/prove-freenet-encrypted-capsule.sh` with exact binary, CLI and WASM
SHA-256 values, pinned Node, clean exact source commit and a fresh canonical
owner-only proof directory. The wrapper denies network egress except localhost,
uses two independent pinned Freenet nodes, explicit start and bounded polls;
requires actual WASM rejection of corrupted recipient signature and ciphertext,
idempotent replay, recipient availability with sender offline, both-node
restart ciphertext readback, recipient AEAD and original capsule proof each
time, wrong-key and wrong-session rejection, and both local APIs closed.
Separate tests verify fresh nonce/ephemeral key/session, exact approval,
key substitution, authenticated tag corruption even with recomputed digest
and new valid sender signature. All original protocol tests remain intact.

Next: independent endpoint processes and authenticated discovery with pinned
identity/key rotation, an explicit private offer/preview/accept lifecycle,
expiry/quotas/moderation, separate-device controlled tests and an independent
cryptographic review before any production routing.
