"""Two actual isolated Freenet processes; no public gateway, telemetry or external peer.
Synthetic public board fixtures only. Key files are private, disposable, never printed."""
import json, os, pathlib, socket, subprocess, sys, tempfile, time
from contextlib import ExitStack
from local_node import LocalNode

def port(kind):
    with socket.socket(socket.AF_INET, kind) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]

def run(*args, **kw):
    return subprocess.run(args, check=True, **kw)

def keypair(path):
    # OpenSSL's RFC 8410 X25519 PKCS8 and SubjectPublicKeyInfo DER.
    # Confirm encoding before stripping DER frames.
    der = run("openssl", "genpkey", "-algorithm", "X25519", "-outform", "DER", capture_output=True).stdout
    if len(der) != 48 or der[:16] != bytes.fromhex("302e020100300506032b656e04220420"):
        raise RuntimeError("unexpected private-key encoding")
    pub = run("openssl", "pkey", "-inform", "DER", "-pubout", "-outform", "DER", input=der, capture_output=True).stdout
    if len(pub) != 44 or pub[:12] != bytes.fromhex("302a300506032b656e032100"):
        raise RuntimeError("unexpected public-key encoding")
    fd=os.open(path, os.O_CREAT|os.O_EXCL|os.O_WRONLY, 0o600)
    with os.fdopen(fd,"w") as f: f.write(der[-32:].hex())
    return pub[-32:].hex()

def stop(proc):
    if proc.poll() is not None: return
    proc.terminate()
    try: proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill(); proc.wait(timeout=10)

def wait_node(proc, ws):
    deadline=time.monotonic()+30
    while time.monotonic()<deadline:
        if proc.poll() is not None: raise RuntimeError("node exited before readiness")
        try:
            with socket.create_connection(("127.0.0.1",ws),timeout=1):return
        except OSError:time.sleep(.25)
    raise RuntimeError("node websocket did not become available")

def main():
    binary,cli,wasm=map(lambda a:str(pathlib.Path(a).resolve()),sys.argv[1:4])
    browser_mode=sys.argv[4:]==["--browser"]
    crypto_mode=sys.argv[4:]==["--crypto"]
    rooms_mode=sys.argv[4:]==["--rooms"]
    supervised=sys.argv[4:]==["--supervised"]
    with tempfile.TemporaryDirectory(prefix="sanguine-proof-") as tmp, ExitStack() as stack:
        root=pathlib.Path(tmp)
        os.chmod(root,0o700)
        ws=[port(socket.SOCK_STREAM) for _ in range(2)]
        net=[port(socket.SOCK_DGRAM) for _ in range(2)]
        dirs=[root/"a",root/"b"]
        for d in dirs:d.mkdir(mode=0o700)
        pub=[keypair(d/"transport.key") for d in dirs]
        assert pub[0]!=pub[1] and len(set(ws))==2 and len(set(net))==2
        controllers = [LocalNode(binary, dirs[i], ws[i], net[i], gateway=None if i==0 else f"127.0.0.1:{net[0]},{pub[0]}") for i in range(2)] if supervised else []
        if supervised:
            assert all(c.status()["state"]=="offline" and c.process is None for c in controllers)
            for c in controllers:
                stack.callback(c.stop)
                try: c.start()
                except PermissionError: pass
                else: raise AssertionError("unapproved node started")
                assert c.process is None
        def start(i):
            if supervised:
                c=controllers[i]
                c.start(approved=True)
                assert c.status()["state"]=="running"
                return c.process
            d=dirs[i]
            cmd=[binary,"network","--config-dir",str(d),"--data-dir",str(d),"--log-dir",str(d),
               "--ws-api-address","127.0.0.1","--ws-api-port",str(ws[i]),"--network-address","127.0.0.1",
               "--network-port",str(net[i]),"--public-network-address","127.0.0.1",
               "--public-network-port",str(net[i]),"--transport-keypair",str(d/"transport.key"),
               "--skip-load-from-network","--disable-auto-update","--telemetry-enabled=false",
               "--otel-telemetry-enabled=false","--min-number-of-connections","1","--max-number-of-connections","4",
               "--max-hosting-disk",str(64*1024*1024)]
            cmd += ["--is-gateway"] if i==0 else ["--gateway",f"127.0.0.1:{net[0]},{pub[0]}"]
            logfile=stack.enter_context(open(d/"proof.log","a"))
            proc=subprocess.Popen(cmd,stdout=logfile,stderr=subprocess.STDOUT,env={"PATH":os.environ.get("PATH","/usr/bin:/bin"),"HOME":str(d),"RUST_LOG":"info"})
            stack.callback(stop,proc)
            try:wait_node(proc,ws[i])
            except Exception:
                print((d/"proof.log").read_text()[-3000:],file=sys.stderr);raise
            return proc
        a=start(0); b=start(1)
        assert a.pid!=b.pid
        print(f"Independent processes ready: A pid={a.pid}, B pid={b.pid}; separate loopback APIs and storage.",flush=True)
        time.sleep(5)
        params=root/"public-params.json"
        if browser_mode:
            run("node","web/browser-proof.mjs",cli,wasm,f"127.0.0.1:{ws[0]}",f"127.0.0.1:{ws[1]}",str(params),timeout=300)
        elif rooms_mode:
            run("node","web/room-proof.mjs",cli,wasm,f"127.0.0.1:{ws[0]}",f"127.0.0.1:{ws[1]}",str(params),timeout=300)
        elif crypto_mode:
            run("node","web/crypto-proof.mjs",cli,wasm,f"127.0.0.1:{ws[0]}",f"127.0.0.1:{ws[1]}",str(params),timeout=300)
        else:
            run(cli,"proof",wasm,f"127.0.0.1:{ws[0]}",f"127.0.0.1:{ws[1]}",str(params),timeout=600)
        def view(i):
            return json.loads(run(cli,"read",f"127.0.0.1:{ws[i]}",wasm,str(params),capture_output=True,timeout=30).stdout)
        def digest(i):
            return json.loads(run(cli,"digest",f"127.0.0.1:{ws[i]}",wasm,str(params),capture_output=True,timeout=30).stdout)
        before=view(0); assert before==view(1)
        signed_digest=digest(0); assert signed_digest==digest(1)
        stop(a)
        assert before==view(1),"remaining peer failed to retain board"
        assert signed_digest==digest(1),"remaining peer lost signed history"
        a=start(0);time.sleep(5)
        assert before==view(0)==view(1),"restart divergence"
        assert signed_digest==digest(0)==digest(1),"restart signed state divergence"
        stop(a);stop(b)
        a=start(0);b=start(1);time.sleep(5)
        assert before==view(0)==view(1)
        assert signed_digest==digest(0)==digest(1),"full restart signed state divergence"
        if supervised:
            for c in controllers: c.stop()
            assert all(c.status()["state"]=="offline" and c.process is None for c in controllers)
            for p in ws:
                with socket.socket() as s:
                    s.settimeout(.5)
                    assert s.connect_ex(("127.0.0.1",p)) != 0, "node API still reachable after stop"
            print("PASS: explicit consent only; supervised local node stop closed APIs; configured hosting and egress budgets.",flush=True)
        print(f"PASS: remaining peer retained state; both peers recovered exact signed state after restart; digest {signed_digest['sha256']}",flush=True)
if __name__=="__main__":main()
