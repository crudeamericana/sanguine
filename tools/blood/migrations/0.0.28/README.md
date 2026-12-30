# Blood 0.0.28 isolated candidate (Step 5)

**Not the active release pin.** Paradise keeps the verified 0.0.23 production package, its manual and all trusted services unchanged. The candidate package manifests and compiler-generated lock are a separately prepared alternative. Promote only after Apple Silicon native compilation, real interaction, performance and self-contained installer acceptance. Do not use upstream unaudited crypto/TLS. Promotion also requires a separately reviewed versioned widget package provenance contract: the existing package-widget.mjs and verifier intentionally identify 0.0.23. This candidate never packages new compiler output under the old toolchain label; it does not migrate release manifests, pinned manual, or installer toolchain closure.

- Official immutable release: https://github.com/anomalyco/blood/releases/tag/v0.0.28, source commit c3b7430d145ebedb7248e0b92a86780d14c8c211. Published archive digests and observed Linux executable digest are recorded in manifest.json.
- The verified Linux archive was 149,681,457 bytes; version executed in a loopback-only namespace and a fresh credential-free HOME: `blood 0.0.28 (#de7e0ab5, store vintage #b6a0044a)`.
- Upstream upgrade preview from .23 produced only the toolchain pin and manual notes for the IoKind.NotPermitted split and Msg:Storable on View.col_rev. The existing deliberate non-file rejection is not a syscall EPERM classifier; no change was required. The actual .28 checker accepted the source (including optimized renderer). The official Git revision was pinned and pkg update regenerated 10 exact verified package locks (UI's required first-party color, gpu, motion transitives are new; no new direct dependency). Literal widget .28 pin also prepared. Experimental HeroUI preview is outside this candidate.
- Linux `blood check` native package passed; lint exit 0 with unused_fails/unmarked_copy advice only; VM: 13/15 executed and passed, 2 host-effect tests refused, not skipped/passed; native engine refused because system clang unavailable. Literal widget check and 2/2 VM tests passed. These are real compiler source checks, not native Mac rendering proof.

## Repeatable verification

From repository root:

```sh
node tools/blood/migrations/0.0.28/prepare.mjs --verify
node tools/blood/migrations/0.0.28/prepare.mjs /absolute/new/candidate-path
BLOOD_ARCHIVE=/absolute/blood-0.0.28-linux-x86_64.tar.gz bash tools/blood/migrations/0.0.28/prove-candidate.sh --source-check
BLOOD_ARCHIVE=/absolute/blood-0.0.28-macos-arm64.tar.gz bash tools/blood/migrations/0.0.28/prove-candidate.sh --native
```

Use --native on a Linux x86_64 host with clang as an additional genuine native-engine fixture gate. --vm-diagnostic executes all native-package VM fixtures and fails if a fixture refuses; never treat a partial result as full coverage. Each proof validates archive SHA, exact input/overlay bytes and the generated lock before executing only copied first-party fixtures with network denied. Native GUI, AppKit integration, visual/performance acceptance, and DMG/Finder verification remain additional decisive Mac gates.
