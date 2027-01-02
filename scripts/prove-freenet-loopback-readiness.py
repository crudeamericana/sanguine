"""Operator-only readiness probe under explicit localhost-only macOS sandbox.
No contract publication or claim of replicated contents; synthetic keys only.
"""
import hashlib, importlib.util, json, os, pathlib, re, socket, stat, subprocess, sys, time
from local_node import LocalNode


def main():
    if sys.platform != 'darwin' or os.uname().machine != 'arm64' or len(sys.argv)!=4:
        raise ValueError('Apple Silicon loopback operator only')
    binary, expected, root = pathlib.Path(sys.argv[1]), sys.argv[2], pathlib.Path(sys.argv[3])
    if not binary.is_absolute() or binary.resolve(strict=True)!=binary or not root.is_absolute() or root.resolve(strict=True)!=root:
        raise ValueError('canonical private paths required')
    bs=binary.stat();rs=root.stat()
    if not stat.S_ISREG(bs.st_mode) or bs.st_uid!=os.getuid() or stat.S_IMODE(bs.st_mode)!=0o700 or not 0<bs.st_size<=128*1024**2 or not re.fullmatch(r'[a-f0-9]{64}',expected):
        raise ValueError('owner-only exact pinned binary required')
    with binary.open('rb') as f:
        if hashlib.file_digest(f,'sha256').hexdigest()!=expected: raise ValueError('runtime digest mismatch')
    if not stat.S_ISDIR(rs.st_mode) or rs.st_uid!=os.getuid() or stat.S_IMODE(rs.st_mode)!=0o700 or any(root.iterdir()):
        raise ValueError('fresh owner-only fixture root required')
    os.umask(0o077)
    spec=importlib.util.spec_from_file_location('network_proof',pathlib.Path(__file__).with_name('prove-network.py'))
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
    dirs=[root/'origin',root/'recipient']
    for d in dirs:d.mkdir(mode=0o700)
    pubs=[m.keypair(d/'transport.key') for d in dirs]
    assert pubs[0]!=pubs[1]
    ws=[m.port(socket.SOCK_STREAM) for _ in range(2)];net=[m.port(socket.SOCK_DGRAM) for _ in range(2)]
    if len(set(ws))!=2 or len(set(net))!=2: raise RuntimeError('ports not distinct')
    nodes=[LocalNode(str(binary),dirs[0],ws[0],net[0]),LocalNode(str(binary),dirs[1],ws[1],net[1],gateway=f'127.0.0.1:{net[0]},{pubs[0]}')]
    try:
        for node in nodes:
            try:node.start()
            except PermissionError:pass
            else:raise RuntimeError('unapproved start')
            assert node.process is None
        for node in nodes:node.start(approved=True)
        assert nodes[0].process.pid!=nodes[1].process.pid
        time.sleep(5)
        assert all(n.active for n in nodes)
        for port in ws:
            with socket.create_connection(('127.0.0.1',port),timeout=2):pass
    finally:
        for node in nodes:node.stop()
        for port in ws:
            with socket.socket() as s:
                s.settimeout(1);assert s.connect_ex(('127.0.0.1',port))!=0
    observed=[]
    for i,d in enumerate(dirs):
        logs=[p for p in d.glob('freenet.*.log') if not p.name.startswith('freenet.error.')]
        # No log content or synthetic keys emitted. A reciprocal peer listener
        # marker during shutdown is transport lifecycle evidence only.
        observed.append(any('peer_connection_listener channel closed' in line and f'to=127.0.0.1:{net[1-i]}' in line
                            for p in logs if p.stat().st_size<=1_048_576 for line in p.read_text().splitlines()))
    report={'format':'paradise.freenet.loopback-readiness.v1','runtime':'1.0.0 (7907b3fce619)','binarySHA256':expected,
            'scope':'two independent local APIs and transport lifecycle only','explicitStart':True,'independentNodeProcesses':True,'localAPIsReady':True,'stoppedAndAPIsClosed':True,
            'reciprocalConnectionListenerObserved':all(observed),'contractPublication':False,'capsuleDeliveryOverFreenet':False,'publicNetwork':False,'livePeer':False}
    with (root/'readiness.json').open('x') as f:json.dump(report,f,indent=2);f.write('\n')
    print(json.dumps(report,indent=2))

if __name__=='__main__':
    try:main()
    except Exception as e:print(str(e),file=sys.stderr);sys.exit(1)
