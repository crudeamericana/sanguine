import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes} from 'node:crypto';
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mkdtemp,realpath,mkdir,writeFile,readFile,readdir,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
import {actorId,signEnvelope,canonical} from './core.mjs';
import {createPortableLayout,remixPortableLayout} from '../app-framework/portable-layout.mjs';
import {createPortableBoard} from '../app-framework/portable-board.mjs';
import {makePackage} from '../app-framework/protocol.mjs';
import {inspectCreation} from './creation-artifact.mjs';
import {makeCreationCapsule,makeCreationChainCapsule} from './creation-capsule.mjs';
import {makeBoardProof,makeSignedBoardPublication,inspectBoardProof,makeSignedBoardRemix,signedArrangementHistory} from './board-transfer.mjs';
import {createCreationPeer,inspectPeerCapsule,MAX_PEER_CAPSULE} from './creation-peer-exchange.mjs';
import {startCreationOffer,receiveCreationOffer} from './creation-peer-loopback.mjs';
import {createWorkspaceHost} from '../phase3-host/host.mjs';
const key=()=>generateKeyPairSync('ed25519');const actor=k=>actorId(k.publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex'));
const session=()=>randomBytes(16).toString('hex');const sha0='0'.repeat(64);
function creation(n,parent=null){
 const fields={title:'Peer tool '+n,description:'Synthetic local-only '+n,author:'Original claim '+n,license:'CC0-1.0',rightsConfirmed:true,layout:{theme:'dark',swapped:false,expanded:false},widget:makePackage({id:'peer-tool-'+n,version:'1.0.0',title:'Literal '+n,license:'CC0-1.0',blocks:[{type:'text',text:'Synthetic peer tool '+n}]})};
 const portable=parent?remixPortableLayout(parent.portable.bytes,fields):createPortableLayout(fields),artifact=Buffer.from(portable.bytes),proof=signEnvelope(key().privateKey,'publish.creation',{postType:'publish',descriptor:inspectCreation({kind:'layout',bytes:artifact,title:fields.title,description:fields.description,filename:'tool.json',previous:parent?.cap.creationId??null,license:'CC0-1.0',rightsConfirmed:true})});
 const cap=parent?makeCreationChainCapsule(proof,artifact,[{proof:parent.proof,artifact:parent.artifact}]):makeCreationCapsule(proof,artifact);return {portable,artifact,proof,cap};
}
function fixtures(){
 const a=creation('a'),b=creation('b',a),c=creation('c'),caps=[b.cap,c.cap],id=i=>(i+1).toString(16).padStart(32,'0');
 const recipe=createPortableBoard({format:'paradise.layout.v3',title:'Peer board',description:'Independent signed authors',author:'Arrangement claim',license:'CC0-1.0',rightsConfirmed:true,provenance:{kind:'unsigned-local-claim',parents:[]},widgets:caps.map((c,i)=>({id:id(i),size:'compact',rect:{x:50+i*300,y:50,w:250,h:250},digest:c.widgetDigest,widget:c.portable.recipe.widget}))});
 const origins=caps.map((c,i)=>({slotId:id(i),capsule:c.bytes})),base=makeBoardProof(recipe.bytes,origins);
 const publish=v=>makeSignedBoardPublication(signEnvelope(key().privateKey,'publish.creation',{postType:'publish',descriptor:inspectCreation({kind:'board',bytes:v.bytes,title:v.board.recipe.title,description:v.board.recipe.description,filename:'board.json',previous:v.signedSource?.creationId??null,license:'CC0-1.0',rightsConfirmed:true})}),v.bytes);
 const prior=publish(base),child=structuredClone(base.board.recipe);child.widgets[0].rect.x=75;
 const remix=makeSignedBoardRemix(prior.bytes,makeBoardProof(createPortableBoard(child).bytes,origins).bytes,[]),board=publish(remix);
 return {creation:b.cap,board,unsigned:base};
}
const args=(a,b,destination,now)=>({localKey:a.privateKey,peer:actor(b),destination,...(now?{now}: {})});
const consent=c=>({approvedDigest:c.digest,rightsConfirmed:true});
if(process.argv.includes('--capsule-peer-child')){
 const me=key(),root=process.argv[process.argv.length-1];let peer,selected,server,last,host,fixture;
 process.on('message',async m=>{try{
  let value;
  switch(m.kind){
   case 'hello':value=actor(me);break;
   case 'init':peer=createCreationPeer({localKey:me.privateKey,peer:m.peer,destination:m.destination});value=true;break;
   case 'offer':fixture??=fixtures();selected=fixture[m.type];server=await startCreationOffer({peer,bytes:selected.bytes,...consent(selected)});value={offer:server.offer,digest:selected.digest,bytes:selected.bytes.length,publisher:selected.publisher,creationId:selected.creationId};break;
   case 'receive':last=await receiveCreationOffer({peer,offer:m.offer,approvedDigest:m.digest,rightsConfirmed:true});value=last.receipt;break;
   case 'status':host??=await createWorkspaceHost(join(root,'host'),{workspaceRoot:join(root,'workspace'),appStoreRoot:join(root,'store')});value={tools:(await host.perform({kind:'publication-library',approved:true})).library.length,board:(await host.perform({kind:'canvas-board-status',approved:true})).boardItems.length,files:(await readdir(join(root,'host'))).filter(x=>x.startsWith('signed-creation-')||x.startsWith('retained-board-')).length};break;
   case 'review':{
    assert.ok(last);assert.equal(m.digest,last.receipt.digest);host??=await createWorkspaceHost(join(root,'host'),{workspaceRoot:join(root,'workspace'),appStoreRoot:join(root,'store')});
    const path=join(root,`${m.digest}.json`);await writeFile(path,last.bytes,{mode:0o600,flag:'wx'});assert.deepEqual(await readFile(path),last.bytes);assert.equal((await stat(path)).mode&0o777,0o600);
    if(last.receipt.kind==='signed-board'){
     const proof=inspectBoardProof(last.bytes),preview=await host.perform({kind:'publication-board-proof-preview',path,approved:true});assert.match(preview.text,/Preview only/);
     const review=await host.perform({kind:'canvas-board-proof-retain-review',path,approved:true});assert.ok(review.reviewDigest);value={review:review.reviewDigest,receipt:last.receipt,arrangements:signedArrangementHistory(proof).length,origins:proof.placements.map(x=>x.publisherKeyFingerprint),nodes:proof.proofCount};
     // Explicitly cancel this proof review; receiving or inspecting never retains.
     await host.perform({kind:'canvas-board-cancel',approved:true});
    }else{
     const preview=await host.perform({kind:'canvas-stage-signed-creation',path,approved:true});assert.ok(preview.reviewDigest);assert.match(preview.text,/Preview only/);value={review:preview.reviewDigest,receipt:last.receipt};
     await host.perform({kind:'canvas-cancel',approved:true});
    }
    break;
   }
   case 'keep':{
    assert.ok(last);assert.equal(m.digest,last.receipt.digest);const path=join(root,`${m.digest}.json`);
    if(last.receipt.kind==='signed-board'){
     const r=await host.perform({kind:'canvas-board-proof-retain-review',path,approved:true});
     const result=await host.perform({kind:'canvas-board-apply',reviewTicket:r.reviewTicket,reviewDigest:r.reviewDigest,licenseReviewed:true,approved:true});
     const stored=await readFile(join(root,'host','retained-board-'+last.receipt.digest+'.json'));assert.deepEqual(stored,last.bytes);
     const proof=inspectBoardProof(last.bytes);for(const c of proof.rootCapsules)assert.deepEqual(await readFile(join(root,'host','signed-creation-'+c.digest+'.json')),c.bytes);
     value={kept:result.ok,board:(await host.perform({kind:'canvas-board-status',approved:true})).boardItems.length};
    }else{
     const r=await host.perform({kind:'canvas-stage-signed-creation',path,approved:true});const result=await host.perform({kind:'canvas-keep',reviewTicket:r.reviewTicket,reviewDigest:r.reviewDigest,licenseReviewed:true,approved:true});
     assert.deepEqual(await readFile(join(root,'host','signed-creation-'+last.receipt.digest+'.json')),last.bytes);value={kept:result.ok,board:(await host.perform({kind:'canvas-board-status',approved:true})).boardItems.length};
    }break;
   }
   case 'place':{
    assert.equal(last.receipt.kind,'signed-board');assert.equal(m.digest,last.receipt.digest);
    const r=await host.perform({kind:'canvas-board-proof-place-review',digest:m.digest,approved:true});
    const result=await host.perform({kind:'canvas-board-apply',reviewTicket:r.reviewTicket,reviewDigest:r.reviewDigest,licenseReviewed:true,approved:true});value={board:result.boardItems.map(x=>({digest:x.digest,rect:x.rect}))};break;
   }
   case 'stop':server?.stop();value=server?.status();break;
   case 'shutdown':server?.stop();await host?.close();process.send({ok:true,value:true},()=>process.exit(0));return;
   default:throw Error('unknown disposable fixture command');
  }
  process.send({ok:true,value});
 }catch(e){process.send({ok:false,error:e.message});}});
}else{
 function child(t,root){const p=fork(fileURLToPath(import.meta.url),['--capsule-peer-child',root],{stdio:['ignore','ignore','ignore','ipc']});t.after(()=>{if(p.exitCode===null)p.kill()});
  return m=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>{p.kill();reject(Error('peer fixture deadline'))},15000);const exit=()=>{clearTimeout(timer);reject(Error('peer fixture exited'))};p.once('exit',exit);p.once('message',v=>{clearTimeout(timer);p.off('exit',exit);v.ok?resolve(v.value):reject(Error(v.error))});p.send(m)});
 }
 test('actual independent loopback processes deliver exact signed creation and multi-author signed arrangement history; separate private review, keep and placement',async t=>{
  const d=await realpath(await mkdtemp(join(tmpdir(),'capsule-peers-')));t.after(()=>rm(d,{recursive:true,force:true}));const ar=join(d,'sender'),br=join(d,'recipient');await mkdir(ar,{mode:0o700});await mkdir(br,{mode:0o700});
  const A=child(t,ar),B=child(t,br),a=await A({kind:'hello'}),b=await B({kind:'hello'}),destination=session();assert.notEqual(a,b);
  await A({kind:'init',peer:b,destination});await B({kind:'init',peer:a,destination});assert.deepEqual(await B({kind:'status'}),{tools:0,board:0,files:0});
  let expected={tools:0,board:0,files:0};
  for(const type of ['creation','board']){
   const out=await A({kind:'offer',type});assert.notEqual(out.publisher,a);assert.ok(!JSON.stringify(out).includes('Synthetic peer tool'));
   const receipt=await B({kind:'receive',offer:out.offer,digest:out.digest});assert.deepEqual(receipt,{kind:type==='board'?'signed-board':'signed-creation',creationId:out.creationId,publisher:out.publisher,digest:out.digest,size:out.bytes,sender:a,recipient:b,destination,signatureVerified:true,verifiedPersonhood:false,scope:'local-loopback-preview-only',retained:false,placed:false,executed:false});
   assert.deepEqual(await B({kind:'status'}),expected);await assert.rejects(B({kind:'receive',offer:out.offer,digest:out.digest}));
   const r=await B({kind:'review',digest:out.digest});assert.equal(r.receipt.digest,out.digest);if(type==='board'){assert.equal(r.arrangements,2);assert.equal(r.origins.length,2);assert.equal(new Set(r.origins).size,2);assert.ok(r.origins.every(x=>x!==out.publisher&&x!==a));assert.equal(r.nodes,3);}
   assert.deepEqual(await B({kind:'status'}),expected);
   assert.deepEqual(await B({kind:'keep',digest:out.digest}),{kept:true,board:0});
   expected=type==='creation'?{tools:1,board:0,files:1}:{tools:1,board:0,files:3};assert.deepEqual(await B({kind:'status'}),expected);
   if(type==='board'){const placed=await B({kind:'place',digest:out.digest});assert.equal(placed.board.length,2);assert.ok(placed.board.some(x=>x.rect.x===75));expected={tools:2,board:2,files:3};assert.deepEqual(await B({kind:'status'}),expected);}
   t.diagnostic(`${type}: exact signed bytes=${out.bytes}, sha256=${out.digest}, transport sender differs from independent publisher; separate explicit keep${type==='board'?' and placement':''} PASS`);
  }
  const duplicate=await A({kind:'offer',type:'board'});await assert.rejects(B({kind:'receive',offer:duplicate.offer,digest:duplicate.digest}));assert.equal(await A({kind:'stop'}),'stopped');await A({kind:'shutdown'});await B({kind:'shutdown'});
 });
 test('consent and exact signed origin, session, recipient, expiry/tamper/replay, unsigned downgrade and oversized payload fail closed',()=>{
  const a=key(),b=key(),c=key(),f=fixtures(),cap=f.creation,d=session();let now=1000;const A=createCreationPeer(args(a,b,d,()=>now)),B=createCreationPeer(args(b,a,d,()=>now)),C=createCreationPeer(args(c,a,d,()=>now)),other=createCreationPeer(args(b,a,session(),()=>now));
  const opts={...consent(cap),port:12345,expiresAt:1100};assert.throws(()=>A.offer(cap.bytes,{...opts,rightsConfirmed:false}));assert.throws(()=>A.offer(cap.bytes,{...opts,approvedDigest:sha0}));assert.throws(()=>inspectPeerCapsule(f.unsigned.bytes));assert.throws(()=>inspectPeerCapsule(Buffer.alloc(MAX_PEER_CAPSULE+1)));
  const o=A.offer(cap.bytes,opts);assert.throws(()=>C.accept(o,consent(cap)));assert.throws(()=>other.accept(o,consent(cap)));assert.throws(()=>B.accept(o,{...consent(cap),rightsConfirmed:false}));assert.throws(()=>B.accept(o,{...consent(cap),approvedDigest:sha0}));
  const ac=B.accept(o,consent(cap));assert.throws(()=>B.accept(o,consent(cap)));const bytes=A.pack(o,ac);assert.throws(()=>A.pack(o,ac));const bad=Buffer.from(bytes);bad[20]^=1;assert.throws(()=>B.receive(o,ac,bad,consent(cap)));assert.throws(()=>B.receive(o,ac,bytes,consent(cap)));
  const o2=A.offer(cap.bytes,opts),a2=B.accept(o2,consent(cap));assert.throws(()=>A.pack(o2,ac));const good=A.pack(o2,a2),receipt=B.receive(o2,a2,good,consent(cap));assert.equal(receipt.receipt.digest,cap.digest);assert.throws(()=>B.receive(o2,a2,good,consent(cap)));assert.throws(()=>B.accept(A.offer(cap.bytes,opts),consent(cap)));
  const later=A.offer(f.board.bytes,{...consent(f.board),port:12345,expiresAt:1100}),la=B.accept(later,consent(f.board));now=1100;assert.throws(()=>A.pack(later,la));assert.throws(()=>B.receive(later,la,f.board.bytes,consent(f.board)));
  const valid=A.offer(f.board.bytes,{...consent(f.board),port:12345,expiresAt:1200});assert.equal(A.cancel(valid),true);assert.equal(A.cancel(valid),false);const va=B.accept(valid,consent(f.board));assert.throws(()=>A.pack(valid,va));assert.equal(B.cancel(valid),true);assert.throws(()=>B.receive(valid,va,f.board.bytes,consent(f.board)));
 });
 test('actual signed loopback receiver rejects forged same-size response, truncation, overbound header, redirect and cancels stalled transfer',async t=>{
  const cap=fixtures().creation,a=key(),b=key();
  for(const mode of ['tampered','truncated','oversize','redirect','stall']){
   const d=session(),A=createCreationPeer(args(a,b,d)),B=createCreationPeer(args(b,a,d));const ac=new AbortController();let contacted=false;
   const server=http.createServer((req,res)=>{contacted=true;req.resume();req.on('end',()=>{
    if(mode==='stall'){ac.abort();return;}
    if(mode==='redirect'){res.writeHead(302,{Location:'http://127.0.0.1:1/', 'Content-Length':'0'});res.end();return;}
    const out=Buffer.from(cap.bytes);if(mode==='tampered')out[20]^=1;
    res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':String(mode==='oversize'?MAX_PEER_CAPSULE+1:out.length),'Connection':'close'});res.end(mode==='truncated'?out.subarray(0,out.length-1):out);
   });});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.closeAllConnections());
   const offer=A.offer(cap.bytes,{...consent(cap),port:server.address().port,expiresAt:Date.now()+9000});
   await assert.rejects(receiveCreationOffer({peer:B,offer,...consent(cap),signal:ac.signal}));assert.ok(contacted);await assert.rejects(receiveCreationOffer({peer:B,offer,...consent(cap)}));
   server.closeAllConnections();await new Promise(r=>server.close(r));
  }
 });
 test('actual stopped sender and pre-aborted recipient cannot transfer; wrong identity and unsigned payload cannot open delivery',async()=>{
  const a=key(),b=key(),c=key(),f=fixtures(),d=session(),A=createCreationPeer(args(a,b,d)),B=createCreationPeer(args(b,a,d)),C=createCreationPeer(args(c,a,d));
  await assert.rejects(startCreationOffer({peer:A,bytes:f.unsigned.bytes,...consent(f.unsigned)}));await assert.rejects(startCreationOffer({peer:A,bytes:f.creation.bytes,approvedDigest:sha0,rightsConfirmed:true}));
  const s=await startCreationOffer({peer:A,bytes:f.creation.bytes,...consent(f.creation)}),ac=new AbortController();ac.abort();
  await assert.rejects(receiveCreationOffer({peer:B,offer:s.offer,...consent(f.creation),signal:ac.signal}));assert.equal(s.status(),'offered');await assert.rejects(receiveCreationOffer({peer:C,offer:s.offer,...consent(f.creation)}));assert.equal(s.stop(),true);await assert.rejects(receiveCreationOffer({peer:B,offer:s.offer,...consent(f.creation)}));assert.equal(s.status(),'stopped');
 });
 test('actual sender refuses malformed or wrong-signer acceptance without releasing bytes, then allows only exact recipient once',async()=>{
  const a=key(),b=key(),c=key(),cap=fixtures().creation,d=session(),A=createCreationPeer(args(a,b,d)),B=createCreationPeer(args(b,a,d));
  const s=await startCreationOffer({peer:A,bytes:cap.bytes,...consent(cap)});
  const send=(body)=>new Promise((resolve,reject)=>{const req=http.request({host:'127.0.0.1',port:s.offer.payload.port,path:'/signed-capsule',method:'POST',agent:false,headers:{'Content-Type':'application/json','Content-Length':String(body.length),Connection:'close'}},res=>{let n=0;res.on('data',b=>n+=b.length);res.on('end',()=>resolve({status:res.statusCode,bytes:n}))});req.on('error',reject);req.end(body)});
  try{
   const honest=B.accept(s.offer,consent(cap)),wrong=signEnvelope(c.privateKey,'peer.capsule.accept',honest.payload);
   assert.deepEqual(await send(Buffer.from(canonical(wrong)+'\n')),{status:403,bytes:0});
   assert.deepEqual(await send(Buffer.from('invalid')),{status:403,bytes:0});
   assert.deepEqual(await send(Buffer.alloc(4097,0x61)),{status:403,bytes:0});assert.equal(s.status(),'offered');
   // Existing exact acceptance is consumed only on this legitimate wire request.
   const bytes=await new Promise((resolve,reject)=>{const body=Buffer.from(canonical(honest)+'\n'),req=http.request({host:'127.0.0.1',port:s.offer.payload.port,path:'/signed-capsule',method:'POST',agent:false,headers:{'Content-Type':'application/json','Content-Length':String(body.length),Connection:'close'}},res=>{assert.equal(res.statusCode,200);const parts=[];res.on('data',b=>parts.push(b));res.on('end',()=>resolve(Buffer.concat(parts)))});req.on('error',reject);req.end(body)});
   assert.equal(B.receive(s.offer,honest,bytes,consent(cap)).receipt.digest,cap.digest);assert.equal(s.status(),'sent');await assert.rejects(send(Buffer.from(canonical(honest)+'\n')));
  }finally{s.stop();}
 });
 test('pinned Freenet readiness operator remains loopback-only and never claims capsule or contract delivery',async()=>{
  const sh=await readFile(new URL('../../scripts/prove-freenet-loopback-readiness.sh',import.meta.url),'utf8'),py=await readFile(new URL('../../scripts/prove-freenet-loopback-readiness.py',import.meta.url),'utf8');
  assert.match(sh,/deny network\*/);assert.match(sh,/allow network-inbound \(local ip "localhost:\*"\)/);assert.match(sh,/allow network-outbound \(remote ip "localhost:\*"\)/);
  assert.match(py,/hashlib\.file_digest\(f,'sha256'\)\.hexdigest\(\)!=expected/);assert.match(py,/node\.start\(approved=True\)/);assert.match(py,/node\.stop\(\)/);assert.match(py,/'contractPublication':False,'capsuleDeliveryOverFreenet':False,'publicNetwork':False,'livePeer':False/);
 });
 test('signed capsule network modules stay absent from native production allowlist',async()=>{
  const source=await readFile(new URL('../../native/macos/prove-beta.sh',import.meta.url),'utf8');assert.doesNotMatch(source,/creation-peer-exchange|creation-peer-loopback/);
 });
}
