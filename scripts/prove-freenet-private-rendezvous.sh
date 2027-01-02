#!/usr/bin/env bash
# No public egress or listener; operator-supplied exact pinned binaries only.
set -euo pipefail
test "$#" = 9
test "$(uname -s)" = Darwin && test "$(uname -m)" = arm64
ROOT="$(cd "$(dirname "$0")" && pwd -P)"
/usr/bin/sandbox-exec -p '(version 1) (allow default) (deny network*) (allow network-inbound (local ip "localhost:*")) (allow network-outbound (remote ip "localhost:*"))' python3 -E -B "$ROOT/prove-freenet-private-rendezvous.py" "$@"
