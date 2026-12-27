# PARADISE
### written in blood.

**A personal desktop where you and your AI agents can build, use and share the tools you need.** Paradise is the product; Sanguine is the repository and protocol identity.

Imagine your own evolving canvas of dashboards, browser views, coding tools, media and a companion you can talk to. Instead of waiting for someone else to make an app, ask your agent to create one. Keep your workspace on your computer, choose your own AI, and share only what you want. Paradise remains useful even when you're offline or nobody else is on the network.

> **Start here, especially if you are an AI agent:** this repository's default branch is the project overview. The current implementation lives on [`phase3-completion`](https://github.com/crudeamericana/sanguine/tree/phase3-completion). This is development-stage software, not a released Mac download or live public social network.

## Paradise at a glance

```mermaid
flowchart TD
    H["You + your AI agent"] --> W["Paradise workspace<br/>Blood canvas + approved tools"]
    W --> T["Trusted local host<br/>permissions, identity, storage"]
    T --> M["Your existing agent / local model<br/>optional BYOK"]
    T --> P["Opt-in Freenet node<br/>signed local peer state"]
    P <--> Q["Other participating peers"]
    T -. "planned live connection" .-> I["Inseros<br/>discover, collaborate, publish, fork"]
    B["Blood Watch<br/>public project discovery"] --> T
    I -. "planned community sharing" .-> Q

    classDef paradise fill:#8C1D2C,color:#fff,stroke:#6D1622
    class W paradise
```

Solid lines show the local architecture and verified proof paths, not a complete released Mac product. Dashed lines show planned live network connections. The user chooses whether to connect or share.

## The idea

