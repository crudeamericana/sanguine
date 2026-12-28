# Stage 5: Package and lifecycle hardening

## Acceptance scope
- The real app-owned resource assembly is exercised offline before native packaging. Verify its static import graph without evaluating code, deny nonlocal dependencies, missing dependencies, symbolic links and leaked proof/test/optional runtime files.
- Keep the bundled manual and notices, pinned runtimes, offline base install and optional model strategy. Never silently remove runtime data based on a size estimate. The previous verified Apple Silicon image measured 235,524,015 bytes; current resource-only measurements are not the final compressed image.
- Terminal has no periodic polling until a human explicitly starts a PTY, and stops after the child exits and bounded output drains. A stopped native smoke now asserts zero active polling. Launcher rejects owner state aliases/non-private directories and stops its children and active bootstrap/install operation on quit; asynchronous callbacks cannot launch children after shutdown begins. Native tests check that invalid state is refused before launching and children stop in the installed bundle.
- Retain a verified installer only when the build operator explicitly opts into an existing canonical owner-only directory. The exact bytes are SHA-256 checked during bounded streaming, written mode 0600, and atomically published locally without overwriting any earlier file. The CI default leaves the environment variable unset. No upload, release, provider sign-in, or peer use is required.
- Private handoff is not a public distribution workflow; installer must still be built, mounted, verified, relocated and reinstalled on native Apple Silicon. The optional output is not an independent proof of platform safety. Public distribution retains separate licensing and notice obligations.

## Commands

Portable, on pinned Node 24.24.0:
```sh
node --test --test-concurrency=1 packages/paradise-cli/*.test.mjs packages/social-network/native-package-policy.test.mjs
bash -n native/macos/prove-beta.sh
```

The same production resource stage can be exercised on Linux in an empty scratch directory:
```sh
stage="$(mktemp -d)"
bash native/macos/prove-beta.sh --stage-resources "$stage"
```
The build-time verifier uses Node's experimental VM module parser only for static dependency metadata; no evaluation or app runtime dependency is added. Actual packaged CLI startup is tested against that staged directory.

For an authorized private local build, create a canonical empty mode-0700 directory on the Mac and set `SANGUINE_PRIVATE_PACKAGE_DIR` when running the existing exact native proof. Only after every proof succeeds, the script copies the digest-matching `Paradise.dmg` there; it will refuse an existing filename or non-private/symlinked directory. Do not set this variable for ordinary public CI.

## Stage-specific portable results
18/18 tests passed, covering exact package staging, actual packaged CLI, missing/symlinked dependencies, unreviewed imports, leaked QA fixture, altered package digest, unsafe destination, dangling target, and concurrent no-overwrite handoff, plus existing CLI and package-policy tests. App-owned module inventory: 71 modules, 77 inventoried files, 512,419 bytes (excludes manual and native/pinned runtime binaries). Native Swift, DMG size and actual Mac process shutdown remain pending the integrated native gate.
