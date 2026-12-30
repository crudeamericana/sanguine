# Paradise unified product — Step 5 / Blood modernization and performance

## Scope and rollback

Exact Step 4 parent [85edbf87](https://github.com/crudeamericana/sanguine/commit/85edbf879c91d6038e0b6c89dcc9f66ee54dba2c), tested product [710bcdda](https://github.com/crudeamericana/sanguine/commit/710bcdda01094fa6ebde79b2f1411cbacb4591c2), 428/428 portable tests and 5/5 protocol. The parent tree remains immutable and the existing Blood 0.0.23 active build pin is preserved pending an Apple Silicon acceptance run. The migration work is isolated from the normal package; no persistent format, trusted host permission, signed data, provider authority or dependency change in the active product.

Official upstream [Blood v0.0.28](https://github.com/anomalyco/blood/releases/tag/v0.0.28) is the latest release observed 30 December 2026, exact source commit `c3b7430d145ebedb7248e0b92a86780d14c8c211`. Its new smooth discrete scrolling and compiler/store changes are interesting, but their real Paradise impact is not yet measured. Upstream explicitly identifies this language as early pre-alpha and its cryptography/TLS as unaudited. Those components are **not** substituted for Paradise's mature trusted Rust/Node/platform foundations.

## Optimization implementation

- Portable ranking validates the same bounded snapshot and exact actor/revision coverage, normalizes title once per entry, evaluates context only when stronger matching paths fail, and precomputes UTF-8 sort keys once per matching row. Exact duplicates, malformed entries, stale or foreign scopes, and revocation remain fail-closed. No index, persistent caching, dependency or new authority.
- Native Swift palette performs one normalized title pass per candidate and avoids rebuilding result rows when the entire visible snapshot result is byte-exact unchanged. It still reranks against the live snapshot on every query and at selection; exact current row and route checks remain. This is source-level optimization, not measured native frame or latency proof.
- Blood renderer reuses per-draw panel styles within each visible group. Four-card board plus status uses four interning calls rather than twenty; legacy pair uses four rather than eight. The hidden legacy projection is still refreshed in memory but its revision does not invalidate the currently accepted board's visible cards. Board exit advances revision and shows current legacy content. Theme, stable keys, bounds, permission and last-good behavior unchanged. Operation counts, not wall-clock measurements.
- Independent review checked read-borrow and frame-local style reuse against the pinned manual, exact byte ordering and permission/revision integrity, and ran 16/16 focused portable checks.

## Measured portable search improvement

Node 24.24.0 / Linux x64 in the same process, frozen synthetic 200-row visible snapshot; 100 warmups, seven rounds of 300 calls each per version/query, alternating execution order. `node tools/paradise-search-benchmark.mjs /absolute/path/to/Step4/packages/phase3-host/paradise-search.mjs` repeats measurements, prints raw timing samples and proves baseline equivalence. The benchmark ran 91 baseline differential rank/resolve comparisons (including Unicode, duplicates, malformed inputs and revoked scopes). Output SHA-256 identical: `640e8fbf6aa331496ca778915b887734f3d1ec4c5e34970345b23c53fe9a1229`.

| Workload | Before median | After median | Speedup |
| --- | ---: | ---: | ---: |
| Dense title matches | 1.489 ms | 0.642 ms | 2.32× |
| Empty query | 1.900 ms | 0.970 ms | 1.96× |
| Context matches | 2.567 ms | 1.534 ms | 1.67× |
| No matches | 0.912 ms | 0.800 ms | 1.14× |

Benchmark samples include shared-host load noise. These are portable pure ranker timings only; neither native Swift palette timings nor whole-app speedup has been measured.

## Isolated modern compiler candidate

[Candidate manifest, exact package lock and reproducible preparation/proof](../tools/blood/migrations/0.0.28/README.md). Official Linux x86-64 archive SHA-256 `6722f48ec0407017595c0539682077132385607710f1657e3766884a6483365b` matched all 149,681,457 downloaded bytes. Extracted compiler executable SHA-256 `988ce52183d0709b86602a9cc49d8a83282b25a636c196c384806868568cba10`; actual isolated execution reports `blood 0.0.28 (#de7e0ab5, store vintage #b6a0044a)`. macOS arm64 archive digest is pinned but not observed locally.

The official migration preview from .23 identified toolchain pin and manual notes for the IO-denial classification and Storable bound. The existing code passes the **actual .28 checker** without semantic rewrites: a deliberate non-file rejection is not a syscall EPERM classification, and the current message type satisfies the bound. Compiler-generated lock pins the official .28 UI commit and exact ten-package closure (three required first-party transitives: color, gpu, motion; no new direct dependency). Candidate overlays only pin/revision/package metadata and exact lock; source-bound preparation rejects stale inputs, changed overlays or an existing destination. Active .23 pin, manual, package labels and signed provenance stay unchanged.

Final exact delivered source-check harness exited 0 on a clean re-prepare and verified archive/10 dependency fetch, lock comparison, compiler execution and network-denied checks. Actual source results from Linux: full optimized Blood native package check and lint exit 0 (two advisory lints); widget check and 2/2 VM tests pass. Main package VM ran 13/15 tests successfully; two host-effect cases refused VM execution, and the native engine needs clang unavailable in the local environment. Do not count refused tests as pass. `prove-candidate.sh --source-check` checks source and widget VM; `--native` is an additional genuine engine gate. It verifies exact official archive, copies and verifies source bytes, fetches pinned dependencies in credential-free HOME, then denies network during tests. The isolated candidate is not staged into the production resource package. Full native AppKit integration, actual Mac visual/gesture/performance evidence and installer acceptance still required before promotion. Any widget produced under .28 must have reviewed correct toolchain provenance, never be mislabeled as .23.

## Integrated verification

Exact integrated product local full regression: 433/434 passed, zero skips/cancellations, sole unchanged private Unix ACP fixture unable to bind in the managed sandbox (`listen EPERM`). Both isolated-migration preparation tests passed. Pinned 23-file manual, canonical theme, independent Python protocol 5/5 and production resource closure 77 JS modules / 83 files / 586,592 bytes passed. No new runtime dependencies. Exact [product checkpoint d47add30](https://github.com/crudeamericana/sanguine/commit/d47add30a0559345e6d9b13c0abe708f03867aab), tree `558fc71ba1147301eaa8ccecfcbb189d36eede56` matches local tested source and all 19 staged blobs. One bounded [standard hosted proof](https://github.com/crudeamericana/sanguine/actions/runs/52841440230) tests exact product checkout and the unchanged real Unix ACP fixture, plus isolated engine proof; separate native candidate proof is distinct from portable suite. Do not conflate a hosted engine check with Mac Finder acceptance.

At 21:21 UTC on 30 Dec the single exact hosted run was still queued for both jobs (Ubuntu job 163575851112, macOS job 163575851507), no runner steps or logs available. Full portable 434/434 and native engine/Mac proof therefore **not yet established**; no repeat or masked fixture. Six net new portable tests versus Step 4. Four focused work lanes including independent review, one shared integration owner. No new direct/active dependency, active compiler promotion, merge, deployment or public binary. Next prepare distribution on the known .23 candidate while preserving the isolated .28 promotion gate.
