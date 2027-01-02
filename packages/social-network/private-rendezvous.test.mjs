import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {peerRawKey} from './pinned-peer-admission.mjs';
import {createRendezvous,encodeRendezvous,decodeRendezvous,exchangeRendezvous,makeRendezvousRequest,validateRendezvousResponse} from './private-rendezvous.mjs';
const key=()=>generateKeyPairSync('ed25519').privateKey;
test('bounded canonical binary frame rejects malformed size, trailing bytes, noncanonical header and oversized input',()=>{
 const a=key(),b=key(),q=makeRendezvousRequest(a,peerRawKey(b),'challenge',{id:'test'}),raw=encodeRendezvous(q);
 assert.deepEqual(decodeRendezvous(raw).header,JSON.parse(JSON.stringify(q)));
 assert.throws(()=>decodeRendezvous(raw.subarray(0,-1)),/length/);assert.throws(()=>decodeRendezvous(Buffer.concat([raw,Buffer.from([0])])),/length/);
 const h=Buffer.from(JSON.stringify(q)+' '),n=Buffer.alloc(8);n.writeUInt32BE(h.length);assert.throws(()=>decodeRendezvous(Buffer.concat([n,h])),/canonical/);
 assert.throws(()=>encodeRendezvous(q,Buffer.alloc(65553)),/cap/);assert.throws(()=>makeRendezvousRequest(a,peerRawKey(b),'card',{},Buffer.alloc(17)),/operation/);
});
test('actual socket request requires exact pinned sender, audience, body digest, live correlation and one-shot replay',async()=>{
 const a=key(),b=key(),impostor=key();let t=1000,hits=0;
 const server=await createRendezvous({signing:b,peer:peerRawKey(a),now:()=>t,onRequest:(op,data,body)=>{hits++;assert.equal(op,'preview');assert.equal(data.id,'fixture');assert.equal(body.length,32);return {ready:true}}});
 try{
  const raw=Buffer.alloc(32,9),req=makeRendezvousRequest(a,peerRawKey(b),'preview',{id:'fixture'},raw,t),frame=encodeRendezvous(req,raw);
  const response=await exchangeRendezvous(server.port,frame);assert.deepEqual(validateRendezvousResponse(response.header,response.body,peerRawKey(b),peerRawKey(a),req,t).result,{ready:true});
  await assert.rejects(exchangeRendezvous(server.port,frame),/denied/);
  const bad=makeRendezvousRequest(impostor,peerRawKey(b),'preview',{id:'fixture'},raw,t);await assert.rejects(exchangeRendezvous(server.port,encodeRendezvous(bad,raw)));
  const wrong=makeRendezvousRequest(a,peerRawKey(impostor),'preview',{id:'fixture'},raw,t);await assert.rejects(exchangeRendezvous(server.port,encodeRendezvous(wrong,raw)));
  const tamper=makeRendezvousRequest(a,peerRawKey(b),'preview',{id:'fixture'},raw,t),changed=Buffer.from(raw);changed[0]^=1;
  await assert.rejects(exchangeRendezvous(server.port,encodeRendezvous(tamper,changed)));
  await assert.rejects(exchangeRendezvous(server.port,encodeRendezvous(tamper,raw).subarray(0,-1)));
  assert.throws(()=>validateRendezvousResponse(response.header,response.body,peerRawKey(b),peerRawKey(a),tamper,t),/mismatch/);
  t=11000;await assert.rejects(exchangeRendezvous(server.port,encodeRendezvous(tamper,raw)));
  assert.equal(hits,1);for(let i=0;i<10&&server.stats().active;i++)await new Promise(resolve=>setTimeout(resolve,5));assert.deepEqual(server.stats(),{messages:1,bytes:32,active:0});
 }finally{await server.close()}
 await assert.rejects(exchangeRendezvous(server.port,Buffer.alloc(8)));
});
test('authenticated requests enforce fixed per-process byte and message quotas, even when callback denies',async()=>{
 const a=key(),b=key(),t=1000;let hits=0;
 const server=await createRendezvous({signing:b,peer:peerRawKey(a),now:()=>t,onRequest:()=>{hits++;throw Error('not approved')}});
 try{
  const body=Buffer.alloc(65552,1);
  for(let i=0;i<15;i++){const q=makeRendezvousRequest(a,peerRawKey(b),'preview',{n:i},body,t),r=await exchangeRendezvous(server.port,encodeRendezvous(q,body));assert.equal(validateRendezvousResponse(r.header,r.body,peerRawKey(b),peerRawKey(a),q,t).ok,false)}
  const excess=makeRendezvousRequest(a,peerRawKey(b),'preview',{n:15},body,t);await assert.rejects(exchangeRendezvous(server.port,encodeRendezvous(excess,body)));
  for(let i=15;i<64;i++){const q=makeRendezvousRequest(a,peerRawKey(b),'challenge',{n:i},Buffer.alloc(0),t);await exchangeRendezvous(server.port,encodeRendezvous(q))}
  const excessCount=makeRendezvousRequest(a,peerRawKey(b),'challenge',{n:64},Buffer.alloc(0),t);await assert.rejects(exchangeRendezvous(server.port,encodeRendezvous(excessCount)));
  assert.equal(hits,64);assert.equal(server.stats().messages,64);assert.equal(server.stats().bytes,15*65552);
 }finally{await server.close()}
});
test('direct two-way signed channels correlate exact response and deny application-level rejection',async()=>{
 const a=key(),b=key(),A=await createRendezvous({signing:a,peer:peerRawKey(b),onRequest:(op,data)=>({from:'A',op,data})}),B=await createRendezvous({signing:b,peer:peerRawKey(a),onRequest:(op,data)=>{if(data.deny)throw Error('denied');return {from:'B',op,data}}});
 try{assert.deepEqual(await A.call(B.port,'challenge',{id:1}),{from:'B',op:'challenge',data:{id:1}});assert.deepEqual(await B.call(A.port,'card',{id:2}),{from:'A',op:'card',data:{id:2}});await assert.rejects(A.call(B.port,'consent',{deny:true}),/remote admission denied/)}finally{await Promise.all([A.close(),B.close()])}
});
test('operator proof uses direct endpoint channel only, explicitly closes both listeners and leaves production resources unchanged',async()=>{
 const {readFile}=await import('node:fs/promises'),read=p=>readFile(new URL('../../'+p,import.meta.url),'utf8');
 const [py,sh,endpoint,pack]=await Promise.all(['scripts/prove-freenet-private-rendezvous.py','scripts/prove-freenet-private-rendezvous.sh','scripts/freenet-rendezvous-endpoint.mjs','native/macos/prove-beta.sh'].map(read));
 assert.match(py,/operatorRelayedRendezvousOfferOrConsentRecords':False/);assert.match(py,/rendezvousListenersClosed/);assert.match(py,/not \(f\/name\/'params.json'\).exists\(\)/);assert.match(sh,/deny network\*/);assert.match(endpoint,/channel.call\(destination,'preview',\{name,offer,invite\},ciphertext\)/);assert.match(endpoint,/channel.call\(destination,'consent'/);assert.doesNotMatch(pack,/private-rendezvous|freenet-rendezvous-endpoint/);
});
test('durable outer replay/byte quota is restored before accepting traffic; failed durable admission never invokes callback',async()=>{
 const a=key(),b=key();let saved=null,hits=0;const now=()=>1000,request=makeRendezvousRequest(a,peerRawKey(b),'preview',{id:1},Buffer.alloc(32,7),1000),frame=encodeRendezvous(request,Buffer.alloc(32,7));
 let server=await createRendezvous({signing:b,peer:peerRawKey(a),now,onAdmission:async r=>{saved=structuredClone(r)},onRequest:()=>{hits++;return {ok:true}}});
 try{await exchangeRendezvous(server.port,frame);assert.equal(saved.ids.length,1);assert.equal(saved.bytes,32)}finally{await server.close()}
 server=await createRendezvous({signing:b,peer:peerRawKey(a),now,restore:saved,onAdmission:async()=>{throw Error('synthetic disk interruption')},onRequest:()=>{hits++;return {ok:true}}});
 try{await assert.rejects(exchangeRendezvous(server.port,frame));const next=makeRendezvousRequest(a,peerRawKey(b),'challenge',{id:2},Buffer.alloc(0),1000);await assert.rejects(exchangeRendezvous(server.port,encodeRendezvous(next)));assert.equal(hits,1);await assert.rejects(server.call(12345,'challenge',{}),/denied/)}finally{await server.close()}
});
