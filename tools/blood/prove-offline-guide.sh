#!/usr/bin/env bash
# Linux, exact approved binary. Does not download or install anything.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${BLOOD_BIN:?absolute path to verified Blood 0.0.23 Linux x86_64 compiler}"
test -x "$BLOOD_BIN"
test "$(sha256sum "$BLOOD_BIN" | cut -d' ' -f1)" = 94a976eface5c6d2aa6e47ecc67791e0efbd041c6cc01b56c430428855e3d654
HOME_DIR="$(mktemp -d)"
trap 'rm -rf -- "$HOME_DIR"' EXIT
# Fail closed if isolated network namespace cannot be established.
unshare -Urn env -i PATH=/usr/bin:/bin HOME="$HOME_DIR" bash -c '
set -euo pipefail
bin="$1"
version="$("$bin" --version)"
test "$version" = "blood 0.0.23 (#304e45c1, store vintage #ce5d0f30)"
echo "$version"
test "$(tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d " " | sort)" = lo
for topic in overview std language ownership effects bytes packages concurrency testing ui perf ffi style naming traps; do
  "$bin" guide "$topic" > "$HOME/guide-$topic"
  test -s "$HOME/guide-$topic"
done
printf "PASS: 15 actual compiler guide cards in an isolated network namespace (loopback only).\n"
' _ "$BLOOD_BIN"
