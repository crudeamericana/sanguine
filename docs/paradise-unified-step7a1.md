# Paradise Step 7A.1 — authorized Agent streaming contract (unshipped fixture)

## Scope and exact parent

Verified Step 6C readiness product [7fecd5e5](https://github.com/crudeamericana/sanguine/commit/7fecd5e568868b350e1f372b02b8fc856698ef60), 455/455 hosted portable tests and 5/5 independent protocol. Documentation-only parent `e5d1d5ece075f30f56bac7e12e237bc37aece614`. Actual Mac distribution, Finder, gestures, and performance acceptance remain held. Active Blood .23 unchanged. The [Step 7A plan](paradise-unified-step7a-streaming-plan.md) isolates this source-only first slice.

**Implemented:** independently authored pure contract and pull-driven test-only fixture, not a model adapter, not an app route, no package inclusion, no provider/permission changes, no new dependencies. Real user Send remains the sole authorization boundary. This library tests a versioned request shape plus trusted caller-supplied correlation; `approved:true` is not, by itself, proof of real user approval. Future integration must preserve the existing canonical consent and selected-provider path.

## Exact framing

One dedicated byte stream for one authorized text-only fixture turn. UTF-8 strict, one LF-terminated canonical JSON object per frame; limits include the delimiter. Canonical representation uses the exact field order in the encoders and JSON.stringify semantics, no alternate escaping, whitespace, CRLF, BOM, unknown/duplicate fields or malformed UTF-8. The parser re-encodes and requires byte-equivalent representation. Future native encoders must conform rather than relax the duplicate/unknown field checks.

Request (illustrative IDs, not live credentials):

```json
{"kind":"prompt-stream","version":1,"turnId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","epoch":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","text":"Explicit user Send","approved":true,"grants":[]}
```

Frame base, in order: `version,turnId,epoch,seq,kind`. Additional fields in order: `delta` → `text`; `completed` → `bytes,sha256`; `failed` → `code` (closed enum unavailable/invalid-response/deadline). `started` and `cancelled` have no additional fields. IDs are exactly 32 lowercase hex chars each; owner must generate new opaque turn IDs and session epochs in actual lifecycle, not reuse example IDs or trust peer-assigned identities. The receiver independently compares every frame to the exact externally supplied trusted binding. Sequence starts at zero with started, then contiguous deltas, exactly one terminal. No cross-connection global replay store is introduced; the eventual Agent owner must enforce one active turn and fresh identity, and close/revoke an obsolete receiver.

| Bound | Limit |
|---|---|
| Request wire | 12,000 bytes |
| One frame wire | 4,096 bytes |
| One delta | 1,024 UTF-8 bytes |
| Total text | 8,192 UTF-8 bytes, nonblank success |
| Frames | 256 incl. start/terminal |
| Total wire | 256 × 4,096 bytes |
| Deadline | 120,000 ms maximum, monotonic |

## Implemented invariants

- `packages/agent-host/stream-contract.mjs` encodes and validates exact request/frame schema, copies bounded wire bytes and assembles arbitrary fragmented LF frames including split UTF-8 without unbounded retention. Unknown, missing, reordered, duplicate, malformed, stale/foreign or post-terminal bytes poison receiver. Cancellation/deadline/failed output discards candidate bytes. Deadline check is on each input/finish; future transport must actively wake on deadline if idle. No polling or hidden job here.
- Success requires exact accumulated text byte count and SHA-256 supplied by completed terminal **plus clean EOF**; a later frame or even partial suffix before EOF prevents success. Digest binds accumulated bytes, not sender authorization. One finish only; local cancellation wins even over a terminal not yet EOF-certified. Failed/cancelled result has no final text, never commits partial output. Receiver returns inert parsed events, not trusted execution, history or approval. A real UI must mark any partial visible text as incomplete until completion.
- `packages/agent-host/stream-fixture.mjs` validates binding, request and bounded fixture chunks before yielding start; pull-driven async generator waits for consumer's next pull and one cancel-aware fixture hook. An aborted wait yields one cancelled terminal, deadline yields bounded failed terminal, and internal exception details are never emitted. Reject total >8 KiB before assembly. The deterministic gate demonstrates first accepted delta before a deliberately delayed final delta/terminal, and no read-ahead with a sequential consumer. The hook is synthetic/cooperative only; real production transport must bound queue/backpressure and abort underlying adapter, not just stop observing. No actual model inference, no real response-speed claim.
- Existing `DemoBridge` one-response and trusted host/provider paths untouched. New files are omitted from production resource allowlist; no model, token, tool, paid or network request, persistent history or pre-Send inference. The prior 77-module/83-file runtime closure remains unchanged.

## Adversarial proof and next slice

18 net new portable tests: approved Send and empty grants, schema/canonical/duplicate JSON, malformed byte encoding, exact correlation, arbitrary fragmentation, multiple frames, clean EOF, false terminal proofs, terminal trailing data, sequence gap/reorder/replay, all byte/frame budgets, failed/cancelled/locally revoked output, monotonic deadline and clock rollback, deterministic first delta, cancellation during controlled wait, bounded failure and fixture deadline, whitespace-only terminal, and source isolation. Existing real loopback, provider and Unix ACP tests unchanged.

Next 7A.2: separately review Agent-only native/host transport using exact initial contract, one dedicated stream or equally explicit authenticated command-boundary/EOF rule, bounded active-turn cancellation while provider waits, no relaxation of the legacy bridge, and native generation-safe rendering. Start with synthetic transport only; actual opted-in installed local model streaming is a later 7A.3 adapter and real TTFT benchmark. Remote/BYOK/plan/ACP early output and pre-Send prediction remain held; no automatic model downloads. No native release acceptance until Step 6C actual Mac evidence.

## Exact verification checkpoint

Exact product [0a4b27a2](https://github.com/crudeamericana/sanguine/commit/0a4b27a299bde43f6c74f43d433bc11fe4cf2462), tree `eb2a49b2f99eaf262af02ea37d52e55d708cc7a7` matched local tree and all four staged remote blobs. 18/18 new focused cases; local full 472/473 only unchanged Unix socket fixture sandbox listen EPERM. Single [standard Ubuntu proof](https://github.com/crudeamericana/sanguine/actions/runs/52931258622), job 163874395657, passed **473/473**, raw exact source checkout, zero failed/cancelled/skipped; actual Unix ACP transport passed (28.922865 ms), deterministic first-delta/no-read-ahead and timeout cases passed. Independent 5/5 protocol, pinned manual and canonical theme verified; actual production staging remains 77 JS modules / 83 files / 586,592 bytes and explicitly excludes both new streaming modules. No native CI, model service, permission changes, package promotion or merge. Native acceptance remains HOLD. Spatial roadmap carried forward from docs-only [14445a4d](https://github.com/crudeamericana/sanguine/commit/14445a4d1747ec94896c6931347914c9a4851ab5), no BloodSpatial implementation or dependency.
