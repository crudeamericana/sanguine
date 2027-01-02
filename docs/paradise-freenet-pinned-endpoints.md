# Directed pinned discovery and separate encrypted capsule endpoints

Experimental **unshipped** Paradise increment; prior plaintext and encrypted
capsule WASM contracts, public product routing and persisted workspace unchanged.
No new mandatory dependency.

## Endpoint authority and identity

Two independent Node processes, sender and recipient, on one trusted Mac.
Each generates its own Ed25519 signing key in memory. Only the recipient
generates recipient X25519 keys; sender uses the existing ephemeral X25519
encryption path. Neither exports private keys. The operator explicitly pins
each selected public signing key out of band. This is directed authenticated
discovery, not automatic discovery or verified social identity, and separate
processes under the same user are not a hardened OS trust boundary.

* Sender signs a bounded directed challenge, exact expected recipient actor,
  previous card ID, next generation, issuance and deadline.
* Recipient verifies the sender pin, exact operator-approved challenge ID,
  previous card and next generation, then issues its independently signed
  directed card with exact challenge hash and signed X25519 binding.
* Sender requires explicit approval of the exact card record ID, matching
  challenge, audience, signing pin, previous card and strictly increasing
  generation. New generation must select a distinct encryption key; there
  is no silent signing-identity replacement or automatic trust on first use.
* Challenges/cards and invitations expire after at most 120 seconds,
  with monotonic-observed wall-clock rollback rejection. 16 bounded in-memory
  challenges/generations/sessions/reservations; no unbounded cache or reuse.
  New endpoint process generates new key/pin, requires fresh pairing.
* New sender invitation signs exact card ID, exact existing encrypted offer
  hash/session, recipient audience, issuance and expiry (never beyond card).
  Recipient consumes one exact authenticated session on reservation, even
  if preview fails or cancellation occurs. Private preview authenticates
  AEAD and original provenance before exposing review metadata to the
  synthetic operator; separate exact plaintext-digest approval signs existing
  encrypted contract consent and an independently signed admission receipt
  binding the invitation, params digest and session.
* Sender consumes exact pending invitation before authorization, checks
  current card/expiry, recipient admission signature, exact offer and
  public recipient consent over ciphertext. No new publication after an
  expired or rotated pending invitation via this endpoint path. The proof
  submits the first approved creation before rotating and approving the board.
* Already authorized exact capsules can be read with their original recipient
  key retained in the memory-only accepted session even after rotation.
  There is **no** promise of revoking public immutable ciphertext or deleting
  remote replicas. Expiry protects new endpoint admission, not Freenet's
  immutable state or arbitrary external clients. No persisted replay ledger,
  production key storage, key recovery, network rendezvous or signing identity
  rotation. Explicit re-pairing is required for new signing identity.

## Proof and limitations

Separate synthetic endpoints relay only public signed records, encrypted
preview files and review metadata through owner-only operator IPC. No raw
plaintext or private key in Freenet, files or logs. The two actual Freenet
nodes use pinned binary 1.0.0 and the unchanged encrypted capsule WASM, separate
stores and node transport keys, loopback-only network sandbox. Test the
first creation at generation 1, then explicit approved generation 2 rotation,
stale card/offer and replay rejection, and new multi-author board. A cancelled
preview never obtains contract params. Read previously delivered creation
after rotation and both after full **node** restart while endpoint processes
remain running; revalidate AEAD and original creator proofs on every read.
Wrong recipient key/session, forged consent and altered ciphertext fail.
Exact-clock expiry, tampered receipt, clock rollback and stale approval
regressions are deterministic unit tests, not simulated network expiry.
Owner-only synthetic preview uses local file/IPC rendezvous, not a real
peer discovery service or remote private channel.

Next: isolated cross-device authenticated private offer/preview rendezvous,
durable secure local pins/replay/identity management, clear consent UI,
limits/moderation and independent cryptographic review before any public
activation. No actual public networking or real user identities/creations,
no automatic retention/placement/seed/execute, and no claim of metadata
confidentiality, forward secrecy, recall or separate hardware.
