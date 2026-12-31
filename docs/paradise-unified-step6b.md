# Paradise unified product — Step 6B / self-contained Mac distribution

## Scope and pinned parent

Exact Step 6A product [3ceaca429](https://github.com/crudeamericana/sanguine/commit/3ceaca4295ad4af88408ec9e9c2838420e12ff77), documentation-only head `aaa31ba27d2a4a3fb7ef17c57bb7f005de2d6f47`. Full [Step 6A portable proof](https://github.com/crudeamericana/sanguine/actions/runs/52901767432) 441/441, zero failed/skipped/cancelled; independent protocol 5/5. Mac source job cancelled before any runner steps, not a code failure. Active Blood 0.0.23; .28 remains isolated.

**Delivery goal**: native Apple Silicon Mac, conventional compressed `Paradise.dmg`, containing one signed `Paradise.app` and an Applications shortcut. Recipient opens the image, drags Paradise into Applications and launches it with Finder; no Terminal, Homebrew, Xcode, provider login, Internet or model download is needed for the local baseline. Private ad-hoc signing only, not notarization, and actual Gatekeeper result remains a device-specific acceptance observation. macOS 15.0 (Sequoia) is the *candidate* minimum deployment target, not an already certified support statement. No public download or actual new binary has been produced by this Linux implementation.

## Existing packaging audit and decisions

| Existing component | Decision |
|---|---|
| Native AppKit/Blood wrappers, companion, terminal, trusted local host/CLI | Keep all local workflows. Declare arm64/macOS 15.0 explicitly; check relevant native load commands and actual relocated execution before retaining. |
| Blood .23 compiler + adjacent std-store/share + offline manual and notices | Keep pinned official compiler and adjacent data. Do not change signed widget provenance, migrate toolchain, or remove store files based on guesses. |
| Node 24.24.0 | Keep one official bundled binary/license for trusted host, static resource closure, CLI and local controllers. No npm install. |
| CPython 3.13.18, Freenet 1.0.0 | Keep optional user-started local node support with no external interpreter; no default network startup. AGPL source/license notices retained; public distribution has separate compliance gate. |
| Existing local production JS closure | Same 77 modules, 83 inventoried files, 586,592 bytes; source-level test/proof and extra runtime/model files excluded. Runtime lock adds small metadata outside that JS inventory. No new runtime dependencies. |
| Browser/model downloads and provider setup | Remain optional, never bundled or silently downloaded for baseline. |
| Earlier temporary private DMG | Historical measured 235,524,015 bytes; no retained installer from that proof. Current compressed image and per-runtime installed bytes are **unmeasured** until real Mac run. Do not remove bundled components on an unverified size hypothesis. |

## Build implementation and authority

- `native/macos/build-private-dmg.sh` is one build-operator entry point for a clean source checkout on Apple Silicon. It requires existing build-time Node 24.24.0, Swift/Clang/Python, Xcode command-line developer tooling and a reviewed local FFmpeg fixture encoder; it does not install them or run on the recipient Mac. It preflights explicit canonical mode-0700 private destination and no existing package **before** downloading any runtimes. Its temporary official archives and native output stay outside the checkout. It verifies source SHA and clean tree around the build; no public artifact upload.
- `native/macos/runtime-lock.json` pins all four official input archives by SHA-256; `fetch-runtime.sh` allows only fixed runtime names, HTTPS, bounded downloads and exact digest verification before extraction/execution. Blood and Freenet are acquired by the clean driver; Node and Python by existing packaging workflow with the same lock. The original `prove-beta.sh` remains available for internal operator-supplied QA without retention; private retention requires the canonical source checkpoint and full extended smoke, not only packaging.
- `prove-beta.sh` builds native wrappers with explicit arm64-apple-macos15.0 target, creates minimum OS/native metadata, verifies bundled runtime versions, retains license notices and embeds source SHA + runtime-lock provenance before ad-hoc signing. Uses same reviewed production resource assembly and no new runtime dependency.
- `bundle-inventory.mjs` captures the exact signed app logical byte inventory and component sizes, with bounded entries, file size and total size. It hashes regular bytes, records executable bits and internal symlink targets, rejects special/privileged files, dangling/external links, malformed paths, and missing runtime/provenance/signature closure. It verifies the volume has exactly Paradise.app and fixed Applications shortcut. Inventory itself stays external to the app to avoid self-reference or signing mismatch.
- `macho-audit.mjs` uses system otool/lipo on actual Apple Silicon only, requires the core binaries to be audited ARM64 Mach-O, checks macOS minimum <=15.0, rejects external absolute library paths, unsupported loader commands and loader-relative escapes. This is a conservative static load-path check, not a claim to resolve every dyld loader context; actual relocated runtime launches remain mandatory.
- Create compressed read-only UDZO DMG, run image checksum verification, mount read-only with ownership, verify exact image layout, code signature and signed file inventory; relocate using ditto; verify signature, same inventory and JS import closure using bundled Node. Run existing offline/package/terminal/agent/Canvas/Community/state/reinstall smoke; verify unchanged original signed app and DMG bytes again. Only then may the existing exact SHA, owner-only, mode-0600, atomic no-overwrite private handoff retain Paradise.dmg. No unattended external publication or production actions.

## Operator-side invocation (not recipient setup)

From the exact clean feature checkout on supported Apple Silicon and with build prerequisites independently available, create a private output directory outside the repo. Use the canonical path:

```sh
mkdir -m 700 "$HOME/Paradise-private-beta"
SANGUINE_PRIVATE_PACKAGE_DIR="$(cd "$HOME/Paradise-private-beta" && pwd -P)" \
  bash native/macos/build-private-dmg.sh
```

Only a successful complete build/relocation/smoke retains one Paradise.dmg. Do not overwrite an existing directory's package; do not change privacy controls or Gatekeeper settings. An actual supported standard account Finder install with a clean state and network disconnected, physical gestures, real screenshots, input/draw/FPS/idle measurements from Step 6A and persistence/reinstall is Step 6C. Explicitly record hardware/macOS, architecture/loader results, exact source/DMG digest, logical component sizes, compressed size and actual Gatekeeper behavior. No release claim from synthetic fixtures.

## Portable implementation proof

Seven new tests cover exact image root and shortcut, full signed-tree model and relocatability, file hash/execute/addition tampering, symlink escape/dangling, required runtime/provenance types, load-command policy and deployment versions, pinned operator workflow and private destination preflight. Existing package/source/security tests kept. These synthetic file-tree/load-command fixtures are **not** real Mach-O, signed DMG or native Finder tests.

Exact product [e2472799](https://github.com/crudeamericana/sanguine/commit/e247279905d432e64b66e6f7804e54f07e1f81c6), Git tree `f7f5840cf3e4e33096fd944b94e64c684227b09f` matches the locally tested tree and all 13 staged remote blobs. Local full 447/448, zero skips/cancellations, sole unchanged actual Unix ACP fixture unable to bind in sandbox (`listen EPERM`). Independent protocol 5/5, canonical theme, exact pinned 23-file Blood manual and real resource staging all passed. One [exact Ubuntu-only hosted proof](https://github.com/crudeamericana/sanguine/actions/runs/52906983676) passed **448/448 with zero failures, cancellations and skips** (job 163795043864). Raw exact checkout of product e247279905d432e64b66e6f7804e54f07e1f81c6 and actual Unix ACP socket fixture PASS (31.943291 ms); no duplicate Mac runner request, no weakened tests. Actual signed image, native load audit, Mac performance and Finder remain Step 6C.
