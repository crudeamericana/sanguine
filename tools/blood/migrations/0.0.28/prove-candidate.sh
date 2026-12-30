#!/usr/bin/env bash
# Run the verified official compiler on exact first-party candidate fixtures only.
# Native GUI, full Mac packaging, and release approval are separate gates.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
mode="${1:---native}"
case "$mode" in --native|--source-check|--vm-diagnostic) ;; *) echo "Usage: $0 [--native|--source-check|--vm-diagnostic]" >&2; exit 2;; esac
test "$#" -le 1
: "${BLOOD_ARCHIVE:?Provide the official 0.0.28 release archive for this platform}"
archive="$(cd "$(dirname "$BLOOD_ARCHIVE")" && pwd)/$(basename "$BLOOD_ARCHIVE")"
case "$(uname -s)/$(uname -m)" in
  Linux/x86_64) platform=linux-x86_64; OFFLINE=(unshare -Urn);;
  Linux/aarch64) platform=linux-arm64; OFFLINE=(unshare -Urn);;
  Darwin/arm64) platform=macos-arm64; OFFLINE=(sandbox-exec -p '(version 1) (allow default) (deny network*)');;
  *) echo "Unsupported candidate host" >&2; exit 1;;
esac
if [[ "$(uname -s)" = Linux ]] && ! unshare -Urn true; then
  test "${GITHUB_ACTIONS:-}" = true
  OFFLINE=(sudo -n unshare --net -- setpriv --reuid "$(id -u)" --regid "$(id -g)" --clear-groups --no-new-privs)
fi
node "$HERE/prepare.mjs" --verify
node --input-type=module - "$HERE/manifest.json" "$platform" "$archive" <<'JS'
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
const [, , manifest, platform, archive] = process.argv;
const expected = JSON.parse(readFileSync(manifest, 'utf8')).assets[platform].sha256;
const hash = createHash('sha256');
for await (const chunk of createReadStream(archive)) hash.update(chunk);
if (hash.digest('hex') !== expected) throw new Error('Compiler archive SHA256 mismatch');
JS
TMP="$(mktemp -d)"
trap 'rm -rf -- "$TMP"' EXIT
mkdir -m 700 "$TMP/compiler" "$TMP/home"
tar -xzf "$archive" -C "$TMP/compiler"
bin="$TMP/compiler/blood"
node "$HERE/prepare.mjs" "$TMP/candidate"
# Absolute trusted system clang; do not fake native proof without it.
CLANG="$(command -v clang || true)"
if [[ "$mode" = --native ]]; then test -x "$CLANG"; fi
ENV=(env -i HOME="$TMP/home" PATH=/usr/bin:/bin BLOOD_TOOLCHAIN=local BLOOD_TOOLCHAIN_AUTO=0 BLOOD_NO_VERDICT_CACHE=1 GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0)
if [[ -n "$CLANG" ]]; then ENV+=(BLOOD_CC="$CLANG"); fi
PROXY_ENV=(GIT_TERMINAL_PROMPT=0)
for key in HTTPS_PROXY HTTP_PROXY SSL_CERT_FILE NO_PROXY; do
  if [[ -n "${!key:-}" ]]; then PROXY_ENV+=("$key=${!key}"); fi
done
# Fetch only the checked-in official package closure, using managed proxy routing
# if present. No account credentials or personal Git configuration are forwarded.
cd "$TMP/candidate/native/macos"
"${ENV[@]}" "${PROXY_ENV[@]}" "$bin" pkg fetch
cmp "$HERE/native-macos/package.lock" package.lock
run_offline() {
  "${OFFLINE[@]}" "${ENV[@]}" BLOOD_OFFLINE=1 "$bin" "$@"
}
run_offline --version
run_offline check
run_offline lint
# Real host effects in two tests require the native test engine.
if [[ "$mode" = --native ]]; then
  run_offline test --engine native
elif [[ "$mode" = --vm-diagnostic ]]; then
  # This can refuse host-effect tests; never label a partial run as pass.
  run_offline test --engine vm
fi
cd "$TMP/candidate/examples/first-blood-widget"
run_offline check
run_offline test --engine vm
if [[ "$mode" = --native ]]; then
  echo "PASS: isolated candidate Blood check, lint, native and widget tests. This is not Mac GUI or installer acceptance."
elif [[ "$mode" = --source-check ]]; then
  echo "PASS: isolated candidate source check, lint and widget VM only. Native tests remain held."
else
  echo "PASS: isolated candidate VM diagnostic and widget VM. Native tests remain held."
fi
