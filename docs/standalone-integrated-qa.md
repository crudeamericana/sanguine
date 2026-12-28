# Standalone integrated QA (Product 5)

Baseline `03ebc1e945ec91a72ec6c2a98351a8a57599ccd8` (standalone terminal/CLI). This is an isolated candidate, not a release.

## Exact local results

- Node 24.24.0, FFmpeg 7.1.6, Linux disposable checkout, 64 test files, 231 actual tests: 230 pass, one blocked at `packages/agent-host/connections.test.mjs:37` by sandbox `listen EPERM` on a private Unix fixture socket. No assertion changed; no alternate path around the local restriction. Previous actual transport test passed on an older source ref; not a substitute for this candidate.
- Fixed two concrete native terminal review issues: bounded main-thread PTY polling and streaming ANSI/OSC state across chunk boundaries. Native compilation/self-test/PTY still pending.
- Fixed CLI interruption, EOF and 120s consent timeout to close the actual workspace lease, with no mutation after abort. Actual targeted post-fix Node tests: 8/8 including real owner files, signal/timeout/EOF, lease reopen and subprocess/approved projection.
- Updated native Blood smoke to exercise reviewed synthetic widget and theme refresh, last-good preservation and exact restoration in the same scene. Native smoke pending, not counted in Node pass.
- Existing immutable app/store, personal vault, signed social/Publish, separate rights-approved media, local agent provider/MCP protocol, gateway and CLI tests were included in full local suite. Actual browser UI, rusty Freenet network, live provider and native Mac are separate acceptance gates.

## Actual integrated result

**232/232 PASS, 0 failed/skipped/cancelled** on exact integrated source `2231e08570ae284f50c860f0cd3ca6b4aa111f7e`, public standard Linux [run 52198471016](https://github.com/crudeamericana/sanguine/actions/runs/52198471016), job 161414470746. Node 24.24.0, official distro FFmpeg 6.1.1, no external network in tests, no artifacts. Actual Unix ACP and CLI interrupt/timeout/EOF lease cleanup passed. Final packaging-only follow-up removes QA native-smoke/first-widget executables and legacy browser proof script from installed bundle; uses reviewed external proof binaries for synthetic acceptance. Two actual packaging policy assertions pass locally and shell syntax passes. This does not substitute for an actual Mac package build or assert exact compressed size. Optional bundled first-party sample and expressly labeled demo material are distinct from test-only executables; their owner beta UX still requires actual verification.

## Exact verification route

The completed standard free public Ubuntu job on this branch's first workflow change verified exact checked-out SHA, pinned Node, reviewed fixture encoder, and all 64 portable test files in a loopback-only namespace without provider credentials. No artifacts/cache, paid runner, public release or production data. See [GitHub standard runner billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions). No blind retry. Future docs changes don't trigger this one-off path.

The separate workflow `.github/workflows/standalone-native-qa.yml` only triggers on a deliberately chosen `standalone-native-qa` branch, not this candidate. No Mac run initiated: past native jobs canceled before steps, and present Linux environment lacks Mac SDK. Before owner's completed beta handoff: independently confirmed authorized Apple Silicon capacity; exact source native compile, signed mounted DMG, actual account-free first launch, Blood same-scene refresh and terminal/PTY/CLI, Keychain fixture and safe failure, user-controlled local agent draft review/install/reopen, verified core offline/manual, no automatic account or runtime, explicit network start, data retention/reinstall, component and compressed package measurements. No actual provider sign-in or public deployment in tests. Package contains no bundled model weights, Ollama or browser. Release artifact delivery must be private to owner.

No peer adoption gate: owner beta follows completed standalone product and native internal QA; real peer and live-account testing later.

## Native compiler repair (2026-12-28)

Exact Mac run [52202100778](https://github.com/crudeamericana/sanguine/actions/runs/52202100778), job 161426028008: Apple Silicon runner and official Blood 0.0.23 verified, first widget 2/2/check/lint passed. Canvas check rejected an unhandled read failure in refresh_widget. Fixed both fallible return paths with explicit propagation and typed catches for expected read failures; last-good behavior retained. Actual Linux compiler archive SHA and executable SHA verified against toolchain.lock.json, seven pinned official UI dependencies verified; corrected complete canvas/smoke package check passed, lint zero findings, VM tests 2/2 passed. Native UI / installer unverified because prior run stopped before native build. One corrected exact Mac gate only after authorization; no release or public artifact.

## Native canvas passed; terminal compile repair (2026-12-28)

Actual Mac run [52206603813](https://github.com/crudeamericana/sanguine/actions/runs/52206603813), job 161440441967: pinned Blood check/lint and VM tests 2/2 passed, actual AppKit/Metal window reopened twice with accessible panel actions, literal/theme refresh retained last-good/layout; signed ad-hoc canvas bundle and pinned Freenet passed. Integrated package stopped during terminal Swift compile: argv/environment String inference incorrectly fed strdup C pointer signature. Repair explicitly uses typed Swift string lists and owned C string copies via withCString, retaining null termination, allocation checks and free/teardown. Ten structural source assertions passed; actual Swift compile still pending. New native gate typechecks all seven Swift wrappers first and aggregates failures before larger Blood/package work, then runs unchanged full acceptance. No DMG yet, no release/artifact.

## Swift wrapper preflight repair (2026-12-28)

Actual Mac run [52209959848](https://github.com/crudeamericana/sanguine/actions/runs/52209959848), job 161451332026: exact checkout succeeded; compile-first preflight typechecked launcher, terminal (C-string correction passed), node-control, companion and credential. Two remaining wrappers failed: LocalWebPreview initializer lacked NSObject override; social feed and repository display expression exceeded compiler inference budget. Added override and split expressions into typed loops and a focused repository helper, retaining literal output, selection IDs and review/permission routes. Independent review concurred; 18 structural checks passed, no Swift compiler locally. Actual corrected native preflight and installer remain pending. Previously verified canvas/Freenet and 232/232 portable evidence unchanged.
