"""Synthetic private node-control process. Only fixed commands on owned stdin."""
import json
import pathlib
import socket
import sys

from local_node import LocalNode

def serving(node):
    with socket.socket() as sock:
        sock.settimeout(.3)
        return sock.connect_ex(("127.0.0.1", node.ws_port)) == 0

def main():
    if len(sys.argv) != 5:
        return 2
    binary, directory, ws, udp = sys.argv[1:]
    with LocalNode(binary, directory, int(ws), int(udp)) as node:
        def reply(ok=True):
            print(json.dumps({"ok":ok, **node.status(), "api_reachable":serving(node)}, separators=(",",":")), flush=True)
        while True:
            line = sys.stdin.buffer.readline(64)
            if not line:
                return 0
            try:
                if line == b"STATUS\n": pass
                elif line == b"START\n": node.start(approved=True)
                elif line == b"STOP\n": node.stop()
                elif line == b"QUIT\n":
                    node.stop()
                    reply()
                    return 0
                else:
                    return 2
                reply()
            except Exception:
                node.stop()
                reply(False)

if __name__ == "__main__":
    sys.exit(main())
