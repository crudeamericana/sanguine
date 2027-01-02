# Compact multi-generation signed arrangement history

A new canonical `paradise.signed-board-history.v2` transfer holds one base
literal-creator proof set, optional base unsigned child arrangement recipe,
and an ordered list of exact prior publisher envelopes and board recipes.
The verifier reconstructs original v1 unsigned board proof/remix and legacy
v1 signed-remix bytes exactly, then reconstructs each later compact prefix
before matching its signed descriptor digest, size, title, description,
rights, prior creation ID and proof summary. The current child is unsigned.
The separately approved Community signature wraps the exact child transfer.
There is no recursive untrusted history parsing; only a bounded linear list.
Up to four prior signed arrangements (five publishers including current
signed child), still 64KiB total capsule and existing complete-review bounds.
Every generation may move, resize or remove existing exact source slots.
No reappearance of removed slots, added slots, no-op arrangement, duplicate
signed IDs/artifacts, reordered/unknown history, tampered signature, unsigned
downgrade or hidden known source. Exact original literal creator proof bytes
retain existing finite bounds. Prior legacy capsules stay byte-compatible.

Native review shows each signed arrangement publisher, exact creation,
artifact and capsule digest, each generation's complete arrangement geometry
and original creator mapping, then original tool creator proof detail once.
Explicit private actor-scoped admission remains separate from local publication;
admission imports no identity/feed/trust. A separately approved signed export
can be retained by independent recipients then placed in an empty Canvas.
No live peers/network/automatic signing/install/placement/seed/execute.
Added slots and more than four signed ancestors remain held.
