# Paradise unified product — Step 2 / Native Canvas

## Boundary and source

The prior Step 1 branch remains intact: exact parent [676f88813ce233ccd9d70e1e36934729d6630683](https://github.com/crudeamericana/sanguine/commit/676f88813ce233ccd9d70e1e36934729d6630683), tree `9d75f3e0888062be2fdca65d66a27e58395b32f8`. Step 2 is isolated on `paradise-unified-step2`; Blood stays at 0.0.23. No new package or external execution is required. The previously verified source and signed formats are retained as the rollback point. This is an implementation candidate, not native acceptance or a release.

Source-level references: [Bleed 50ccc585](https://github.com/R44VC0RP/bleed/commit/50ccc585e198a97da883b6397c4bf065b560a9cc) (stable objects and document/camera/overlay separation, reviewed agent batches and undo); [Myaku 2e8fa070](https://github.com/NathanFlurry/myaku/commit/2e8fa07052d272ab35c534f3f31ec302281c2ceb) (bounded asynchronous scheduling and stale-work discipline only). Neither project, compiler nor runtime is imported or executed. Myaku is unmaintained and Linux x86-64-only; no incompatible compiler transition.

## A. Spatial Canvas

- The packaged primary shell compiles a same-process AppKit presentation adapter, mounts the Canvas content surface into its existing primary window and supervises the unchanged private Node host over bounded anonymous stdio. This is direct view ownership, not unsupported cross-process view embedding. No new authority or second host is introduced. Community and Agent remain supervised child surfaces for their next phase.
- The default route opens the local Canvas without provider login, network, terminal or external agent setup. A separate explicit Blood view remains available; standalone Tools and the legacy launcher build remain fallback paths. Verify actual same-window operation on Apple Silicon before claiming the visual gate.
- View-only camera pan, cursor-anchored zoom (bounded 1–4), Fit, keyboard controls, selection, optional grid snapping/alignment guides; original persisted normalized 0–1000 geometry unchanged. Moving or resizing previews locally; release emits at most one exact revision-bound review, and Escape or changed revision discards transient gesture. Actual rendering uses theme and focus roles, clipping and visible-card culling; no per-pointer host writes.
- Contextual Add/Create menu, private draft/board proposal pickers, immutable installed tools, explicit reviewed placement, undo choices, floating snapshots and signed Community Remix remain. Original reviewed literal selection is shown read-only when no spatial board is active; never auto-migrated.

## B. One bounded action model

`packages/app-framework/board-actions.mjs` is a shared pure validator and plan builder. A batch has 1–16 exact commands, no unknown fields: add an installed app (optional rect), geometry, move to absolute order, up/down, size toggle or remove. Each target has a stable opaque slot ID. Maximum four installed immutable literal objects and existing v2/v3 wire format. New slots minted by the host; immutable package digest/content and active version are rechecked on review/application. No ambient installation, authority, signing, execution or publication.

`canvas-board-review` batch uses an exact observed revision and one complete before/after review. The existing single geometry, legacy restore, import/export and private Remix interfaces remain available. Review is expiring and one-use; its digest binds actor-workflow, kind, exact bytes, immutable installation bindings and current revision. Revision includes the durable history head to prevent an old A→B→A proposal replay. No-op board edits do not write a board or history. Malformed, expired, stale or partially invalid batches fail before board mutation.

## C. Human and agent handoff

The optional existing private draft MCP now offers `paradise.board_proposal` (no workspace access) for an owner-provided Canvas snapshot revision and typed actions. The user explicitly chooses to copy visible inert board fields, chooses where to share them, obtains the canonical proposal JSON from their existing agent, and selects that file locally in Canvas. The host validates exact canonical bytes, revision, action and current installed versions; it never trusts an actor claim in a file. The audit label **proposal** means the unverified selected-file workflow, not a cryptographically identified agent. Approval belongs to the human and same trusted host. The candidate remains inert until approval. Creating a new hosted widget stages and retains it first, optionally reviews its exact placement as a separate deliberate action, and does not pretend a kept tool is already placed.

The native JSON-lines bridge no longer clips review text while returning an approval token. Complete review pane and IPC bounds are enforced; oversized responses offer no ticket rather than silently omit material. Ordinary four-tool portable exports are preserved.

## D. History, recovery and undo

`packages/phase3-host/board-history.mjs` records bounded private v2 journal (last 16 committed transactions, plus one pending reservation) with exact before/after, transaction ID, workflow actor, operation and optional undo target; summary exposes metadata only. Existing canonical v1 history is readable without migration; new reviewed mutation writes v2. Pending recovery distinguishes exact before (abort) and after (finish), otherwise holds ambiguous state without overwriting. Journal writes use guarded atomic, private file and host lease constraints.

One gesture or batch = one entry, not every cursor move. Exact latest undo restores its precise prior bytes; older inverses preserve unrelated later fields/objects/order and fail closed for overlapping changes, intervening affected-field intent, missing objects, ambiguous format/structure, full board or reused undo. Undo itself is reviewed against current revision and audited. No claim of storage restoration beyond this private transaction scope.

## E. Responsiveness

Native gestures own presentation state on the main UI; local mouse movement changes only a bounded dirty overlay/geometry preview, not host I/O. The bridge and UI permit one in-flight action, exact replies on a serialized queue, bounded frame size and timeout; newer board revisions invalidate pending drag. Failed, stale or malformed state cannot authorize replacement.

Blood renderer remains pinned to documented 0.0.23 `View.col_rev`. Memoized literal content invalidates on accepted projection revisions, not status overlays/time ticks; custom map and theme grid remain separately rendered. Unchanged/invalid projections do not erase last-good content; idle auto-refresh is off by default, explicitly opt-in with at most one pending tick. No paused reads or no-op layout writes. No undocumented filesystem watcher/compiler hot reload or new background polling. Native Canvas direct updates follow trusted host responses. No new complex GPU engine, BVH or async runtime; four-object culling suffices at this bound.

## F. Verification and remaining acceptance

Integrated portable run on managed Linux with Node 24.24.0: **377/378** passed, zero skips. The unchanged actual private Unix ACP fixture failed at the sandbox's Unix socket `listen EPERM` before product logic, exactly as in Step 1; no test change, masking or product failure inferred. The single bounded public standard Ubuntu 24.04 proof succeeded on the exact product commit [256cdc26ce4aa2151dbb645483310b83d9dad131](https://github.com/crudeamericana/sanguine/commit/256cdc26ce4aa2151dbb645483310b83d9dad131), tree `eb04ec32df876b9e0cffde04e69a3448319cc8c1`: **378/378 passed, zero failed, cancelled or skipped**. Its real private Unix ACP socket fixture passed (30.95 ms). [Full unchanged-plus-new suite evidence, run 52711870846](https://github.com/crudeamericana/sanguine/actions/runs/52711870846), job 163135857061, Node 24.24.0 in isolated loopback-only namespace, no secrets, retained artifacts or paid runner. The source and test bytes are unchanged since that proof; only evidence text is updated. Independent Python/OpenSSL protocol: **5/5**. Pinned manual verification: 23 files, 181,936 bytes; canonical native themes match. Production staging/closure: 76 JS modules, 82 scanned files, 579,071 bytes (staging inventory, not a DMG size). No actual Swift/Blood compiler or native renderer executed in this Linux environment.

Synthetic local action-planner measurement (not frame/whole-app performance): Node 24.24.0, four objects and eight typed geometry/size operations, nine batches of 10,000 plan+encode iterations (90,000 total), median **0.01384 ms** per plan+encode, slowest batch mean 0.01676 ms; deterministic exact output SHA-256 `ba1c618bde1eb9f14cc05875465051338713f22cef40c5329ea18a49e1fb9591`. No disk, host review, actual input, or GPU rendering included.

The exact Mac proof still must:
1. Compile all Swift wrappers (including hosted Canvas flag) and pinned Blood plus native-language fixtures.
2. Start the actual packaged primary shell on supported Apple Silicon; verify native board snapshot in the same window, route navigation and host cleanup, with separate Blood preview explicit. Test actual mouse pan/zoom, click/drag/resize/selection/snap, keyboard/focus/accessibility, Add/Create, proposal acceptance/cancellation/undo after restart and conflicting edit, original view and detached snapshots.
3. Check modern Sanguine presentation and compact controls at real supported window dimensions, screenshot actual dark/light UI and inspect clipping and interaction. Community/Agent inline views remain separate future proof; no claims of all-pillar single-window completion.
4. Measure real input latency, frame time/drop, responsiveness, startup, memory/idle CPU and package size versus frozen baseline. 60 Hz/16.7ms and supported 120 Hz/8.3ms are targets, **not measured claims**.
5. Run exact native/private package smoke, mount/copy/open with Finder on a clean standard supported Mac account, validate Gatekeeper outcome, no prerequisite downloads/sign-in and persistent local edits. No public release or paid signing.

No production deployment, account sign-in, dependency install or external project execution is part of Step 2.
