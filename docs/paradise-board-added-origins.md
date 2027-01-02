# Explicit added signed tool origins

A new signed-arrangement child can include a new slot only after the recipient
selects and confirms its exact retained signed CC0 origin: slot ID, literal
widget digest, creation ID and original capsule digest. Reviewing a new slot
does not install or execute anything. Source and exact current board revision
are checked at selection, full review, and approval. Inherited slot origins
are immutable; historical removed slot IDs cannot reappear. An exact existing
creator can be explicitly reused at a new slot ID. Unverified/ambiguous creator
claims, another retained signed arrangement's slot, no-op, stale or tampered
proof, unsupported rights and missing capsule fail closed. For now there is
one eligible verified origin for each selected new slot; arbitrary ambiguous
origin disambiguation or joining separate arrangement histories is held.

`paradise.signed-board-history.v3` extends the compact flat history by
per-stage exact added-slot mappings and a canonical sorted deduplicated union
of extra signed creator nodes, excluding nodes already in the base. A shared
ancestor is stored once. All earlier v1/v2/v3 artifacts and signed publisher
envelopes are reconstructed byte-for-byte from their exact stage prefix.
Retired slot and creator evidence remain in the union. The existing 4-slot,
16 unique creator node, 4 prior arrangement, 64KiB capsule and complete review
bounds remain. Missing, reordered, duplicate, unrelated or conflicting nodes
are held; no recursive untrusted history parsing. Full review includes exact
original creator proofs plus additional creator/ancestor details and every
arrangement publisher. Previous unsigned and signed formats unchanged.

Explicit actor-scoped admission and separate local publication/signature/export
remain required. A signed recipient can keep exact proofs privately, and
separately review placing the verified current board only in an empty Canvas.
No graph identity import, live network, automatic publication, seeding, tool
execution, system permissions or default runtime changes.
