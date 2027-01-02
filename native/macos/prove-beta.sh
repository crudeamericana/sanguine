#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# Build both native surfaces only from the exact canonical presentation tokens.
node "$ROOT/tools/design/generate-native-theme.mjs" --check
# Staging is separately executable on Linux for exact portable QA; the full
# build below remains Apple Silicon only. The same function assembles both.
stage_resources(){
for d in vendor packages scripts examples tools native web; do mkdir -p "$RES/$d"; done
cp -R "$ROOT/vendor/blood" "$RES/vendor/"
# Small trusted web controller assets; the optional board CLI/WASM is not bundled by default.
cp "$ROOT/web/"{room-host.mjs,room-config.mjs,room-preview.mjs,server.mjs,command-adapter.mjs,index.html,app.js,identity.js,style.css} "$RES/web/"
cp -R "$ROOT/packages/"{app-framework,recall,coding-workspace,global-cleanup,browser-host,media-local,community-index,phase3-host} "$RES/packages/"
mkdir -p "$RES/packages/paradise-cli"
cp "$ROOT/packages/paradise-cli/"{cli,main}.mjs "$RES/packages/paradise-cli/"
mkdir -p "$RES/packages/agent-host"
cp "$ROOT/packages/agent-host/"{host,connections,ollama,acp,providers,hardware,mcp-local,heartbeat,local-bridge,draft-mcp,demo-bridge,chatgpt-plan,chatgpt-plan-host,provider-acp}.mjs "$RES/packages/agent-host/"
# Only production-intended local social modules. Never bundle synthetic preview/fixture/issuer tests.
mkdir "$RES/packages/social-network"
cp "$ROOT/packages/social-network/"{core,identity,feed,living-profile,publication,collaboration,achievements,cosmetics,recap,graph,private-state,vault,artifact-workflow,artifact-descriptor,creation-artifact,creation-capsule,board-transfer,protocol-endpoint,local-social-host,review-exchange,private-review-file,review-session-host,native-local-bridge}.mjs "$RES/packages/social-network/"
if find "$RES/packages/social-network" -type f \( -name "*fixture*" -o -name "*test*" -o -name "*preview*" -o -name "*proof*" \) | grep -q .; then echo "Synthetic social artifacts must not ship" >&2; exit 1; fi
# Only app-owned test/proof scripts are stripped from the disposable bundle; retain source runtime and notices.
find "$RES/packages" -type f \( -name "*.test.mjs" -o -name "prove-*.mjs" -o -name "prove.mjs" -o -name "*-proof.mjs" \) -delete
# Base distribution contains no model weights, Ollama, or packaged browser binary.
if find "$RES" -type f \( -name "*.gguf" -o -name "*.safetensors" -o -name "ollama" -o -name "chrome" \) | grep -q .; then echo "Unexpected optional runtime/weights in base package" >&2; exit 1; fi
cp "$ROOT/scripts/"{local_node.py,native_node_control.py} "$RES/scripts/"
cp -R "$ROOT/examples/first-blood-widget" "$RES/examples/"
mkdir -p "$RES/native/macos" "$RES/tools/blood" "$RES/docs"
cp "$ROOT/docs/"{blood-manual.lock,agent-onboarding.md,brand.md,design-system.md,standalone-terminal-cli.md} "$RES/docs/"
cp "$ROOT/native/macos/"{prepare-projection.mjs,bootstrap-local.mjs} "$RES/native/macos/"
cp "$ROOT/tools/blood/verify-manual.mjs" "$RES/tools/blood/"
cp "$ROOT/native/macos/runtime-lock.json" "$RES/RUNTIME-LOCK.json"
cp "$ROOT/AGENTS.md" "$RES/"
cat > "$RES/agent-manifest.json" <<'JSON'
{"protocol":"sanguine-agent-onboarding-v1","instructions":"AGENTS.md","blood":{"version":"0.0.23","compiler":"bin/blood","manual":"vendor/blood/0.0.23","hashManifest":"vendor/blood/0.0.23/manifest.json"},"example":"examples/first-blood-widget","permissions":"No ambient filesystem, network, execution or secret authority. Explicit host approval required."}
JSON
node --experimental-vm-modules "$ROOT/native/macos/verify-package.mjs" "$(cd "$RES" && pwd -P)"
}
if [[ "${1:-}" == --stage-resources ]]; then
  test "$#" = 2
  RES="$2";test -d "$RES";test -z "$(ls -A "$RES")"
  stage_resources
  exit 0
