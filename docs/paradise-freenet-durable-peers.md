# Encrypted durable peer identities and replay state

Increment 34 is **unshipped operator-only** groundwork. It uses a dedicated
owner-only peer-state domain; does not access the person's real vault,
Keychain, existing app, keys/feed, provider, workspace or system settings.

## Storage and authority

* Explicit create/unlock for separately selected sender/recipient roles.
  Existing Paradise vault design reused in a distinct format (`PDPER001`):
  scrypt (N=32768, r=8, p=1, fixed random 16-byte salt), AES-256-GCM
  with fresh 96-bit IV and full 128-bit tag, header authenticated, canonical
  bounded encrypted snapshot. Node/OpenSSL established primitives only.
  No new mandatory dependency. Synthetic passphrase supplied over private
  operator stdin; no argv/env/file/log or network export.
* Persist role-bound Ed25519 private signing key, exact public peer pin,
  current signed challenge/card generation and predecessor, prior X25519
  recipient private keys bound to their exact card, accepted exact encrypted
  capsule params/digest/size and bounded outbound receipts. Never persist raw
  plaintext preview or creator private keys. No private key material in wire
  records, Freenet state or logs. Ciphertext files appear only after exact
  verified sender consent. Old approved content requires exact read and AEAD
  plus original proof revalidation; no automatic retention/placement.
* Every mutation CASes explicit monotonically increasing local revision,
  append-only replay/session IDs, transport byte/message quota, prior
  encryption keys and accepted receipts, nondecreasing observed clock and
  exact current card generation. No silently replaced pin/signing key.
  POSIX canonical owner-only directory (0700), files (0600, single link),
  no-follow, exclusive writer lock, exact inode/metadata checks, bounded
  read/write, fsynced temp and atomic rename plus directory fsync. Ambiguous
  write poisons authority; stale lock or temp is never auto-cleared. No
  fallback plaintext/unverified state.
* Outer wire request ID/byte quota persists **before** any request callback;
  authenticated failure still spends the ID. Inner signed session is
  durably reserved **before** private preview. Pending invitations,
  challenges, reservations and approval handles are never resumed after
  restart; prior spent IDs remain. Recipient records pending exact consent
  before sending, then marks confirmed only on exact sender response;
  unconfirmed receipts are not reopened as accepted. Sender commits exact
  approved outbound receipt before writing separate ciphertext/public
  params fixture. Missing or changed fixture fails closed on reopen; no
  automatic retry or publication.
* Explicit lock closes rendezvous listeners, drops live state/key handles,
  closes owner lock and clears derived key buffers. New process starts
  locked, requires explicit passphrase and exact persisted fingerprint pin;
  same signing key and previously approved recipient encryption generations
  restored only after successfully authenticated revision. JS/OpenSSL
  object memory is not guaranteed securely erased; no claim of protection
  from compromised same-user/OS while unlocked.

## Proof and remaining limits

Two independently keyed endpoint processes and two real pinned Freenet 1.0.0
nodes under localhost-only sandbox. First creation approved/delivered, both
endpoint processes lock and exit; wrong password/pin denied, new PIDs unlock
same revision/key/pin and reject a still-live exact prior invitation. Previously
approved ciphertext decrypts after restart. Rotate exact encryption key, approve
and deliver new multi-author board, lock and restart both endpoint processes
again; both old/new generations revalidate exact original provenance. Both
Freenet nodes also restart, earlier sender-offline replica reads work. All
listeners closed, separate encrypted vault files retained; no real user data.

Actual killed writer regression leaves stale lock and preserves exact bytes;
tamper/wrong pass/role/revision, unresolved temp, file substitution, replay
rollback and interrupted durable admission fail closed. Existing private
rendezvous replay/expiry tests remain.

**Rollback limitation:** AEAD authenticates each revision, it does not stop an
offline attacker restoring an older *valid* encrypted snapshot and its
matching files. No external monotonic counter/hardware Keychain anchor, durable
cross-device consensus or crash-safe recovery UI; stale-lock manual recovery
is deliberately held. Clock rollback only against last durably committed
watermark. No metadata anonymity, revocation of immutable Freenet ciphertext,
forward secrecy or real cross-device testing claim.

Next: independent cryptographic/security review, native explicit fingerprint
and private sharing consent UI, guarded local recovery/key-management UX,
moderation/quotas and separately authorized controlled-device testing. Public
activation remains held.
