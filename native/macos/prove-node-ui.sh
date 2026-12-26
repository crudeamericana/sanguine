#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
: "${FREENET_BINARY:?verified Freenet v1.0.0 binary}"
TMP="$(mktemp -d)"
trap 'rm -rf -- "$TMP"' EXIT
mkdir -m 700 "$TMP/node"
export PATH="$(brew --prefix openssl@3)/bin:$PATH"
read -r WS UDP < <(PYTHONPATH="$ROOT/scripts" python3 -B - "$TMP/node" <<'PY'
import pathlib, socket, sys
import runpy, os
p = runpy.run_path(os.path.join(os.environ["PYTHONPATH"], "prove-network.py"))
p["keypair"](pathlib.Path(sys.argv[1])/"transport.key")
print(p["port"](socket.SOCK_STREAM),p["port"](socket.SOCK_DGRAM))
PY
)
swiftc -swift-version 5 -framework AppKit "$ROOT/native/macos/node-control.swift" -o "$TMP/node-control"
"$TMP/node-control" "$(command -v python3)" "$ROOT/scripts/native_node_control.py" "$FREENET_BINARY" "$TMP/node" "$WS" "$UDP" --smoke
python3 - "$WS" <<'PY'
import socket,sys
with socket.socket() as s:
    s.settimeout(.5)
    assert s.connect_ex(("127.0.0.1",int(sys.argv[1]))) != 0
PY
