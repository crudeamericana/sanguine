"""Trusted local node lifecycle for the isolated Mac proof; no public peers.
The application must obtain explicit user consent before start. Closing the
owner context stops the process; no launch agent or automatic restart.
"""
import os, pathlib, socket, stat, subprocess, time
from dataclasses import dataclass

@dataclass(frozen=True)
class NodePolicy:
    hosting_bytes: int = 64 * 1024 * 1024
    egress_bytes_per_second: int = 1_000_000

    def validate(self):
        if type(self.hosting_bytes) is not int or not 16*1024*1024 <= self.hosting_bytes <= 1024*1024*1024:
            raise ValueError("hosting budget outside supported bounds")
        if type(self.egress_bytes_per_second) is not int or not 65_536 <= self.egress_bytes_per_second <= 5_000_000:
            raise ValueError("egress limit outside supported bounds")

class LocalNode:
    def __init__(self, binary, directory, ws_port, net_port, *, gateway=None, policy=NodePolicy()):
        self.binary = pathlib.Path(binary)
        self.directory = pathlib.Path(directory)
        self.ws_port, self.net_port = ws_port, net_port
        self.gateway, self.policy = gateway, policy
        self.process = None
        policy.validate()
        if not self.binary.is_absolute() or not self.directory.is_absolute() or self.directory.is_symlink():
            raise ValueError("absolute private runtime paths required")
        info = self.directory.stat()
        if not stat.S_ISDIR(info.st_mode) or info.st_mode & 0o077 or info.st_uid != os.getuid():
            raise ValueError("private owner-only node directory required")
        if any(type(p) is not int or not 1024 <= p <= 65535 for p in (ws_port, net_port)):
            raise ValueError("invalid loopback ports")
        if gateway is not None:
            import re
            if not re.fullmatch(r"127\.0\.0\.1:[0-9]{4,5},[0-9a-f]{64}", gateway):
                raise ValueError("only explicit loopback test peer permitted")
            if not 1024 <= int(gateway.split(":")[1].split(",")[0]) <= 65535:
                raise ValueError("invalid peer port")

    def __enter__(self): return self
    def __exit__(self, *_): self.stop()

    @property
    def active(self):
        return self.process is not None and self.process.poll() is None

    def status(self):
        return {"state": "running" if self.active else "offline",
                "hosting_bytes": self.policy.hosting_bytes,
                "egress_bytes_per_second": self.policy.egress_bytes_per_second,
                "scope": "isolated-loopback"}

    def start(self, *, approved=False):
        if approved is not True:
            raise PermissionError("explicit local node consent required")
        if self.active:
            raise RuntimeError("node already running")
        d = str(self.directory)
        version = subprocess.run([str(self.binary), "--version"], check=True, capture_output=True, text=True, timeout=10)
        if "1.0.0 (7907b3fce619)" not in version.stdout:
            raise RuntimeError("unapproved runtime version")
        args = [str(self.binary), "network", "--config-dir", d, "--data-dir", d, "--log-dir", d,
                "--ws-api-address", "127.0.0.1", "--ws-api-port", str(self.ws_port),
                "--network-address", "127.0.0.1", "--network-port", str(self.net_port),
                "--public-network-address", "127.0.0.1", "--public-network-port", str(self.net_port),
                "--transport-keypair", str(self.directory/"transport.key"),
                "--skip-load-from-network", "--disable-auto-update", "--telemetry-enabled=false",
                "--otel-telemetry-enabled=false", "--min-number-of-connections", "1",
                "--max-number-of-connections", "4", "--max-hosting-disk", str(self.policy.hosting_bytes),
                "--total-bandwidth-limit", str(self.policy.egress_bytes_per_second)]
        args += ["--is-gateway"] if self.gateway is None else ["--gateway", self.gateway]
        self.process = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            env={"PATH":"/usr/bin:/bin", "HOME":d, "RUST_LOG":"warn"}, stdin=subprocess.DEVNULL)
        try:
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline:
                if not self.active:
                    raise RuntimeError("node exited before readiness")
                try:
                    with socket.create_connection(("127.0.0.1", self.ws_port), timeout=1):
                        return
                except OSError:
                    time.sleep(.25)
            raise RuntimeError("node readiness timed out")
        except BaseException:
            self.stop()
            raise

    def stop(self):
        p = self.process
        if p is not None:
            if p.poll() is None:
                p.terminate()
                try: p.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    p.kill()
                    p.wait(timeout=10)
            self.process = None
