"""Actual isolated two-node Freenet contract capsule delivery and restart.
No user state, public gateway, UI integration, keys or capsule bytes emitted.
"""
import select,hashlib,importlib.util,json,os,pathlib,re,socket,stat,subprocess,sys,time
from local_node import LocalNode

ROOT=pathlib.Path(__file__).resolve().parent.parent

def checked(path,expected,cap,executable=False):
    p=pathlib.Path(path);assert p.is_absolute() and p.resolve(strict=True)==p
    s=p.stat();assert stat.S_ISREG(s.st_mode) and s.st_uid==os.getuid() and 0<s.st_size<=cap and s.st_mode&0o077==0
    assert not executable or os.access(p,os.X_OK)
    assert re.fullmatch(r'[0-9a-f]{64}',expected)
    with p.open('rb') as f:assert hashlib.file_digest(f,'sha256').hexdigest()==expected
    return p

def run(args,*,data=None,timeout=35):
    return subprocess.run(list(map(str,args)),check=True,input=data,capture_output=True,timeout=timeout)

def main():
    if sys.platform!='darwin' or os.uname().machine!='arm64' or len(sys.argv)!=10:raise ValueError('Apple Silicon isolated proof only')
    binary,cli,wasm=(checked(sys.argv[i],sys.argv[i+1],cap,exe) for i,cap,exe in [(1,128*1024**2,True),(3,32*1024**2,True),(5,8*1024**2,False)])
    node=pathlib.Path(sys.argv[7]);assert node.is_absolute() and node.resolve(strict=True)==node and run([node,'--version']).stdout==b'v24.24.0\n'
    source=sys.argv[8];assert re.fullmatch(r'[0-9a-f]{40}',source)
    assert run(['/usr/bin/git','-C',ROOT,'rev-parse','HEAD']).stdout.decode().strip()==source
    assert not run(['/usr/bin/git','-C',ROOT,'status','--porcelain','--untracked-files=all']).stdout
    tree=run(['/usr/bin/git','-C',ROOT,'rev-parse','HEAD^{tree}']).stdout.decode().strip()
    root=pathlib.Path(sys.argv[9]);assert root.is_absolute() and root.resolve(strict=True)==root
    st=root.stat();assert stat.S_ISDIR(st.st_mode) and st.st_uid==os.getuid() and stat.S_IMODE(st.st_mode)==0o700 and not any(root.iterdir())
    os.umask(0o077)
    spec=importlib.util.spec_from_file_location('network_proof',ROOT/'scripts/prove-network.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
    f=root/'fixture';f.mkdir(mode=0o700)
    endpoints=[subprocess.Popen([node,ROOT/'scripts/freenet-pinned-endpoint.mjs',role,f],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True) for role in ['sender','recipient']]
    def result(i):
        pipe=endpoints[i].stdout
        assert select.select([pipe],[],[],15)[0], 'endpoint timeout'
        line=pipe.readline(16385);assert 0<len(line)<=16384 and line.endswith('\n')
        return json.loads(line)
    def rpc(i,q,denied=False):
        endpoints[i].stdin.write(json.dumps(q,separators=(',',':'))+'\n');endpoints[i].stdin.flush()
        r=result(i);assert (r.get('denied') is True)==denied, 'unexpected endpoint result'
        return r
    try:
        hello=[result(i) for i in range(2)]
        assert [h['role'] for h in hello]==['sender','recipient'] and all(h['ready'] for h in hello)
        assert endpoints[0].pid!=endpoints[1].pid and hello[0]['publicKey']!=hello[1]['publicKey']
        for i in range(2):assert rpc(i,{'op':'pin','peer':hello[1-i]['publicKey']})['pinned']
        # Explicitly selected public pins, not automatic network-address trust.
        def discover(old=None):
            challenge=rpc(0,{'op':'challenge'})
            if old:rpc(0,{'op':'admit','card':old['card'],'approvedId':old['id']},denied=True)
            card=rpc(1,{'op':'advertise','challenge':challenge['challenge'],'approvedId':challenge['id']})
            rpc(0,{'op':'admit','card':card['card'],'approvedId':'0'*64},denied=True)
            admitted=rpc(0,{'op':'admit','card':card['card'],'approvedId':card['id']})
            assert admitted['admitted']==card['id'] and admitted['generation']==(2 if old else 1)
            rpc(0,{'op':'admit','card':card['card'],'approvedId':card['id']},denied=True)
            return card
        first=discover()
        def preview(name):
            o=rpc(0,{'op':'make','name':name})
            q={'op':'preview','name':name,**o}
            review=rpc(1,q)['review'];rpc(1,q,denied=True)
            return o,review,q
        cancelled,_,cancelq=preview('cancelled')
        assert rpc(1,{'op':'cancel','name':'cancelled'})['cancelled'];rpc(1,cancelq,denied=True)
        rpc(1,{'op':'accept','name':'cancelled','approvedDigest':'0'*64},denied=True)
        assert not (f/'cancelled'/'params.json').exists()
        originals={}
        def transfer(name):
            o,review,q=preview(name)
            consent=rpc(1,{'op':'accept','name':name,'approvedDigest':review['digest']})
            rpc(1,{'op':'accept','name':name,'approvedDigest':review['digest']},denied=True)
            grant={'op':'authorize','name':name,**consent}
            original=rpc(0,grant);assert original['authorized'] and original['originalDigest']==review['digest'] and original['originalSize']==review['size']
            rpc(0,grant,denied=True);originals[name]=original
            return q
        oldinvite=transfer('creation')
        def rotate_and_transfer():
            second=discover(first)
            assert first['card']['payload']['binding']['encryption']!=second['card']['payload']['binding']['encryption']
            rpc(1,oldinvite,denied=True)
            transfer('board')
            print('Approved directed encryption-key rotation after first actual delivery; stale discovery and invitation denied.',flush=True)
        print('Distinct endpoint processes: pinned challenge and exact approval; replayed or cancelled preview never admitted.',flush=True)
        prove(binary,cli,wasm,source,tree,root,f,rpc,m,originals,rotate_and_transfer)
    finally:
        for ep in endpoints:
            ep.stdin.close()
            try:ep.wait(timeout=3)
            except subprocess.TimeoutExpired:ep.kill();ep.wait()
        assert all(ep.returncode==0 for ep in endpoints)

def prove(binary,cli,wasm,source,tree,root,f,rpc,m,originals,rotate_and_transfer):
    dirs=[root/'origin',root/'recipient']
    for d in dirs:d.mkdir(mode=0o700)
    pub=[m.keypair(d/'transport.key') for d in dirs];assert pub[0]!=pub[1]
    ws=[m.port(socket.SOCK_STREAM) for _ in range(2)];net=[m.port(socket.SOCK_DGRAM) for _ in range(2)];assert len(set(ws))==len(set(net))==2
    nodes=[LocalNode(str(binary),dirs[0],ws[0],net[0]),LocalNode(str(binary),dirs[1],ws[1],net[1],gateway=f'127.0.0.1:{net[0]},{pub[0]}')]
    names=['creation','board'];metadata={};expected={};receipts={}
    def load(name):
        folder=f/name;expected[name]=(folder/'ciphertext.bin').read_bytes();metadata[name]=json.loads((folder/'params.json').read_text())['descriptor'];assert 16<len(expected[name])<=65552
    load('creation')
    def request(i,name,op,data=None,timeout=35):return run([cli,op,f'127.0.0.1:{ws[i]}',wasm,f/name/'params.json'],data=data,timeout=timeout)
    def observed_reason(i,reason):
        # Actual node-side WASM rejection, not a transport error or timeout.
        deadline=time.monotonic()+2
        while time.monotonic()<deadline:
            if any(reason in p.read_text() for p in dirs[i].glob('freenet.*.log') if p.stat().st_size<=2*1024**2):return True
            time.sleep(.05)
        return False

    def receive(i,name,phase):
        # Bounded convergence polling; credentials and log contents never emitted.
        deadline=time.monotonic()+90;last=None
        while time.monotonic()<deadline:
            try:
                result=request(i,name,'read',timeout=min(35,max(1,deadline-time.monotonic())))
            except (subprocess.CalledProcessError,subprocess.TimeoutExpired) as e:
                last=e;time.sleep(.5);continue
            raw=result.stdout
            if raw!=expected[name]:raise RuntimeError('exact replicated bytes changed')
            path=f/name/f'{phase}-{i}.bin'
            with path.open('xb') as o:o.write(raw)
            receipt=rpc(1,{'op':'read','name':name,'path':str(path)})
            assert receipt['digest']==originals[name]['originalDigest'] and receipt['size']==originals[name]['originalSize']
            assert receipt['ciphertextDigest']==bytes(metadata[name]['digest']).hex() and receipt['wrongKeyRejected'] and receipt['wrongSessionRejected'] and receipt['signatureVerified'] and not receipt['retained'] and not receipt['placed'] and not receipt['executed']
            receipts[name]=receipt;return
        if last is not None:
            detail=(getattr(last,'stderr',None) or b'').decode(errors='replace')[-500:]
            raise RuntimeError(f'bounded {name} {phase} convergence failed: {detail}')
        raise RuntimeError('bounded convergence failed')
    try:
        for n in nodes:
            try:n.start()
            except PermissionError:pass
            else:raise RuntimeError('unapproved start')
            assert n.process is None
        for n in nodes:n.start(approved=True)
        assert nodes[0].process.pid!=nodes[1].process.pid;time.sleep(5)
        print('Two isolated pinned Freenet processes ready.',flush=True)
        invalid=json.loads((f/'creation'/'params.json').read_text());invalid['accept_signature'][0]^=1
        bad_param=f/'creation'/'invalid-consent.json'
        with bad_param.open('x') as o:json.dump(invalid,o)
        denied=run([cli,'probe-invalid-params',f'127.0.0.1:{ws[0]}',wasm,bad_param]);assert json.loads(denied.stdout)['rejected']
        assert observed_reason(0,'accept verification'), 'No node-side invalid consent reason observed'
        print('Actual WASM contract rejected tampered recipient consent.',flush=True)
        for name in names:
            if name=='board':
                rotate_and_transfer();load(name);receive(1,'creation','after-rotation')
            assert json.loads(request(0,name,'init').stdout)['initialized']
            assert json.loads(request(0,name,'submit',expected[name]).stdout)['accepted']
            receive(1,name,'recipient');receive(0,name,'sender')
            print(f'{name}: two-node exact ciphertext delivery; recipient AEAD and original proof verification.',flush=True)
            # Exact duplicate may be a successful no-op; assert immutable bytes either way.
            assert json.loads(request(1,name,'submit',expected[name]).stdout)['accepted']
            receive(1,name,'replay');tampered=bytearray(expected[name]);tampered[20]^=1
            bad=request(1,name,'probe-invalid',bytes(tampered));assert json.loads(bad.stdout)['rejected'];assert observed_reason(1,'capsule digest/length mismatch');print(f'{name}: actual host refused tampered bytes; replay idempotent.',flush=True)
            receive(1,name,'post-tamper');receive(0,name,'post-tamper')
        nodes[0].stop()
        for name in names:receive(1,name,'sender-offline')
        nodes[0].start(approved=True);time.sleep(5)
        for name in names:
            for i in range(2):receive(i,name,'sender-restart')
        for n in nodes:n.stop()
        for n in nodes:n.start(approved=True)
        time.sleep(5)
        for name in names:
            for i in range(2):receive(i,name,'both-restart')
        print('Both independent nodes restored exact encrypted capsule bytes after full restart.',flush=True)
    finally:
        for n in nodes:n.stop()
        for port in ws:
            with socket.socket() as s:s.settimeout(1);assert s.connect_ex(('127.0.0.1',port))!=0
    result={'format':'paradise.freenet.pinned-endpoint-proof.v1','runtime':'1.0.0 (7907b3fce619)','binarySHA256':sys.argv[2],'cliSHA256':sys.argv[4],'wasmSHA256':sys.argv[6],
            'source':source,'tree':tree,'hardware':{'arch':os.uname().machine,'macos':run(['/usr/bin/sw_vers','-productVersion']).stdout.decode().strip()},'scope':'actual independent isolated loopback contract transport','explicitStart':True,'actualContractDelivery':True,'actualOriginalCapsuleVerification':True,'replayIdempotent':True,'tamperRejected':True,'invalidRecipientConsentRejected':True,'recipientNodeRetainedReplicatedStateWhileSenderOffline':True,'bothRestartExact':True,
            'publicNetwork':False,'livePeer':False,'automaticWorkspaceRetentionOrPlacement':False,'distinctEndpointProcesses':True,'directedPinnedDiscovery':True,'explicitEncryptionKeyRotation':True,'staleDiscoveryRejected':True,'replayAdmissionRejected':True,'cancelledPreviewDenied':True,'previousAcceptedCapsuleReadableAfterRotation':True,'expiryEnforcedByEndpointNotDHT':True,'expiryEvidence':'separate deterministic exact-boundary unit tests','ciphertextOnlyReplicatedState':True,'recipientSecretMemoryOnly':True,'wrongRecipientKeyRejected':True,'wrongSessionRejected':True,'metadataConfidentiality':False,'publicReady':False,'capsules':receipts}
    with (root/'proof.json').open('x') as o:json.dump(result,o,indent=2);o.write('\n')
    print(json.dumps(result,indent=2),flush=True)

if __name__=='__main__':
    try:main()
    except subprocess.CalledProcessError as e:print((e.stderr or b'').decode(errors='replace')[-1000:],file=sys.stderr);sys.exit(1)
    except Exception as e:print(str(e),file=sys.stderr);sys.exit(1)
