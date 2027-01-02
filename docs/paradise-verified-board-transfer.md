# Multi-author board transfer: inert proof prerequisite

This increment extends the signed literal creator loop to an all-signed board
without changing v1/v2 signed creation or graph publication contracts.

- The separate canonical `paradise.board-proof.v1` envelope contains the exact
  portable spatial v3 board recipe (implicit old-board geometry resolved exactly), a sorted one-to-one slot → widget digest → creation ID
  map, and a sorted set of original signed literal proof/artifact nodes. It is
  limited to four placements, 16 unique signed nodes, 9 nodes per linear chain,
  16 KiB per signed artifact, 32 KiB exact board recipe and 64 KiB total.
- Every root's complete original v1/v2 capsule is reconstructed and verified.
  Shared ancestors deduplicate by exact authenticated creation ID, never by a
  display name. Every widget digest and exact package bytes, CC0 rights and
  signed prior ID/recipe ancestry are checked; missing, conflicting, duplicated,
  ambiguous, noncanonical, unrelated or cyclic nodes are rejected. Every node
  must be reachable. No unproven original claim is inferred.
- Authoritative private board revision and packages are read at prepare; exact
  retained source proof index is read again at confirmation. No existing
  unsigned export safeguard is bypassed. Unindexed widgets, draft children and
  ambiguous origins are held until a later explicit selection/proof design.
- Native Canvas Share exposes Save verified board; the separate file has no
  publication receipt. Native Preview verified board is read-only and verifies
  full signed provenance, exact literal contents and geometry without importing
  identity, retaining proof, installing, executing, placing, seeding or signing.
  Original board arrangement remains an unsigned local claim; modifying and
  recomputing an unsigned arrangement does not establish sender authenticity.
  The exact transfer digest can be compared out of band.
- Nothing leaves the Mac automatically. Existing v1/v2 files remain unchanged;
  existing generic unsigned export is still held for known signed content.

## Next

Design a strictly reviewed recipient retention/import transaction that preserves
original exact signed receipts in the provenance index before any installation or
placement, including crash recovery/no-downgrade on re-export. Explicit disambiguation
and mixed signed/owned-original boards require a new manifest and authority review.
Only after those gates, design a signed board publication envelope binding exact
arrangement, per-slot attribution, graph visibility, rights, import and replay.
No board publication signature or peer delivery is enabled in this increment.