fi
test "$#" = 0
: "${BLOOD_BIN:?verified Blood 0.0.23 runtime}"
: "${FREENET_BINARY:?verified Freenet v1.0.0 runtime}"
: "${SANGUINE_NATIVE_OUTPUT:?verified native build output}"
test "$(uname -s)" = Darwin && test "$(uname -m)" = arm64
export MACOSX_DEPLOYMENT_TARGET=15.0
SOURCE_SHA="$(git -C "$ROOT" rev-parse HEAD)"
if [[ -n "${SANGUINE_PRIVATE_PACKAGE_DIR:-}" ]]; then
  test "${SANGUINE_EXPECTED_SOURCE_SHA:-}" = "$SOURCE_SHA"
  test "${PHASE3_TOOLS_SMOKE:-0}" = 1
  test -z "$(git -C "$ROOT" status --porcelain --untracked-files=all)"
fi
umask 022
TMP="$(mktemp -d)"
MOUNT="$TMP/mount";mkdir "$MOUNT"
trap 'hdiutil detach "$MOUNT" -quiet 2>/dev/null || true; rm -rf -- "$TMP"' EXIT
APP="$TMP/build/Paradise.app";RES="$APP/Contents/Resources"
mkdir -p "$APP/Contents/MacOS" "$RES/bin" "$TMP/downloads" "$TMP/install"
swiftc -swift-version 5 -target arm64-apple-macos15.0 -D PARADISE_INLINE_CANVAS -D PARADISE_HOSTED_COMMUNITY -D PARADISE_HOSTED_AGENT -D PARADISE_LOCAL_SEARCH -framework AppKit -framework AVKit -framework AVFoundation -framework WebKit -framework CryptoKit "$ROOT/native/macos/paradise-theme.swift" "$ROOT/native/macos/paradise-responsiveness.swift" "$ROOT/native/macos/phase3-tools.swift" "$ROOT/native/macos/social-local.swift" "$ROOT/native/macos/living-profile-view.swift" "$ROOT/native/macos/companion.swift" "$ROOT/native/macos/companion-pet-view.swift" "$ROOT/native/macos/paradise-search.swift" "$ROOT/native/macos/launcher.swift" "$ROOT/native/macos/paradise-exact-review.swift" -o "$APP/Contents/MacOS/Paradise"
swiftc -swift-version 5 -target arm64-apple-macos15.0 -framework AppKit "$ROOT/native/macos/paradise-theme.swift" "$ROOT/native/macos/terminal.swift" -o "$RES/bin/sanguine-terminal"
cp "$ROOT/packages/paradise-cli/paradise.sh" "$RES/bin/paradise";chmod 755 "$RES/bin/paradise"
swiftc -swift-version 5 -target arm64-apple-macos15.0 -framework AppKit -framework AVKit -framework AVFoundation -framework WebKit "$ROOT/native/macos/paradise-theme.swift" "$ROOT/native/macos/paradise-responsiveness.swift" "$ROOT/native/macos/phase3-tools.swift" "$ROOT/native/macos/paradise-exact-review.swift" -o "$RES/bin/phase3-tools"
swiftc -swift-version 5 -target arm64-apple-macos15.0 -framework AppKit "$ROOT/native/macos/paradise-theme.swift" "$ROOT/native/macos/node-control.swift" -o "$RES/bin/node-control"
swiftc -swift-version 5 -target arm64-apple-macos15.0 -framework AppKit -framework AVFoundation -framework CryptoKit "$ROOT/native/macos/paradise-theme.swift" "$ROOT/native/macos/social-local.swift" "$ROOT/native/macos/living-profile-view.swift" "$ROOT/native/macos/companion-pet-view.swift" "$ROOT/native/macos/paradise-exact-review.swift" -o "$RES/bin/social-local"
"$RES/bin/social-local" --living-profile-self-test
cp "$SANGUINE_NATIVE_OUTPUT/Sanguine" "$RES/bin/blood-canvas"
# QA-only proof executables stay outside the installed application.
# Build the companion from reviewed source; package verification must not depend on a prior smoke job side effect.
swiftc -swift-version 5 -target arm64-apple-macos15.0 -framework AppKit "$ROOT/native/macos/paradise-theme.swift" "$ROOT/native/macos/paradise-responsiveness.swift" "$ROOT/native/macos/companion.swift" "$ROOT/native/macos/companion-pet-view.swift" -o "$RES/bin/companion"
"$RES/bin/companion" --companion-pet-self-test
swiftc -swift-version 5 -target arm64-apple-macos15.0 -framework Security "$ROOT/native/macos/chatgpt-credential.swift" -o "$RES/bin/chatgpt-credential"
"$RES/bin/chatgpt-credential" --synthetic-test
cp "$BLOOD_BIN" "$RES/bin/blood";cp "$FREENET_BINARY" "$RES/bin/freenet"
BLOOD_HOME="$(cd "$(dirname "$BLOOD_BIN")" && pwd)"
# The upstream compiler distribution needs its adjacent standard store and share tree.
cp "$BLOOD_HOME/blood-dev" "$RES/bin/blood-dev"
cp -R "$BLOOD_HOME/std-store" "$BLOOD_HOME/share" "$RES/bin/"
mkdir "$RES/blood-notices"
cp "$BLOOD_HOME/"{LICENSE,README.md,THIRD-PARTY-NOTICES.md,UNICODE-LICENSE.txt} "$RES/blood-notices/"
cp -R "$SANGUINE_NATIVE_OUTPUT/sample-package" "$RES/sample-package"
stage_resources
cd "$TMP/downloads"
bash "$ROOT/native/macos/fetch-runtime.sh" node "$TMP/downloads/node.tar.gz"
tar -xzf node.tar.gz node-v24.24.0-darwin-arm64/bin/node node-v24.24.0-darwin-arm64/LICENSE
cp node-v24.24.0-darwin-arm64/bin/node "$RES/bin/node"
cp node-v24.24.0-darwin-arm64/LICENSE "$RES/NODE-LICENSE"
bash "$ROOT/native/macos/fetch-runtime.sh" python "$TMP/downloads/python.tar.gz"
python3 -c 'import tarfile; t=tarfile.open("python.tar.gz"); t.extractall(".",filter="data"); t.close()'
mv python "$RES/python"
curl -fLsS --max-time 60 'https://raw.githubusercontent.com/freenet/freenet-core/7907b3fce6199ba730b3f6558a6d8de9dae454c9/LICENSE.md' -o "$RES/FREENET-LICENSE.md"
cat > "$RES/RUNTIME-NOTICES.txt" <<'NOTICES'
PARADISE / written in blood. — Internal local beta (not publicly distributed).
Blood 0.0.23: https://github.com/anomalyco/blood/tree/f3fc22cb0beab5bef698feaf274a7d472deb61af (MIT license in vendor/blood/0.0.23).
Freenet 1.0.0: https://github.com/freenet/freenet-core/tree/7907b3fce6199ba730b3f6558a6d8de9dae454c9 (AGPLv3, separate unmodified runtime; source and notices required before distribution).
Node 24.24.0: https://nodejs.org/en/blog/release/v24.24.0/ (license included).
CPython 3.13.18: https://github.com/astral-sh/python-build-standalone/releases/tag/20261211 (portable runtime and bundled notices).
No developer notarization, deployment or public release.
NOTICES
test "$("$RES/bin/node" --version)" = v24.24.0
test "$("$RES/python/bin/python3" --version)" = 'Python 3.13.18'
case "$("$RES/bin/blood" --version)" in 'blood 0.0.23 '*) ;; *) exit 1;; esac
case "$("$RES/bin/freenet" --version)" in *"1.0.0 (7907b3fce619)"*) ;; *) exit 1;; esac
node --input-type=module - "$RES" "$SOURCE_SHA" "${SANGUINE_EXPECTED_SOURCE_SHA:-}" <<'JS'
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
const [root,source,expected]=process.argv.slice(2);
if(!/^[a-f0-9]{40}$/.test(source))throw Error('Invalid build source SHA');
writeFileSync(join(root,'BUILD-PROVENANCE.json'),JSON.stringify({format:'paradise.macos.build.v1',source,target:'arm64-apple-macos15.0',runtimeLock:'RUNTIME-LOCK.json',inputPath:expected===source?'canonical driver':'operator-verified inputs',signing:'ad-hoc private beta'},null,2)+'\n',{flag:'wx'});
JS
node --input-type=module - "$ROOT" "$RES/cleanup-seed.blood" <<'JS'
import fs from "node:fs";import path from "node:path";import {pathToFileURL} from "node:url";
const {FIXTURE_DUPLICATE}=await import(pathToFileURL(path.join(process.argv[2],"packages/global-cleanup/cleanup.mjs")));
fs.writeFileSync(process.argv[3],fs.readFileSync(path.join(process.argv[2],"examples/first-blood-widget/main.blood"),"utf8")+FIXTURE_DUPLICATE);
JS
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleExecutable</key><string>Paradise</string><key>CFBundleIdentifier</key><string>io.inseros.sanguine</string><key>CFBundleName</key><string>Paradise</string><key>CFBundleDisplayName</key><string>Paradise</string><key>CFBundleVersion</key><string>1</string><key>CFBundleShortVersionString</key><string>0.1.0</string><key>CFBundlePackageType</key><string>APPL</string><key>NSHighResolutionCapable</key><true/><key>LSMinimumSystemVersion</key><string>15.0</string><key>LSArchitecturePriority</key><array><string>arm64</string></array><key>LSRequiresNativeExecution</key><true/></dict></plist>
PLIST
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"
SIGNED_APP="$(cd "$APP" && pwd -P)"
INVENTORY="$TMP/signed-app-inventory.json"
node "$ROOT/native/macos/bundle-inventory.mjs" capture "$SIGNED_APP" "$INVENTORY"
node "$ROOT/native/macos/macho-audit.mjs" "$SIGNED_APP" "$INVENTORY"
ln -s /Applications "$TMP/build/Applications"
node "$ROOT/native/macos/bundle-inventory.mjs" layout "$(cd "$TMP/build" && pwd -P)"
hdiutil create -quiet -fs HFS+ -format UDZO -volname Paradise -srcfolder "$TMP/build" "$TMP/Paradise.dmg"
hdiutil verify "$TMP/Paradise.dmg"
DMG_SHA="$(shasum -a 256 "$TMP/Paradise.dmg" | awk '{print $1}')"
printf '%s  Paradise.dmg\n' "$DMG_SHA"
stat -f "Compressed DMG bytes: %z" "$TMP/Paradise.dmg"
echo "Installed resource component sizes (KiB):"; du -sk "$RES"/* | sort -nr
hdiutil attach "$TMP/Paradise.dmg" -readonly -nobrowse -owners on -mountpoint "$MOUNT" -quiet
node "$ROOT/native/macos/bundle-inventory.mjs" layout "$(cd "$MOUNT" && pwd -P)"
node "$ROOT/native/macos/bundle-inventory.mjs" compare "$(cd "$MOUNT/Paradise.app" && pwd -P)" "$INVENTORY"
codesign --verify --deep --strict "$MOUNT/Paradise.app"
ditto "$MOUNT/Paradise.app" "$TMP/install/Paradise.app"
hdiutil detach "$MOUNT" -quiet
INST="$TMP/install/Paradise.app";R="$(cd "$INST/Contents/Resources" && pwd -P)"
codesign --verify --deep --strict "$INST"
node "$ROOT/native/macos/bundle-inventory.mjs" compare "$(cd "$INST" && pwd -P)" "$INVENTORY"
"$R/bin/node" --experimental-vm-modules "$ROOT/native/macos/verify-package.mjs" "$R"
if [[ "${PHASE3_TOOLS_SMOKE:-0}" == 1 ]]; then
  PARADISE_RESOURCES="$R" bash "$ROOT/native/macos/prove-phase3-tools.sh"
  PARADISE_RESOURCES="$R" bash "$ROOT/native/macos/prove-phase3-agent.sh"
fi
STATE="$TMP/user-state";mkdir -m 700 "$STATE";STATE="$(cd "$STATE" && pwd -P)"
OFFLINE=(sandbox-exec -p '(version 1) (allow default) (deny network*)')
# First-run launcher must reject a symlink or non-private owner state before
# creating any nested workspace or launching any child.
L_BAD="$TMP/launcher-preflight";mkdir -m 700 "$L_BAD" "$L_BAD/target"
ln -s "$L_BAD/target" "$L_BAD/alias"
mkdir -m 755 "$L_BAD/public"
for bad in "$L_BAD/alias" "$L_BAD/public"; do
  if "${OFFLINE[@]}" "$INST/Contents/MacOS/Paradise" --package-smoke "$bad"; then
    echo "Launcher accepted unsafe root" >&2;exit 1
  else test "$?" = 3;fi
done
test ! -e "$L_BAD/target/workspace"
mkdir -m 700 "$L_BAD/owner"
ln -s "$L_BAD/target" "$L_BAD/owner/workspace"
if "${OFFLINE[@]}" "$INST/Contents/MacOS/Paradise" --package-smoke "$L_BAD/owner"; then
  echo "Launcher accepted symlink workspace" >&2;exit 1
else test "$?" = 3;fi
PROFILE_STATE="$TMP/profile-smoke";mkdir -m 700 "$PROFILE_STATE";PROFILE_STATE="$(cd "$PROFILE_STATE" && pwd -P)"
"${OFFLINE[@]}" "$R/bin/social-local" --living-profile-smoke "$R/bin/node" "$R/packages/social-network/native-local-bridge.mjs" "$PROFILE_STATE"
"${OFFLINE[@]}" "$INST/Contents/MacOS/Paradise" --package-smoke "$STATE"
PARADISE_HOME="$STATE" "${OFFLINE[@]}" "$R/bin/paradise" status
PARADISE_HOME="$STATE" "${OFFLINE[@]}" "$R/bin/paradise" list
"${OFFLINE[@]}" "$R/bin/sanguine-terminal" --self-test
# Adversarial preflight: every invalid path must refuse before shell spawn.
expect_terminal_refusal(){
  local stage="$1" owner="$2" cli="$3" out status
  if out="$("$R/bin/sanguine-terminal" --pty-smoke "$owner" "$cli" 2>&1)"; then
    echo "Terminal unexpectedly accepted an invalid preflight fixture" >&2; return 1
  else status=$?; fi
  test "$status" = 2
  printf '%s\n' "$out" | grep -Fx "Terminal preflight refused: $stage"
}
BAD="$(mktemp -d "$TMP/terminal-preflight.XXXXXXXX")";BAD="$(cd "$BAD" && pwd -P)"
mkdir -m 700 "$BAD/bad-mode" "$BAD/alias" "$BAD/wrong-bin"
mkdir -m 755 "$BAD/bad-mode/terminal"
ln -s "$STATE/terminal" "$BAD/alias/terminal"
ln -s "$R/bin/paradise" "$BAD/wrong-bin/paradise"
expect_terminal_refusal owner-terminal-directory "$BAD/bad-mode/terminal" "$R/bin/paradise"
expect_terminal_refusal owner-terminal-directory "$BAD/alias/terminal" "$R/bin/paradise"
expect_terminal_refusal cli-path-canonical "$STATE/terminal" "$BAD/wrong-bin/paradise"
rm "$BAD/wrong-bin/paradise";cp "$R/bin/paradise" "$BAD/wrong-bin/paradise";chmod 755 "$BAD/wrong-bin/paradise"
expect_terminal_refusal cli-sibling "$STATE/terminal" "$BAD/wrong-bin/paradise"
echo "Native terminal PTY smoke (canonical owner and installed resource paths)"
"$R/bin/sanguine-terminal" --pty-smoke "$STATE/terminal" "$R/bin/paradise"
cd "$STATE/workspace"
(umask 077; printf 'sanguine-theme-v1:dark\n' > selected-theme.txt)
"${OFFLINE[@]}" "$SANGUINE_NATIVE_OUTPUT/native-smoke"
test "$(cat layout.txt)" = "sanguine-layout-v1:11"
"${OFFLINE[@]}" "$SANGUINE_NATIVE_OUTPUT/first-widget" | grep -F 'Sample checklist: 3/4 ready'
cd "$R";"${OFFLINE[@]}" "$R/bin/node" tools/blood/verify-manual.mjs
"${OFFLINE[@]}" "$R/bin/blood" guide >/dev/null
"${OFFLINE[@]}" "$R/bin/companion" --demo-smoke "$R/bin/node" "$R/packages/agent-host/demo-bridge.mjs"
# Shell Recall must remain locked with no vault bytes; standalone smoke owns a separate synthetic fixture.
test ! -e "$STATE/recall/recall.v1.enc"
RECALL_SMOKE="$TMP/recall-smoke";mkdir -m 700 "$RECALL_SMOKE";RECALL_SMOKE="$(cd "$RECALL_SMOKE" && pwd -P)"
"${OFFLINE[@]}" "$R/bin/companion" --recall-smoke "$R/bin/node" "$R/packages/recall/native-bridge.mjs" "$RECALL_SMOKE"
mkdir -m 700 "$STATE/node"
PORTS="$("$R/bin/node" "$R/native/macos/bootstrap-local.mjs" "$STATE/node")"
WS="$( "$R/bin/node" -e 'console.log(JSON.parse(process.argv[1]).ws)' "$PORTS")"
UDP="$( "$R/bin/node" -e 'console.log(JSON.parse(process.argv[1]).port)' "$PORTS")"
"$R/bin/node-control" "$R/python/bin/python3" "$R/scripts/native_node_control.py" "$R/bin/freenet" "$STATE/node" "$WS" "$UDP" --smoke
mkdir -m 700 "$STATE/code" "$STATE/cleanup-seeded" "$STATE/cleanup-clean"
cp "$R/examples/first-blood-widget/"{main.blood,package.blood} "$STATE/code/"
cp "$R/examples/first-blood-widget/"{main.blood,package.blood} "$STATE/cleanup-seeded/"
cp "$R/examples/first-blood-widget/"{main.blood,package.blood} "$STATE/cleanup-clean/"
cp "$R/cleanup-seed.blood" "$STATE/cleanup-seeded/main.blood"
"${OFFLINE[@]}" "$R/bin/companion" --coding-smoke "$R/bin/node" "$R/packages/coding-workspace/native-bridge.mjs" "$STATE/code" "$R/bin/blood" "$R/examples/first-blood-widget/main.blood"
cmp "$STATE/code/main.blood" "$R/examples/first-blood-widget/main.blood"
"${OFFLINE[@]}" "$R/bin/companion" --cleanup-smoke "$R/bin/node" "$R/packages/global-cleanup/native-bridge.mjs" "$STATE/cleanup-seeded" "$STATE/cleanup-clean" "$R/bin/blood" "$R/examples/first-blood-widget/main.blood"
cmp "$STATE/cleanup-seeded/main.blood" "$R/cleanup-seed.blood"
cmp "$STATE/cleanup-clean/main.blood" "$R/examples/first-blood-widget/main.blood"
# Reinstall relocated bundle with incremented build number, same source/data schema.
mkdir "$TMP/upgrade";ditto "$INST" "$TMP/upgrade/Paradise.app"
UP="$TMP/upgrade/Paradise.app"
/usr/libexec/PlistBuddy -c 'Set :CFBundleVersion 2' "$UP/Contents/Info.plist"
codesign --force --deep --sign - "$UP";codesign --verify --deep --strict "$UP"
"${OFFLINE[@]}" "$UP/Contents/MacOS/Paradise" --package-smoke "$STATE"
test "$(cat "$STATE/workspace/layout.txt")" = "sanguine-layout-v1:11"
test "$(cat "$STATE/workspace/approved-widget.txt")" = "Sample checklist: 3/4 ready"
echo "PASS: real mounted and relocated ad-hoc DMG, bundled runtimes/manual, installed native workspace, local node/companion/recall, same-schema reinstall retained exact workspace state; no publication."

# Optional explicit owner-only local build handoff. CI leaves this unset; the
# package is never sent to a public artifact store. Run only after every proof.
node "$ROOT/native/macos/bundle-inventory.mjs" compare "$(cd "$INST" && pwd -P)" "$INVENTORY"
codesign --verify --deep --strict "$INST"
test "$(shasum -a 256 "$TMP/Paradise.dmg" | awk '{print $1}')" = "$DMG_SHA"
if [[ -n "${SANGUINE_PRIVATE_PACKAGE_DIR:-}" ]]; then
  test "$(git -C "$ROOT" rev-parse HEAD)" = "$SOURCE_SHA"
  test -z "$(git -C "$ROOT" status --porcelain --untracked-files=all)"
  "$R/bin/node" "$ROOT/native/macos/private-package.mjs" "$TMP/Paradise.dmg" "$SANGUINE_PRIVATE_PACKAGE_DIR" "$DMG_SHA"
fi
