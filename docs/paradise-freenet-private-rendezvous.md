# Direct authenticated private rendezvous (operator-only)

Increment 33 replaces the trusted operator relaying signed discovery, offer
and consent records and preview ciphertext files with **direct** communication
between separately keyed sender and recipient processes on the same Mac.
All production app, Freenet contract, existing private creator/recipient
review and persisted workspace boundaries remain unchanged. No new
mandatory dependency.

## Exact transport and lifecycle

* Each endpoint listens only on explicit IPv4 loopback (`127.0.0.1`) using
  a fresh bounded port; the operator pins the independently selected Ed25519
  public key and exact peer port. No DNS, redirect, external listener, public
  nodes or address-based identity trust. No automatic discovery.
* One TCP half-closed stream = one exact canonical UTF-8 signed JSON header
  (16 KiB cap) and optional bounded binary body (64 KiB + 16 byte AEAD tag),
  two big-endian u32 lengths, exact EOF and no trailing bytes. The existing
  Ed25519 canonical signature envelope binds versioned operation, intended
  recipient, exact public data, ciphertext SHA-256 and length, issuance,
  short expiry (10s) and unique nonce. Reply binds exact request record ID,
  audience, result and deadline with the reciprocal pinned signature.
* A new authenticated request spends its replay ID before callback, even if
  the callback denies. Fixed per-process quotas: maximum 64 authenticated
  messages and 1 MiB total authenticated binary bytes, maximum four active
  accepted connections, absolute five-second socket lifetime, no unbounded
  retries/caches, no processing on truncated/oversized/replayed or unpinned
  messages. Invalid requests receive no unauthenticated error content.
  Authenticated application denial is itself correlated and signed.
* Directed challenge and card travel directly; each role separately approves
  exact challenge/card ID locally. Recipient encryption key rotation remains
  monotonic, predecessor/challenge and signing fingerprint pinned. No silent
  signing-key replacement. Prior accepted content remains readable under its
  prior accepted in-memory key.
* Sender creates a signed exact invitation and **AEAD ciphertext** after
  selected synthetic exact content approval; sends both directly to recipient.
  Recipient verifies transport signature, signed invitation and current card,
  reserves once then authenticates/decrypts and verifies original creator
  proofs locally. Only local review metadata goes to the synthetic operator,
  not plaintext over the socket. Recipient approves exact original digest in
  a separate local step; exact contract consent and signed admission receipt
  go directly back to sender. Only verified recipient admission allows the
  operator's separate Freenet submission fixture to be written. Cancellation
  produces no submission files. No automatic workspace retention/placement,
  execution or seeding.
* Actual isolated two-node Freenet test uses unchanged encrypted contract;
  first creation delivered before explicit key rotation, second board under
  new key; old creation remains recoverable after rotation and both node
  restarts. Independent role processes retain keys only in memory. Both
  rendezvous listeners and Freenet APIs are required closed before success.

## Threat model

This is a private **content-encrypted** rendezvous, not TLS/metadata privacy,
forward secrecy, anonymity, remote network discovery, OS-level same-user
isolation, or separate device evidence. Public signed wire metadata (pins,
timing, destination, record hashes, ciphertext size) is observable to local
privileged observers; unauthenticated local denial-of-service remains possible.
No private key export or plaintext content on the wire; recipient review
metadata and proof digests are only synthetic operator-local IPC. No durable
user key store, replay persistence or signing identity rotation. Endpoint
admission expiry cannot revoke or delete immutable Freenet replication.

Exact-clock expiry, replay, wrong pin/audience, malformed/truncated frame,
tampered payload, response mismatch, fixed message/byte quota and application
denial are actual loopback socket regressions where applicable, with deterministic
clock for boundary cases. Next: secure durable pin/replay/key storage and
bounded trusted consent UI, independent cryptographic review, controlled
cross-device networking after explicit authorization. Public network remains
held; prior product runtime closure unaffected.
