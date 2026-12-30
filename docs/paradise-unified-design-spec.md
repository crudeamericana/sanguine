# PARADISE — Unified product design and engineering specification
## Written in Blood · Design elevation + native architecture
**Status:** Proposed implementation plan; not yet executed.
**Baseline:** `crudeamericana/sanguine`, `standalone-elevation-complete`, exact head [7baa39f3f0bc1659063b712128cb6d27fc84d151](https://github.com/crudeamericana/sanguine/commit/7baa39f3f0bc1659063b712128cb6d27fc84d151). Verified identical to branch at planning time. Blood 0.0.23 is the current pin. The 330 portable and 5 independent protocol checks are recorded, not newly rerun for this plan. Latest native acceptance/package remain outstanding.

**Current unified sequence:** [Step 1 shell](paradise-unified-step1.md), [Step 2 Native Canvas](paradise-unified-step2.md), [Step 3 Community & Agent](paradise-unified-step3.md), [Step 4 Search](paradise-unified-step4.md). [Step 5 modernization and performance](paradise-unified-step5.md) has isolated latest Blood candidate and measured portable ranking; active pin remains .23 pending native proof. Step 6 self-contained distribution is next; native Apple Silicon acceptance stays held.

## 1. North star

**Modern Apple meets MySpace, written in blood.** Paradise is one native, local-first creative operating environment: as approachable as a great Mac app, expressive like the early social internet, with a personal Canvas that can become almost anything. The three pillars remain **Canvas · Community · Agent**. A person opens Paradise without an account, creates or arranges something, finds other people's work, uses it, remixes it with provenance, and publishes only when they choose. The network is Inseros; Paradise is the experience through which people and agents inhabit it. A familiar social feed contains regular posts and a deliberate Publish type. Nothing should feel like a directory of tools, a dashboard full of AI-generated card clutter, or a mandatory configuration wizard.

**Design maxim:** Apple defines usability, MySpace defines personal freedom, sanguine defines identity. Minimum effort, maximum result. The interface should support enormously different skill levels without forcing advanced controls on beginners.

**Decision:** Refactor the presentation layer and consolidate the shell; rewrite only components that cannot meet the interaction contract. Do not rewrite working identity, storage, authorization, signed provenance, publishing, moderation, network, agent-isolation or recovery mechanisms merely to change appearance. Preserve existing formats and user data.

## 2. Source-grounded starting point

| Existing | Change required |
|---|---|
| Swift launcher in `native/macos/launcher.swift`, three nav areas that open separate native processes/windows | One primary window and consistent route/state management. Keep child processes where they are security boundaries; separate windows only by explicit user choice or genuinely separate contexts. |
| Blood renderer in `native/macos/main.blood` with current .23 projection cards and spatial overview; actual drag/resize uses native Tools bridge | Direct editing in the main Canvas surface, one spatial coordinate system, no separate “open Canvas / open Tools” workflow. Use native pointer adapter if Blood capture is insufficient; no duplicate mutation authority. |
| Literal widget framework `packages/app-framework/protocol.mjs` and `store.mjs` with exact reviewed installs, approved layouts and rollback | Preserve; improve presentation/interaction and extend via separately versioned executable format only after isolation gates. |
| Existing local social feed, Publish, portfolios, profiles, reviewed Remix, audio visitor controls, seeding, moderation | Preserve semantics; consolidate details into contextual drawers, safe previews and direct private Remix route. |
| Agent local host, provider adapters, supervised companion, CLI/Terminal | Keep permissions separate; present one conversation/heartbeat/approval experience; shared typed action definitions. |
| Existing opt-in live projection refresh and signed private/public content | Event-driven trusted projection invalidation where feasible, last-good snapshot on error; developer hot reload is separate from user widget refresh. |
| Previously verified core DMG ~235 MB; current package not verified on Mac | Profile exact package composition, streamline safe optional components, verify Finder install on clean supported Mac. |

## 3. Design system: one vocabulary, not random effects

A design-token contract is the single source of truth consumed by Blood and any temporary Swift surfaces. Color, spacing, typography, radii, surfaces, focus, animation timing and semantic states are versioned; normalize user-authored theme tokens into validated bounded values; safe defaults on errors. Shared UI components reuse this contract.

### Default visual identity
- Signature sanguine: `#8C1D2C`; dark accent `#F0A6B3` for readable accents on dark surfaces. Current source background `#151215`, panel `#211C21`, ink `#FAF6F7`, muted `#BFB4BD`. Use these as the initial palette, then test contrast and real rendering. Sanguine threads through selection, focus, primary actions, current route, icons and brand. Avoid red-on-red low contrast or a wall of saturated crimson.
- Warm dark mode and soft light mode, both native-system respectful. Light background from current source `#FFF8F8`; light ink `#21161A`. Text remains legible across customized themes. Warning/error/success colors must be distinguishable independently of brand.
- Native system typography: clear 28–32pt page heading, 18–20pt card title, 13–15pt primary reading and 12–13pt metadata where legible. Use modest semibold weights, balanced text, line clamps only where expansions preserve content. No repetitive marketing-style eyebrows, all-caps headings or filler.
- Spacing tokens propose 4/8/12/16/24/32; use deliberate whitespace, dense where useful, responsive container widths for text. Prefer quiet hairlines and subtle elevation; rounded geometry consistent with macOS without turning every button into an oversized pill.
- Use backdrop blur/translucency selectively for floating chrome and context menus if native and performant, not every panel. A scrim only for modal focus or legible text over profile artwork. Dot grid optional on Canvas; profile design may use richer custom texture/layers. No gratuitous mesh gradients or decorative AI gloss by default.
- One consistent component set: sidebar/tab, toolbar, command palette, list/feed row, canvas card, segmented control, combobox, chip, badge, kebab menu, popover, drawer, sheet, toast, banner, empty state, skeleton only when real loading delays warrant, focus ring and inline validation.
- Motion: 150ms crossfades for content swaps; approximately 200ms ease-out overlays; small bounded springs for drag/resize settling only. Reduce motion means no necessary information lost, no continuous decorative loops. Idle/hidden animations stop. No parallax, marquee or stagger unless an intentional user-created experience.

### Main shell
One primary macOS window. Native system window chrome, keyboard and accessibility semantics. Minimal primary navigation **Canvas / Community / Agent** stays in the same location; retain last selected item and scroll/zoom per surface. One hotkey for search, contextual back/forward and settings. Secondary actions are disclosed inside the appropriate pillar, nowhere else. Settings are a contextual panel; developer tools are a separate explicitly enabled workspace, not another primary navigation tab.

A single trusted shell/router owns route state, revision cursors, child lifecycle, scene selection and focus. Define a stable view contract specifying route key, selected opaque item ID, source revision, pending state, capabilities and navigation intent. Blood owns the expressive rendered views. AppKit owns window lifecycle, native input/accessibility and OS integrations that Blood does not yet reliably expose. Maintain separately isolated background processes; one primary window does not mean one privileged process. Where current Blood cannot safely embed a renderer or expose accessibility, prove the smallest host adapter and use an explicit fallback while implementing the same navigation contract; no unsupported native API calls guessed at.

Default launch goes straight to the person's Canvas. No initial choice dialog, mandatory AI login, or mandatory network setup. First action is create/add; opt-in starter layout is available in one click.

### Canvas: the home
- The primary canvas is full-bleed with minimal persistent controls, optional dot grid, and optional starter bento arrangement. New users see “Make it yours” with a single Add/Create action and a useful starter option. Their blank canvas is intentional, not dead space.
- A board has stable widget IDs and canonical bounded normalized geometry; one host-owned revision. Direct drag/resize/pan/zoom, keyboard nudges and visible drop targets. In v1, no claim of unrestricted infinite executable workspace; keep exact bounded format and zoom transform.
- Add via compact popover, template selection, Agent draft or Community Remix. Draft first, preview in place, explicit reviewed promotion to active Canvas. Reorder, resize, remove and undo are reversible; remember selection and prior state. Dragging previews locally without committing; pointer-up/review writes via existing CAS boundary. Do not prompt for every intermediate cursor move.
- Floating snapshots are explicitly detached views of the same canonical revision; never duplicate authority, trigger hidden polling or fork unseen state. A live child, if later enabled, requires its own capability/lifecycle controls.
- Canvas chrome stays quiet; users may create expressive custom layouts without modifying trusted controls.

### Community: the social heart
- One mixed chronological familiar feed. People and their creations, not a marketplace or a grid of AI categories. Responsive centered reading lane; artwork/media may be full-bleed inside posts. Optional creator portfolio may use masonry; the main feed retains normal social reading rhythm.
- Publish is one post type. Clear attribution, content type, version and real download/seed/review status; likes secondary. The post is interactive only within its permitted preview type. Untrusted code never auto-executes.
- Click a creation: contextual detail drawer or overlay, preserve feed scroll; show provenance, creator, use/download/Remix, permissions and actual review state. Deeper version history or exact source one click away. A shared-element transition is optional only if native and accessible.
- Remix navigates directly to private Canvas draft with source provenance; stays private until explicit Publish. Download and seed remain separate. Playback works offline from downloaded local items; visitor-controlled profile audio remains opt-in, no forced autoplay.
- Profiles are personal MySpace-style expressive spaces: backgrounds/graffiti/ASCII, colors, permitted animation, cosmetic badges, portfolios. Core navigation, identity, controls and safety chrome remain consistent regardless of themes. Reuse existing signed profile model and declared formats. Rich 3D spaces remain a separate executable-runtime capability, not a beta claim.

### Agent: present without intrusion
- Optional compact companion shows truthful heartbeat and current task. Click opens one conversation/approval panel; hide/pin and reduced-motion retained. Cosmetics and verified achievements never grant permissions.
- Connect AI optionally (official BYOS/BYOK or local, then provider-specific setup). No provider credentials or subscription scraping, background inference at first launch, default large model downloads or card required for account-free baseline.
- Contextual agent tools operate on currently selected Canvas or creation by explicit scope. Show task progress, exact approval/confirmation when needed, and result with actionable undo where applicable.
- Developer terminal is a human-owned terminal; agent-controlled shell remains separate and scoped. Existing optional advanced tooling remains discoverable through palette or Settings, not home screen clutter.

## 4. Search and shared actions (Switchblade-inspired)

**Paradise Search** (`Cmd+K`) is one local, high-speed command palette across Canvas widgets, content, people, recent creations, tools and agent actions. It first indexes only objects the active local identity is permitted to see; stable IDs, bounded record count, normalized text and exact visibility/revocation filtering happen before returning hits. No network by default. Optional remote discovery is explicit and scoped.

Ranking: exact name/prefix first, relevant substring/fuzzy match second, recent/frequently used as modest tiebreakers. Bound search query length, candidates and result count (initial proposal max 25 displayed and 200 ranked), cancel obsolete queries and maintain responsiveness. Persist only allowed local metadata and preferences; private hit data never leaks into the public Index. Reindex by trusted event/revision, not every keystroke or recurring full scans. On lock/logout/revocation clear affected caches.

Search result shape: `id, kind, title, context, visibleRevision, allowedActionIDs`. Shared typed action registry:
- Each action specifies argument schema, scope, discoverability, whether read-only, current authorization/approval requirements and exact expected revision. Central service dispatches UI, CLI and agent routes through existing trusted mutation boundary.
- Navigation/Open and authorized preview are not write authority. Searching never authorizes action execution. Delete, install, publish, send, seed, provider calls, terminal commands and cross-identity changes keep the required explicit gates.
- For reversible local draft edits, allow immediate visual preview and rollback. Do **not** show signed publication, installation, permissions granted, sent communications or payment as completed before trusted commit and confirmation. Use a pending indication and idempotent receipts.
- Command palette keyboard navigation, Enter to choose, Escape to close, focus restoration, mouse and keyboard parity. Empty and no-results behavior deliberate.

## 5. Blood and native engineering

### Toolchain migration
Switchblade v0.1.0 uses checksum-pinned Blood 0.0.26, which is materially newer than Paradise's .23 and has breaking language/UI/capability changes. Do not blindly change version. Freeze exact .23 baseline and verify on actual supported Apple Silicon. In a separate migration branch:
1. Pin compiler/stdlib and verify official hashes against release; update generated lock/manual/capability manifests only from pinned upstream.
2. Port syntax and documented UI changes minimally. No authority/data-format migration implied. Keep compatibility fixture for old signed records and layouts; reject malformed variants.
3. Build/check/lint/render all native wrappers; run prior focused portable regressions, exact UI acceptance and DMG. Measure .23 versus .26 on same hardware and fixtures.
4. Promote migration only if no functional/security/accessibility regression, and document rollback to .23. If .26 blocks key interaction or regression, stay .23 pending repair while continuing independent design-token and trusted-protocol work.

### Rendering and resource discipline
Study Switchblade's GPU renderer, cached text measurement, reused buffers, frame fences, stable keyed layout and headless deterministic simulation. Adopt techniques only if verified on our implementation; do not copy or link unnecessary libraries. Use retained keyed UI state where supported, skip render if trusted projection and interaction state are unchanged, bound/cancel asynchronous work, release hidden-window resources, reuse immutable graphics/text caches, ensure font scaling/theme revisions invalidate caches correctly. Memory/resource ownership and in-flight GPU lifetime are explicit. Event-driven state refresh replaces avoidable polls, with bounded coalescing and last-good view on failures; no continuous background refresh, no feature or access weakening.

Performance acceptance targets (goals, not achieved claims; record model, OS, thermal/memory conditions and exact SHA):
- Open into interactive offline Canvas from cold, goal <=2s p95 on the reference supported Mac; warm activation <=200ms p95.
- 60Hz baseline with <=16.7ms p95 frame workload during sustained ordinary gestures, 120Hz <=8.3ms where device and native renderer support it. Test separately from physical refresh; record dropped frames, input latency (goal <=50ms p95), responsiveness under load.
- Palette first useful results <=50ms p95 for representative bounded 10k local items; cancel stale searches; verify restricted hits never appear.
- Empty idle UI no recurring app-level polling; target near-zero idle CPU, verify hidden windows have no rendering timers.
- Track resident memory, startup allocations, package size and refresh performance; compare same-workload median/p95 against baseline. No unexplained >10% regressions on established workload budgets; investigation required, not a blind waiver. Avoid synthetic claims of overall speed based on one workload.

## 6. Packaging: no setup maze

Measure exact application components and compressed DMG contribution separately. Preserve offline account-free core: no dependency installers, network access or external provider required for use. Existing Node/Python/Freenet and pinned compiler bundles must have a reason to ship; separate genuinely optional developer/runtime components only if a user can explicitly obtain them safely and all baseline workflows continue offline. No dynamic unsigned plugin download, no automatic updates unless a separately verified distribution channel exists. Avoid introducing a large new engine.

Build a conventional single-app DMG with an Applications shortcut, declare verified minimum macOS and arm64 support, use private ad-hoc signed beta and record actual Gatekeeper outcome (may block by default). No paid signing enrollment or public release assumed. Verify file hashes and signature, mount/copy/launch with Finder on a clean standard account on a supported Apple Silicon Mac. Verify no developer tools or provider login needed to get to Canvas, create/edit persistently, quit/reopen, upgrade/reinstall safely, and optional capabilities remain optional. Test rollback/data survival. Code signing and notarization for public distribution are separate.

## 7. Optional developer hot reload

Preserve current reviewed literal-widget live refresh. Switchblade documents dev-only hot reload via state ABI and last-good generation; pinned .26 does not contain its experimental watch command. Start with isolated development rebuild/restart plus validated snapshot/restore, no hot library swap required. Only explore resident ABI-safe swap with a compatible pinned compiler in an isolated developer process. Compile off UI thread, bound logs/process/time, recover from failed build, restart on incompatible state and validate schema before restore. Product never executes a changed untrusted file just because it appeared. Community artifacts cannot activate dev reload; no release-build injection. No dependence on experimental tooling to ship baseline beta.

## 8. Optional executable creations: the next frontier, not a hidden beta security regression

Switchblade's MIT bwasm and versioned plugin ABI are excellent research references, but upstream documents main-loop execution and planned untrusted-plugin worker/fuzzing. Do not adopt it wholesale or treat it as hostile-code secure. Evaluation compares bwasm against mature WASM runtimes and actual macOS isolation primitives, using measured size/throughput and security criteria. Hands-off during baseline.

Propose separately versioned signed artifact manifest: `formatVersion, contentDigest, author, entrypoint, runtimeABI, resourceLimits, capabilityRequests, provenance`. Literal widgets remain the simple default with unchanged signed representation. New runtime is optional and dedicated to a single scoped instance; use an actual OS isolation boundary or otherwise demonstrably enforce permissions, not just a subprocess pretending to be a sandbox. No ambient filesystem, credentials, shell, network, clipboard or user identity keys. Host-mediated per-creation storage/UI and a narrow typed message protocol; read and write permission explicitly granted before use. Enforce fuel/instruction/time, memory, render-output/message size, process count and storage budgets. Kill/cancel, revocation and crash cleanup verified; deny by default. No arbitrary native libraries, code execution on feed view, or self-modifying trusted UI.

Acceptance before third-party enablement: parser/manifest fuzzing; malicious WASM corpus; interpreter/host escape attempts; runaway timeout/memory and resource exhaustion tests; concurrent/revoked approvals; path/symlink and private-state isolation; deterministic output replay; signed immutable reviewed exact bytes; clean teardown recovery; no regressions on literal formats. Until proven, offer safe static/literal preview and download only. A benign internal prototype may be independently tested, never described as support for arbitrary untrusted code or 3D worlds. Later stage can add broader UI/game/3D capabilities through versioned ABI.

## 9. Implementation sequence (dependencies and deliverables)

| Phase | Work | Exit gate |
|---|---|---|
| 0. Baseline recovery | Freeze 7baa39f; actual Blood .23 + Swift compilation; reproduce current intended UI workflows, record screenshots (dark/light, Canvas/Community/Agent), CPU/memory/startup/frame data and clean private DMG proof | Exact baseline known; native bugs fixed in isolated branch; no fake screenshot or retained package claim |
| 1. Foundation | Consolidated design tokens/components, stable route/view/action contracts, focus/accessibility, Blood .26 upgrade isolated from stable rollback. Prototype genuine one-window embedding/hosting and pointer surface | Shared contract fixtures, native proof, no authority/data change, current .23 rollback remains deployable |
| 2. Product shell + Canvas | Build one primary shell; primary navigation; direct spatial edit and preview, add/create flow, persistence and undo; progressive secondary tools | Fresh account opens Canvas; keyboard and mouse parity, no launch maze; close/reopen/rollback/no duplication; visual acceptance across window widths |
| 3. Community + Agent + Search | Cohesive feed, profile identity, Remix detail panel, Publish and optional seeding; compact heartbeat + approval overlay; universal search with scoped typed actions | Full Create → Publish → Discover → Use → Remix path and agent approval; access, attribution, moderation, revocation, rollback intact; palette speed and private-result isolation |
| 4. Native performance and distribution | Rendering optimization with measured baselines, event-driven refresh, idle cleanup, package component review, clean Finder DMG install | Verify all perf budgets or explicitly document measured gap and fix, screenshots, no required downloads/configuration; supported Mac package in private handoff |
| 5. Developer hot reload | Isolated rebuild/restart and state restoration; optional compatible resident swap | Failure recovery, ABI migration, no unwanted authority/production injection |
| 6. Executable creation prototype | Evaluate runtimes; isolated manifest/ABI/host; adversarial gates before any third-party rollout | No execution of external artifacts before proof; release separately and opt-in |

**Parallel work:** Phase 0 and 1 portable research/design contracts can proceed independently. Phase 2 begins after native shell prototype is proved; Community and Agent/search work can be developed against the same frozen contracts. Phase 4 profiling runs at every merge. Optional Phase 5/6 can be studied in parallel but must not block baseline beta or destabilize the core. Assign each lane an isolated branch/worktree with clear owned files, integrate through reviewed commits, preserve exact rollback SHA; no repeated broad CI, expensive runners, public deployments, paid accounts or production changes. Run targeted portable regression as each lane lands and one integrated native acceptance after all merges. User-directed actual Mac access is the native gate; Linux is not a substitute.

## 10. Final acceptance: no “looks good” without proof

- **SME pass:** correct user journeys, honest labels/status, no hidden setup, permissions and ownership preserved, no forced provider or seeding.
- **SWE pass:** exact revisions/CAS, recovery, idempotency, stale-response handling, signed format verification, bounded inputs and process lifecycle, isolation, no duplicate mutation path.
- **Product pass:** one opening experience; three pillars; search; no extra primary tabs; novice creation and expert workflow both understandable.
- **Design pass:** capture actual screens on native Mac, visually inspect spacing, typographic hierarchy, Sanguine accents, dark/light, minimum width/full-screen and focus, empty/error/loading states, crossfade/gesture behavior and reduced motion. Compare screenshots against intentionally designed target, not just tests. No fake screenshots.
- Native interaction suite covers cold launch, Canvas create/drag/resize/keyboard/undo/reopen, Community browsing/creator/profile/artwork/reduced motion, Publish/Remix with provenance and moderation, download vs seed, Agent connect/lock/revocation and actual heartbeat, palette role isolation and actions, local-first network-off usage, detached views and terminal lifecycle.
- Adversarial suite checks malformed projection/media/layout, unauthorized or stale approval, identity lock, crossed session, stale cache, imported artifact attack, quota/bounds, failed IPC, corrupted replacement, private local data protection, rollback, and no unexpected network/paid side effects.
- Record exact tested SHA, supported macOS/hardware, visual captures, tests and held results, benchmark workloads, package size/hash, and actual Finder/Gatekeeper outcome. No release-ready claim without proof.

## 11. Reference provenance
- [Isaac's design vocabulary post](https://x.com/isaacdsign/status/2136887219574939948): exact post retrieved, seven categories of concrete design terms. Used to define design acceptance vocabulary, not a literal clone or checklist of every effect.
- [Anomaly Switchblade release v0.1.0](https://github.com/anomalyco/switchblade/releases/tag/v0.1.0), MIT, [exact source commit 277341a71b9df3151099dd52414199b90698198a](https://github.com/anomalyco/switchblade/tree/277341a71b9df3151099dd52414199b90698198a): study rather than make app dependency.
- [Switchblade ranker](https://github.com/anomalyco/switchblade/blob/277341a71b9df3151099dd52414199b90698198a/src/search/results_rank.blood), [Metal renderer](https://github.com/anomalyco/switchblade/blob/277341a71b9df3151099dd52414199b90698198a/libs/ui/mac/metal_mac.m), [hot reload](https://github.com/anomalyco/switchblade/blob/277341a71b9df3151099dd52414199b90698198a/docs/hot-reload.md), [plugin security](https://github.com/anomalyco/switchblade/blob/277341a71b9df3151099dd52414199b90698198a/docs/PLUGINS.md), [simulation](https://github.com/anomalyco/switchblade/blob/277341a71b9df3151099dd52414199b90698198a/docs/SIMULATION.md), [packaging](https://github.com/anomalyco/switchblade/blob/277341a71b9df3151099dd52414199b90698198a/.github/release/sign-macos.sh).
- [Blood v0.0.26](https://github.com/anomalyco/blood/releases/tag/v0.0.26) official migration reference; .23 remains pinned until evidence supports upgrade.
- [Paradise elevation report](https://github.com/crudeamericana/sanguine/blob/7baa39f3f0bc1659063b712128cb6d27fc84d151/docs/paradise-elevation-completion.md) and [pre-Mac audit](https://github.com/crudeamericana/sanguine/blob/7baa39f3f0bc1659063b712128cb6d27fc84d151/docs/pre-mac-final-audit.md).
- [Paradise current launcher](https://github.com/crudeamericana/sanguine/blob/7baa39f3f0bc1659063b712128cb6d27fc84d151/native/macos/launcher.swift) and [Blood Canvas](https://github.com/crudeamericana/sanguine/blob/7baa39f3f0bc1659063b712128cb6d27fc84d151/native/macos/main.blood).

**Bottom line:** Preserve the foundation. Build Paradise's interface as a real coherent product, with a direct manipulation Canvas and a social heart. Use Anomaly's engineering techniques to make it fast and lean, Isaac's vocabulary to make design decisions testable, and the explicit Mac/host security gates to keep it honest. Do not make complexity a prerequisite for delight.
