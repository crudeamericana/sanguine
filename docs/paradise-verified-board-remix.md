# Attributed private board arrangement remix

The existing verified transfer preserves exact signed per-widget origin but does not
claim a signed arrangement. Explicitly select a retained original transfer after
editing its Canvas placement, then review its current revision and all current
slots. Save attributed board remix creates the canonical inert
`paradise.board-remix.v1` wrapper with exact byte strings of the prior and changed
`paradise.board-proof.v1` transfers. Both arrangement claims are unsigned;
creator signatures identify keys, not people. The original source proof is not a
signed endorsement of the change. Ordinary verified-board save clearly states
it does not link an original arrangement.

Only unchanged source slot IDs with identical widget, creation and capsule
digests are accepted; spatial move/resize and removed slots are supported.
An unchanged arrangement, unknown/new slots, conflicting origin, unsupported
nested arrangement source, oversized wrapper or incomplete review is held.
Source and changed arrangement have complete separate canonical proof validation;
no recursive untrusted parser. Original source proofs (including removed slots)
remain intact. Current durable board revision and exact retained/source/child
proofs are rechecked at approval. No placement or store change occurs on save.

Recipients can preview the complete original and changed arrangements, explicitly
keep original signed proof bytes, and separately approve placing only the new
arrangement in an empty Canvas. Existing provenance-first retention, exact
installed-version checks and durable history remain authoritative. No sharing,
signing, seeding, permissions, executable content or network authority is granted.
Old board-proof.v1 bytes and behavior remain unchanged.
Multi-generation arrangement chains, new slots and signed Community board
publication remain intentionally held.
