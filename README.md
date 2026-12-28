# PARADISE
### written in blood.

**Paradise is a desktop you can make your own, with help from your AI.**

Ask the AI you already use to make a dashboard, keep tools beside your notes and videos, and change them whenever you want. Start locally; share useful creations when you choose.

**In development.** Paradise is the product; Sanguine is the underlying code. The default branch is an overview. Start with the [standalone product candidate](https://github.com/crudeamericana/sanguine/tree/standalone-pre-mac-polish).

## Canvas · Community · Agent

The current cohesive design candidate gives these three areas a calm navigation rail and contextual controls. Start locally at your canvas; connect an AI only if useful; preview and explicitly add an agent-created tool or starter; share only when you choose. [Design and performance evidence](https://github.com/crudeamericana/sanguine/blob/standalone-pre-mac-polish/docs/cohesive-workspace.md). [Apple Silicon installer QA passed](https://github.com/crudeamericana/sanguine/actions/runs/52218033140), including actual terminal PTY and reinstall persistence. Measured signed DMG: 235.43 MB; private beta delivery still pending.

**Living Profiles v1:** MySpace-inspired design, animated strokes and ASCII signatures, private editing, deliberate signed publication and licensed remixing. [New native acceptance passed](https://github.com/crudeamericana/sanguine/actions/runs/52245465554); installed renderer and local vault save/reopen verified. [Scope and evidence](https://github.com/crudeamericana/sanguine/blob/standalone-pre-mac-polish/docs/living-profiles.md).

**Agent Companion v1:** truthful working/consent/done/failed/disconnected heartbeat, optional vector pet, verified local achievement cosmetics and Living Profile integration. [Native acceptance passed](https://github.com/crudeamericana/sanguine/actions/runs/52254897576). Latest measured 235.52 MB, no retained installer. [Evidence](https://github.com/crudeamericana/sanguine/blob/standalone-pre-mac-polish/docs/agent-companion.md).

**Intelligent Canvas and Unified Community v1:** private staging, exact approval/promotion/rollback, portable layouts, one mixed feed, creator portfolios, Publish/photo/video metadata, exact downloads, optional local seed, safe PNG/profile audio path and scoped language-neutral read protocol. [Implementation and verification](https://github.com/crudeamericana/sanguine/blob/standalone-pre-mac-polish/docs/unified-community-v1.md): **189/189 combined portable tests + 5/5 independent Python client tests passed**. [Combined Apple Silicon gate](https://github.com/crudeamericana/sanguine/actions/runs/52279813596) canceled before execution; new native rendering/installer remains unverified. Complex game/3D runtimes and live federation remain held.

**Stage 5 final hardening:** [adversarial QA and optimized local boundaries](https://github.com/crudeamericana/sanguine/blob/standalone-pre-mac-polish/docs/stage5-final-qa.md), exact 305/306 portable checks (sole Unix ACP fixture denied before setup by environment), Python 5/5 and pinned manual verification. New final native [gate](https://github.com/crudeamericana/sanguine/actions/runs/52293299667) canceled before any runner steps; native acceptance remains held. No new dependencies or bundled models. Private installer retention only after actual native acceptance and authorized owner-only handoff.

**Pre-Mac polish:** [design / Blood ecosystem review](https://github.com/crudeamericana/sanguine/blob/standalone-pre-mac-polish/docs/pre-mac-polish.md), chat-first Agent, contextual Community, concise Canvas/launcher, reversible layout recovery and faster private refresh. 309/309 selected portable checks and 5/5 Python tests passed; prior environment-denied Unix ACP fixture excluded and held for actual Mac. Latest upstream Blood .25 studied; retain pinned .23 until migration verified. Native acceptance and private installer next, no public release.

## What you can build

- **Use:** a native Blood canvas, five editable dashboard starters, AI connections, local media, private recall and Sanguine Terminal.
- **Build:** make private literal tools with an existing AI. Review exact content before installation; explicitly select approved versions for the canvas. Live refresh is opt-in, not arbitrary native-code injection.
- **Share:** publish intentionally reviewed releases through the local social workspace; a feed is for conversations and creations, repositories hold source, versions, reviews and forks.
- **Retain:** optional community seeding preserves selected public content. Availability is not guaranteed, and sharing is never required to use the desktop.

## Under the hood

| Component | Role |
| --- | --- |
| Blood 0.0.23 | Native canvas, pinned compiler and offline agent manual |
| Trusted host | AppKit, Rust and bounded Node/Python bridges enforce identity, storage and permissions |
| AI | Existing local models, compatible services or eligible official provider connections; optional BYOK. No bundled weights or silent cloud fallback |
| Terminal / Paradise CLI | Human-started local shell and separately reviewed, narrowly scoped tool commands |
| Freenet / Inseros | Optional signed peer network and social software collaboration; live federation remains a separate gate |
| Blood Watch | Browse public project metadata; review source and licenses before installing anything |

## Verification status

[Current standalone QA](https://github.com/crudeamericana/sanguine/blob/standalone-pre-mac-polish/docs/cohesive-workspace.md): [232/232 actual portable checks passed](https://github.com/crudeamericana/sanguine/actions/runs/52198471016) on the earlier integrated source, followed by focused cohesive and terminal checks. [Native acceptance](https://github.com/crudeamericana/sanguine/actions/runs/52218033140) passed all ten steps on the exact corrected Apple Silicon candidate: seven Swift wrappers, native Blood canvas, mounted/relocated installer, actual PTY and reinstall persistence.

Portable checks previously passed: [unified workspace (137/137)](https://github.com/crudeamericana/sanguine/blob/standalone-unified-workspace/docs/standalone-unified-workspace.md), [design (10/10)](https://github.com/crudeamericana/sanguine/blob/standalone-polished-experience/docs/standalone-step2-polish.md), [AI connections (31/31)](https://github.com/crudeamericana/sanguine/blob/standalone-agent-connectivity/docs/standalone-step3-agents.md), eligible ChatGPT plan adapter (18/18; no real login exercised), [live widget refresh (16/16)](https://github.com/crudeamericana/sanguine/blob/standalone-live-widget-refresh/docs/standalone-live-widget-refresh.md), and [CLI (7/7)](https://github.com/crudeamericana/sanguine/blob/standalone-terminal-cli/docs/standalone-terminal-cli.md). These are separate historical suites, not a combined test total.

Earlier proofs include [real two-peer Freenet](https://github.com/crudeamericana/sanguine/blob/phase3-completion/docs/verification.md), [Apple Silicon internal package](https://github.com/crudeamericana/sanguine/blob/phase3-completion/docs/phase2-verification.md) and [independent encrypted review](https://github.com/crudeamericana/sanguine/blob/social-independent-review/docs/independent-review-spec.md).

**Latest actual Mac installer QA passed through Step 2 (235.52 MB temporary DMG); Step 3/4/5 native gates canceled before execution.** No retained installer or public release. Next: final exact-source QA, supported Apple Silicon acceptance and private installer handoff; only then owner beta and later peer testing. Real provider login, human proof, larger runtime support and public federation remain separately gated.

## Start here

- [AGENTS.md](https://github.com/crudeamericana/sanguine/blob/standalone-pre-mac-polish/AGENTS.md): development, permissions and agent onboarding.
- [Pinned Blood manual](https://github.com/crudeamericana/sanguine/tree/standalone-pre-mac-polish/vendor/blood/0.0.23): official language guide and examples.
- [Design system](https://github.com/crudeamericana/sanguine/blob/standalone-pre-mac-polish/docs/design-system.md) · [Terminal and CLI](https://github.com/crudeamericana/sanguine/blob/standalone-pre-mac-polish/docs/standalone-terminal-cli.md) · [Technical documentation](https://github.com/crudeamericana/sanguine/tree/standalone-pre-mac-polish/docs).

In an isolated development environment with Node 24:

```sh
git clone --branch standalone-pre-mac-polish --single-branch https://github.com/crudeamericana/sanguine.git
cd sanguine
# Read AGENTS.md first.
node tools/blood/verify-manual.mjs
node --test packages/app-framework/*.test.mjs packages/paradise-cli/*.test.mjs
```

Earlier branches are retained evidence, not separate products. No real accounts, production data or paid resources are needed for these focused local checks.
