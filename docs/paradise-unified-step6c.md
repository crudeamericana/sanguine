# Paradise unified product — Step 6C / native acceptance readiness

## Exact baseline and hard hold

Step 6B product [e2472799](https://github.com/crudeamericana/sanguine/commit/e247279905d432e64b66e6f7804e54f07e1f81c6), [448/448 hosted portable tests](https://github.com/crudeamericana/sanguine/actions/runs/52906983676), 5/5 independent protocol, exact Step 6A responsiveness source retained. Documentation-only parent `b11e2670e12a67316aa8806cae67b6f3e8834724`. Active Blood .23, .28 held. No connected Apple Silicon Mac in the current environment; the available cloud machine is Linux x86-64. No actual DMG, Mac compile, interactive frame, Finder, latency or native acceptance has been produced here. No repeat Mac CI job. This step implements the acceptance harness and leaves native release acceptance open.

## Operator-side harness

`native/macos/accept-private-dmg.sh` takes four explicit arguments: canonical owner-only mode-0600 image path, independently obtained SHA-256 of that exact private image, exact Git source SHA used to build it, existing canonical empty mode-0700 evidence directory. It requires actual macOS arm64 >=15.0 and pinned build-time Node 24.24.0. The recipient needs none of these tools to open the DMG.

The tool does not modify /Applications, existing app files, user settings, credentials, network controls, quarantine attributes or actual Paradise state. It operates with an isolated temporary directory and removes only its own scratch after use. Never run it on an unrelated or untrusted DMG.

1. Verify image digest/ownership and expected source SHA before any mount. Copy to a private scratch image, rehash, then mount that exact copy read-only.
2. Verify image checksum, expected drag-install layout, ad-hoc signature, embedded source SHA/target/canonical driver provenance, exact runtime lock against Git, bundle identity and minimum OS.
3. Capture complete signed-tree inventory, audit actual ARM64 Mach-O deployment/load paths, copy into a temporary path containing spaces, detach image. Check exact relocated inventory and signature.
4. In the existing network-denial sandbox, verify JS closure using bundled Node and run actual installed app `--package-smoke` with a fresh synthetic owner root. Test exact fixture layout and sample approval bytes. Copy a second app to a different temporary path, reopen same synthetic state, check persistence and exact bundle bytes/signature again. No real provider login or inference.
5. Record local Gatekeeper assessment exit code, distinguish accepted from not-accepted. Never disable Gatekeeper or strip quarantine. Check original private image digest again. Write mode-0600 `automatic.json` and a separate `manual-template.json` in the empty private evidence directory. Portable execution cannot write an automatic native receipt. Local operator receipt records execution on their machine; it is not independent attestation of user-driven tests.

Example invocation (developer/operator Mac only, after the canonical Step 6B private build and exact SHA receipt; replace arguments with verified actual values):

```sh
mkdir -m 700 "$HOME/Paradise-acceptance"
bash native/macos/accept-private-dmg.sh \
  "$(cd "$HOME/Paradise-private-beta" && pwd -P)/Paradise.dmg" \
  "$EXACT_DMG_SHA256" "$EXACT_BUILD_SOURCE_SHA" \
  "$(cd "$HOME/Paradise-acceptance" && pwd -P)"
```

## Actual clean Finder and interaction gate

Automated relocation and synthetic app smoke are necessary, not sufficient. Use a dedicated clean standard macOS account (already created/authorized by owner) or a genuinely fresh supported test Mac, disconnected from network by the operator. Do not create accounts, replace the user's existing app, alter Gatekeeper settings or use real credentials. An actual Finder drag to Applications is an owner-controlled action, not a script side effect. If a warning/block occurs, record it honestly; blocked installation is a failed gate, not a reason to bypass system policy.

Record synthetic visual captures, hardware model (not serial), macOS version, physical display refresh rate, power/thermal condition, exact commit and DMG digest, elapsed conditions and expected/observed outcomes. Test dark/light and supported window widths, keyboard focus and accessibility.

- Finder mount, drag Paradise to Applications, launch offline; no Terminal/Homebrew/Xcode, account, model, dependency installer or network required on recipient. Record actual Gatekeeper behavior. No public distribution/notarization claim.
- Canvas: create/arrange literal starter, physical pan/zoom/drag/resize, arrows and undo, reviewed placement, quit/reopen retaining exact state. Inspect stale/invalid review refusal.
- Community: existing local feed, creator/profile, safe preview and private Remix, verified ownership/visibility; no autosending/seed/publication. 
- Agent: disconnected baseline, optional synthetic local fixture/explicit authorized connection, text edit/IME/paste, stale preparation cancellation, truthful heartbeat/approval, disconnect/close. No request before Send and no unrestricted tool or remote calls.
- Search: Cmd+K, keyboard/mouse selection, back/focus, current visible scope only; stale entries disappear after hide/lock/revision.
- Verify clean reinstall/reopen and settings persistence in the isolated account without altering existing personal data.

## Performance acceptance

Use real Mac Instruments/Activity Monitor and owner-observed rendered interaction, not merely source checks or Node synthetic timing. Step 6A's explicit `--measure-responsiveness` aggregates are diagnostics for meaningful status transitions, accepted-send pending status draw, Canvas preview draw and palette handler; they are not physical display timestamps, true frame rate, raw typing latency or model TTFT. Running that diagnostic launch uses normal app state; use only the dedicated clean account. Record at least 20 appropriate samples per p95 workload, frame measurements during sustained ordinary gestures, and idle CPU over at least 60 seconds after startup settles. Use same hardware and comparable cold/warm conditions; include hidden windows/no pending timer and foreground responsiveness under a synthetic load. Report physical display and Instruments methodology separately.

| Metric | Candidate target (not an observed result) |
|---|---|
| Cold launch into usable offline Canvas | <=2,000 ms p95 |
| Warm activation | <=200 ms p95 |
| Actual input-to-visible latency | <=50 ms p95 |
| Ordinary 60Hz frame work | <=16.7 ms p95; 120Hz target <=8.3ms where supported |
| Palette first useful results | <=50 ms p95 bounded visible snapshot |
| Settled idle CPU | <=1% mean during 60s reference idle test |

If any measured budget fails, record actual value and workload, investigate and repair before release acceptance. No fake first-token improvement from a status label. Step 7A owns true post-Send streaming and TTFT.

The manual template remains pending until the operator records each gate and actual metric/reference. The build-time `acceptance-evidence.mjs manual automatic.json manual-completed.json` verifies exact image/source/hardware bindings and completeness/targets; it explicitly reports **operator-attested**, not independently verified. Merely editing JSON is not proof that the observations occurred. Retain actual captures and measurement evidence privately. No production release or native acceptance until the real clean journey and evidence are independently reviewed.

## Portable readiness

Seven new portable tests verify digest/mode/symlink, receipt destination, provenance, pending/manual evidence, exact metric and image binding, Linux refusal to emit a native receipt and source-scope policy. All existing package gates remain intact. This is source tooling, not a completed Mac gate.

Exact readiness product [7fecd5e5](https://github.com/crudeamericana/sanguine/commit/7fecd5e568868b350e1f372b02b8fc856698ef60), Git tree `4792ea78551f10ecaf516d756e98a34bac6f9448` matched locally tested tree and all six changed remote blobs. Fourteen focused acceptance/package tests passed; full local 454/455 (sole unchanged Unix ACP fixture could not bind in sandbox, `listen EPERM`; no skips/cancellations). Protocol 5/5, manual 23 exact files and canonical theme checks passed. [Single standard Ubuntu proof](https://github.com/crudeamericana/sanguine/actions/runs/52930054122) job 163870379620 passed **455/455**, zero failures/cancellations/skips. Raw exact source checkout and actual Unix ACP fixture PASS (26.385755 ms); no Mac queue or duplicate run. Real native acceptance remains HOLD.
