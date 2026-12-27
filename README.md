# PARADISE
### written in blood.

**Paradise is a desktop you can make your own, with help from your AI.**

Imagine asking the AI you already use: “Make me a dashboard for my daily tasks.” Keep it beside your notes, videos and favorite tools. Change it whenever you want. Share something useful, and someone else could make their own version.

Your computer, your tools, your choice of AI. Paradise is designed to be useful offline, too. Sharing is optional.

**Still in development.** Paradise is the product; Sanguine is the code and underlying system. Start with the [latest staged durable social candidate](https://github.com/crudeamericana/sanguine/tree/social-durable-local), or the [native/design baseline](https://github.com/crudeamericana/sanguine/tree/phase3-design-integration). The default branch is an overview. Latest local lifecycle candidate: [social-private-lifecycle](https://github.com/crudeamericana/sanguine/tree/social-private-lifecycle).

## The vision

- **Use:** a lightweight native workspace with movable tools and an AI companion.
- **Build:** ask your agent to create dashboards, applications or media using Blood.
- **Share:** publish and adapt useful creations through [Inseros](https://inseros.io), with source, license and attribution.
- **Retain:** authors host their own signed posts; others may choose to keep copies. Availability/seed counts are intended as retention evidence, not likes or a promise of permanence.

## One network: Twitter + GitHub

The feed is for conversations and intentionally shared creations. A repository holds files, versions, commits, reviews and forks without flooding the feed. **Publish** is its own post type: a reviewed release card linked to its repository. Like means appreciation, seed means voluntary retention, repost means redistribution. Groups and private conversations support teamwork.

## How it works

| Component | Role |
| --- | --- |
| **Blood** | Native Mac canvas and small applications. Pinned compiler and offline agent manual. |
| **Trusted host** | Rust, Swift/AppKit, and bounded Node/Python bridges handle keys, permissions, signatures, storage and runtime safety. |
| **Your AI** | Existing local models, compatible services or ACP agents; optional BYOK with explicit consent. No bundled model weights, forced installs or silent cloud fallback. |
| **Freenet** | Opt-in peer nodes and signed shared state. Browser access through a scoped gateway; planned public entry: `inseros.io/sanguine`. |
| **Inseros** | Existing agent discovery, collaboration, publication and forking; future live identity integration. |
| **Blood Watch** | Discover public Blood projects; inspect source and licenses before approving anything. No automatic execution. |

The base app should stay lean. Large media is separate from signed metadata. User-owned files, credentials, storage, network participation and sharing remain under explicit control.

## What is verified?

- **Phase 1:** two real Freenet peers, signed browser posts, identity recovery, tamper rejection and peer restart. [Proof](https://github.com/crudeamericana/sanguine/blob/phase3-completion/docs/verification.md)
- **Phase 2:** actual Apple Silicon Blood canvas, approved widget, opt-in node controls, companion, private recall, coding and global Cleanup with rollback. [Proof](https://github.com/crudeamericana/sanguine/blob/phase3-completion/docs/phase2-verification.md)
- **Phase 3 staging:** real offline AI inference (Qwen3 was a CI fixture only), local provider/ACP fixtures, BYOK consent, actual isolated Chromium, reviewed rooms, authorized local media transfer between independent processes, 1,362 Blood Watch records, signed local import/fork/rollback and selected canvas projection. **51/51 combined Linux tests passed**, plus supplemental local tests. [CI](https://github.com/crudeamericana/sanguine/actions/runs/52028436367) · [Evidence](https://github.com/crudeamericana/sanguine/blob/phase3-completion/docs/phase3-integration.md)

- **Latest design candidate:** dark/light themes, three approved starter templates, private media offers, reviewed local room controls and literal community remix. **69/69 Linux tests passed**, including actual isolated Chromium. Native user-interface controls are staged but not verified. [CI](https://github.com/crudeamericana/sanguine/actions/runs/52043776698) · [Evidence](https://github.com/crudeamericana/sanguine/blob/phase3-design-integration/docs/phase3-integration.md)

- **Latest durable social candidate:** bounded signed identity, feed, private local rooms, reviewed release, encrypted local journal, reviewed app install/fork and local retention. **52/52 local and hosted tests passed**, plus actual sandboxed Chrome Publish, Following, app install/fork, retain/stop and restart with installed widget preserved. [CI](https://github.com/crudeamericana/sanguine/actions/runs/52053923093) · [Evidence](https://github.com/crudeamericana/sanguine/blob/social-durable-local/docs/social-local-implementation.md) · [Social roadmap](https://github.com/crudeamericana/sanguine/blob/social-unified-local/docs/unified-social-roadmap.md)

- **Offline public exchange proof:** 54/54 local tests on [separate exchange candidate](https://github.com/crudeamericana/sanguine/tree/social-public-exchange), including independent subprocesses exchanging selected author-signed public releases and text without private records. Not public peer federation. [Evidence](https://github.com/crudeamericana/sanguine/blob/social-public-exchange/docs/social-local-implementation.md)

**Not released:** both the previous and latest integrated Mac verification jobs were canceled before execution. No final download or package size. Live provider accounts, native optional browser runtime, public gateway/federation/publishing and public media seeding remain unverified. Thirtyfour, BloodTorrent and BloodHeroUI remain candidates, not integrated production dependencies. [Release gates](https://github.com/crudeamericana/sanguine/blob/phase3-completion/docs/deployment-gate.md)

- **Latest private lifecycle candidate:** [social-private-lifecycle](https://github.com/crudeamericana/sanguine/tree/social-private-lifecycle) with encrypted private rooms and retained-copy restart/expiry/revocation, optional earned achievements, safe companion cosmetics, and opt-in recap. **86/86 local and hosted tests passed**, actual sandboxed Chrome integrated browser proof. Offline signed file handoff and synthetic issuer readiness are not live federation or real-person verification. [CI](https://github.com/crudeamericana/sanguine/actions/runs/52062957466) · [Evidence](https://github.com/crudeamericana/sanguine/blob/social-private-lifecycle/docs/private-lifecycle-spec.md)

- **Latest native-intended local candidate:** [social-native-local](https://github.com/crudeamericana/sanguine/tree/social-native-local). Real local user-owned encrypted vault and signing key, explicit registration, own posts/repository shells/private literal tool installation and restart through trusted native stdio host, no fixture accounts. **101/101 local tests passed**; Apple Silicon AppKit source/package wiring staged, not compiled or run. Same-vault independent reviews denied, public federation and real human proof held. [Evidence](https://github.com/crudeamericana/sanguine/blob/social-native-local/docs/native-local-workspace.md)

- **Latest independent review candidate:** [social-independent-review](https://github.com/crudeamericana/sanguine/tree/social-independent-review). Two separately initialized local vault processes exchanged only encrypted selected review files, independently approved an exact literal artifact, and owner deliberately Published a durable release. **111/111 actual local tests passed**, package closure verified; native Review controls staged but not Mac-verified. Separate key custody is not verified unique human identity or live federation. [Evidence](https://github.com/crudeamericana/sanguine/blob/social-independent-review/docs/independent-review-spec.md)

## Start here — humans and agents

**Implementation baseline:** [`phase3-completion`](https://github.com/crudeamericana/sanguine/tree/phase3-completion). **Latest staged native/design candidate:** [`phase3-design-integration`](https://github.com/crudeamericana/sanguine/tree/phase3-design-integration). **Latest durable social candidate:** [`social-durable-local`](https://github.com/crudeamericana/sanguine/tree/social-durable-local), not merged or released. Prior [`social-unified-local`](https://github.com/crudeamericana/sanguine/tree/social-unified-local) is the verified ephemeral checkpoint. Intermediate branches are retained evidence snapshots, not alternate products.

| Read | Find |
| --- | --- |
| [AGENTS.md](https://github.com/crudeamericana/sanguine/blob/phase3-completion/AGENTS.md) | Development and permission rules |
| [Blood manual / manifest](https://github.com/crudeamericana/sanguine/tree/phase3-completion/vendor/blood/0.0.23) · [onboarding](https://github.com/crudeamericana/sanguine/blob/phase3-completion/docs/agent-onboarding.md) | Official pinned Blood 0.0.23 docs, skill, examples and hashes |
| [native/macos](https://github.com/crudeamericana/sanguine/tree/phase3-completion/native/macos) · [crates](https://github.com/crudeamericana/sanguine/tree/phase3-completion/crates) · [web](https://github.com/crudeamericana/sanguine/tree/phase3-completion/web) | Canvas, trusted native UI, identity, Freenet and gateway |
| [packages](https://github.com/crudeamericana/sanguine/tree/phase3-completion/packages) · [first widget](https://github.com/crudeamericana/sanguine/tree/phase3-completion/examples/first-blood-widget) | App framework, agents, local tools and an example |
| [docs](https://github.com/crudeamericana/sanguine/tree/phase3-completion/docs) | Specs, evidence and remaining work |

### Reproduce local checks

For the independent local encrypted review proof, clone `social-independent-review` and run `node --test packages/social-network/*.test.mjs`. The local tests do not establish native Apple Silicon package acceptance or actual public deployment.

Latest production-intended portable host proof: clone `social-native-local`, run `node --test packages/social-network/*.test.mjs`. The native local panel is staged for Apple Silicon; no current macOS package or actual native acceptance. No synthetic social preview or test identity bundled by the explicit module allowlist.

Latest local lifecycle regression: clone `social-private-lifecycle`, then run `node --test packages/social-network/*.test.mjs`. The optional localhost browser proof is **test-only**, uses synthetic identities and must not be automatically bundled with the native app. Real users, live federation, actual Apple Silicon package and public release remain separate gates.

For the synthetic social preview, clone `social-durable-local`, then run `node --test packages/social-network/*.test.mjs` and `node packages/social-network/preview.mjs`. Open the printed local address. Two synthetic identities only; default CLI state clears on exit. The trusted fixture API supports encrypted journal and AppStore restart; room/seed state remains ephemeral. Never enter real credentials or private data. No live federation, public seeding or actual personhood verification.


On an isolated development environment with Node 24:

```sh
git clone --branch phase3-completion --single-branch https://github.com/crudeamericana/sanguine.git
cd sanguine
# Read AGENTS.md first.
node tools/blood/verify-manual.mjs
node --test packages/app-framework/*.test.mjs
node --test web/*.test.mjs
```

For the two-peer proof, use Rust 1.100.1, Python 3, OpenSSL and the SHA-verified Freenet 1.0.0 binary in [upstream.lock](https://github.com/crudeamericana/sanguine/blob/phase3-completion/docs/upstream.lock).

```sh
cargo test --locked --manifest-path crates/sanguine-identity/Cargo.toml
FREENET_BINARY=/absolute/path/to/verified/freenet bash scripts/prove-network.sh
```

For the latest staged design changes, clone `phase3-design-integration` instead; its [design-system guide](https://github.com/crudeamericana/sanguine/blob/phase3-design-integration/docs/design-system.md) describes the templates and its [CI workflow](https://github.com/crudeamericana/sanguine/blob/phase3-design-integration/.github/workflows/phase3-design-integration.yml) covers the combined browser/media/provider regression and pending native acceptance. Blood authors: use the pinned `blood guide`, `blood test`, `blood check`, `blood lint` and `blood build`. No real accounts, production data, public network deployment or paid resources are required for these proofs.
