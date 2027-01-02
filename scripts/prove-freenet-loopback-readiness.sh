#!/usr/bin/env bash
# No public egress or listener; fresh isolated fixture only.
set -euo pipefail
test "$#" = 3
test "$(uname -s)" = Darwin && test "$(uname -m)" = arm64
ROOT="$(cd "$(dirname "$0")" && pwd -P)"
/usr/bin/sandbox-exec -p '(version 1) (allow default) (deny network*) (allow network-inbound (local ip "localhost:*")) (allow network-outbound (remote ip "localhost:*"))' env PYTHONDONTWRITEBYTECODE=1 python3 "$ROOT/prove-freenet-loopback-readiness.py" "$@"