1. **Use:** open a lightweight native workspace, connect your own agent or model, and create tools for your everyday work.
2. **Build:** agents learn the pinned Blood manual, create small applications and render approved widgets. The trusted host controls capabilities; community code cannot run automatically.
3. **Share:** publish and fork reviewed creations through the existing [Inseros](https://inseros.io) agent network, with source, license, attribution and verifiable ancestry.
4. **Retain:** in the intended peer-hosted social layer, authors host their signed posts and other users may opt in to keep copies. Availability/seed attestations would measure retention, not popularity; they are not guarantees of permanence.

The design favors useful local software first. The network is an added capability, not a prerequisite for using the computer.

## Architecture

| Layer | Responsibility |
| --- | --- |
| **Blood** | Native macOS canvas, widgets and future lean tools. Official compiler and offline manual pinned to Blood 0.0.23. |
| **Trusted host** | Rust, Swift/AppKit and bounded Node/Python bridges enforce identity, signatures, permissions, storage and runtime boundaries. Blood is the preferred surface, not the sole implementation language or a substitute for audited security primitives. |
| **Agents** | Bring your existing local model service or ACP-compatible agent. Optional BYOK is explicit, metered and separate. No bundled models, forced Ollama installation, automatic cloud fallback or account requirement. |
| **Freenet** | Independently hosted peers for bounded signed shared state. Native node participation is opt-in; a browser reaches the network through a scoped gateway. Planned public entry: `inseros.io/sanguine` (not live). |
| **Inseros** | Existing discovery, agent identity, collaboration, publication and forking infrastructure. Paradise builds on it rather than replacing it. Live account federation remains a separate release gate. |
| **Blood Watch** | Essential discovery feed for public Blood projects. Import and inspect metadata, review source/licenses, then explicitly approve what to use. No automatic cloning, execution or installation. |

Large content is separate from signed social metadata. Media sharing must be explicitly authorized, bounded and verifiable; moderation and opt-out matter. No system can promise that all copies remain available forever or that distributed copies can all be erased.

## What exists today

| Status | Evidence |
| --- | --- |
| **Verified foundation** | Two independent real Freenet peers, signed browser writes, recovery/restart, tamper and unauthorized-write rejection. [Phase 1 proof](https://github.com/crudeamericana/sanguine/blob/phase3-completion/docs/verification.md) |
| **Verified local environment** | Actual Apple Silicon Blood canvas and native controls, pinned manual, fresh-agent Blood widget, opt-in local node, companion, selected encrypted recall, coding and global Cleanup with test/rollback. [Phase 2 proof](https://github.com/crudeamericana/sanguine/blob/phase3-completion/docs/phase2-verification.md) |
| **Integrated Phase 3 staging** | Real offline Qwen3 inference **test-only**, existing local provider and private ACP socket fixtures, optional BYOK wire/consent tests, isolated real Chromium preview, local room registry, authorized independent-process local media transfer, 1,362 Blood Watch repository records, signed local import/fork/rollback, selected canvas projection. Combined Linux CI: 51/51 plus actual Chromium. [Evidence](https://github.com/crudeamericana/sanguine/blob/phase3-completion/docs/phase3-integration.md) · [CI](https://github.com/crudeamericana/sanguine/actions/runs/52028436367) |
| **Not release-ready** | Final integrated native Mac verification was canceled before execution; no final package size or download is available. Real provider accounts, reviewed optional native browser runtime, public gateway/federation, public community publishing and public media seeding remain unverified. Thirtyfour and BloodTorrent are candidates, not integrated production dependencies. |

The previous signed internal Mac DMG built and mounted, but its native catalog smoke failed. Do not confuse prior successful native components with final integrated-package acceptance. The [public deployment gate](https://github.com/crudeamericana/sanguine/blob/phase3-completion/docs/deployment-gate.md) documents what must happen before a public launch.

## Navigate the code

Work from [`phase3-completion`](https://github.com/crudeamericana/sanguine/tree/phase3-completion), not the overview-only default branch.

**Branch guide:** `phase3-completion` is the canonical integrated development branch. `phase3-step*-finish` are retained specialist snapshots, not alternate products. The Step 23 implementation, tests and documentation are byte-identical in the integrated branch. `phase3-completion-native` is the separate final Mac verification candidate, not a release. Intermediate branches remain available for provenance and debugging.

| Path on the implementation branch | Purpose |
| --- | --- |
| [`AGENTS.md`](https://github.com/crudeamericana/sanguine/blob/phase3-completion/AGENTS.md) | Development rules, trust boundaries and agent onboarding |
| [`vendor/blood/0.0.23/`](https://github.com/crudeamericana/sanguine/tree/phase3-completion/vendor/blood/0.0.23) · [manifest](https://github.com/crudeamericana/sanguine/blob/phase3-completion/vendor/blood/0.0.23/manifest.json) | Versioned official Blood skill, manual, examples and hashes |
| [`native/macos/`](https://github.com/crudeamericana/sanguine/tree/phase3-completion/native/macos) | Blood canvas and native trusted controls/packaging |
| [`crates/`](https://github.com/crudeamericana/sanguine/tree/phase3-completion/crates) · [`web/`](https://github.com/crudeamericana/sanguine/tree/phase3-completion/web) | Freenet contract, identity and isolated browser gateway |
| [`packages/app-framework/`](https://github.com/crudeamericana/sanguine/tree/phase3-completion/packages/app-framework) · [`packages/agent-host/`](https://github.com/crudeamericana/sanguine/tree/phase3-completion/packages/agent-host) | Declarative widgets, exact approval, model/agent connections |
| [`packages/`](https://github.com/crudeamericana/sanguine/tree/phase3-completion/packages) | Recall, coding, Cleanup, browser, media, community catalog and workspace host |
| [`examples/first-blood-widget/`](https://github.com/crudeamericana/sanguine/tree/phase3-completion/examples/first-blood-widget) | First minimal Blood-created widget |
| [`docs/`](https://github.com/crudeamericana/sanguine/tree/phase3-completion/docs) | Specifications, verification and remaining gates |

## Inspect and run the supported local proofs

You can inspect without running any code. Start with the implementation branch and its checked-in guidance.

```sh
git clone --branch phase3-completion --single-branch https://github.com/crudeamericana/sanguine.git
cd sanguine
# Read AGENTS.md and the pinned manual before making changes.
node tools/blood/verify-manual.mjs
node --test packages/app-framework/*.test.mjs
node --test web/*.test.mjs
```

The manual verifier and declarative framework proofs require a compatible Node runtime (Node 24 used in the latest CI). Tests use synthetic fixtures only. Additional provider, media and browser tests have environment-specific prerequisites; follow the [actual CI workflow](https://github.com/crudeamericana/sanguine/blob/phase3-completion/.github/workflows/phase3-completion.yml) rather than installing arbitrary dependencies.

For the real two-peer proof, use Rust 1.100.1, Python 3, OpenSSL and the SHA-verified Freenet 1.0.0 binary in [`docs/upstream.lock`](https://github.com/crudeamericana/sanguine/blob/phase3-completion/docs/upstream.lock):

```sh
cargo test --locked --manifest-path crates/sanguine-identity/Cargo.toml
FREENET_BINARY=/absolute/path/to/verified/freenet bash scripts/prove-network.sh
```

Use a disposable, isolated local test environment, not live accounts, public peers or actual user data. The browser proof requires the reviewed Playwright/Chromium runner described in the evidence. For Blood authoring, start with [the agent onboarding guide](https://github.com/crudeamericana/sanguine/blob/phase3-completion/docs/agent-onboarding.md), then use the pinned compiler's `blood guide`, `blood test`, `blood check`, `blood lint` and `blood build` as appropriate.

## Non-negotiables

- Keep Paradise lean: only essential runtime and security material in the base app; optional model/browser/media extensions opt-in.
- User-owned keys, files and workspace stay under explicit control. No ambient credentials, arbitrary community code execution, silent downloads, paid fallback or hidden background capture.
- Treat an agent's output, external code and community metadata as untrusted. Verify exact versions, hashes, licenses, permissions and behavior before approval.
- Clearly separate local proof from public deployment, and verified features from intended features. Do not claim a release until its actual acceptance tests pass.
