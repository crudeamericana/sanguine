import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {createFixtureAccounts,createSocialFixture} from './fixture.mjs';
import {exportPublicSnapshot,createPublicSnapshotIndex} from './public-snapshot.mjs';
import {prepareSnapshotFile} from './public-exchange-file.mjs';
import {createPeerExchange} from './peer-exchange.mjs';
async function make(accounts){
 const f=await createSocialFixture({accounts}),a=f.first,b=f.second;
 await f.action(a,{kind:'post',text:'Selected public note'});const postId=f.view(a).feed.items[0].id;
 await f.action(a,{kind:'room-create',title:'Private room secret'});
 const room=f.view(a).rooms[0].id;await f.action(a,{kind:'room-message',room,text:'Never disclose this private message'});
 await f.action(a,{kind:'prepare',title:'Peer exchange release',text:'Synthetic public artifact',share:true});
 const repo=f.view(a).repos.find(x=>x.title==='Peer exchange release').repo;
 const review=f.repository(b,repo).composer;await f.action(b,{kind:'review',repo,approved:true,approvalDigest:review.approvalDigest});
 await f.action(a,{kind:'publish',repo,approved:true,approvalDigest:review.approvalDigest});
 return exportPublicSnapshot({graph:f.graph,privateKey:accounts[0].privateKey,releaseId:f.repository(a,repo).state.release,postIds:[postId],approved:true,rightsConfirmed:true});
}
if(process.argv.includes('--peer-child')){
 const accounts=createFixtureAccounts(),me=accounts[0],index=createPublicSnapshotIndex();let exchange,snapshot,offered;
 process.on('message',async m=>{
  try{
   let value;
   switch(m.kind){
    case 'hello':value={id:me.id};break;
    case 'init':exchange=createPeerExchange({localKey:me.privateKey,peer:m.peer,destination:m.destination,index});value=true;break;
    case 'offer':snapshot=await make(accounts);const p=prepareSnapshotFile(snapshot);
       offered=exchange.offer(snapshot,{approvedDigest:p.digest,rightsConfirmed:true,expiresAt:Date.now()+60000});value=offered;break;
    case 'accept':const v=exchange.inspectOffer(m.offer);value=exchange.accept(m.offer,{approvedDigest:v.digest});break;
    case 'pack':value=exchange.pack({offer:offered,accept:m.accept,snapshot,approvedDigest:offered.payload.digest});break;
    case 'receive':const receipt=exchange.receive(m.capsule,{approvedDigest:m.capsule.offer.payload.digest});
        assert.throws(()=>exchange.receive(m.capsule,{approvedDigest:m.capsule.offer.payload.digest}));
        value={receipt,release:index.release(m.capsule.snapshot.payload.card.id),posts:index.posts(),counts:index.counts()};break;
    default:throw Error('unknown local fixture');
   }
   process.send({ok:true,value});
  }catch(e){process.send({ok:false,error:e.message});}
 });
}else{
 function child(t){const p=fork(fileURLToPath(import.meta.url),['--peer-child'],{stdio:['ignore','ignore','ignore','ipc']});
  t.after(()=>{p.kill()});
  return m=>new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{p.kill();reject(Error('peer fixture timeout'))},10000);
   const onExit=()=>{clearTimeout(timer);reject(Error('child exited'))};
   p.once('exit',onExit);p.once('message',v=>{clearTimeout(timer);p.off('exit',onExit);v.ok?resolve(v.value):reject(Error(v.error))});
   p.send(m);
  });
 }
 test('independent sender and recipient processes explicitly approve and receive exact public-only capsule, replay denied',async t=>{
  const sender=child(t),recipient=child(t),a=await sender({kind:'hello'}),b=await recipient({kind:'hello'}),destination=randomBytes(16).toString('hex');
  await sender({kind:'init',peer:b.id,destination});await recipient({kind:'init',peer:a.id,destination});
  const offer=await sender({kind:'offer'}),accept=await recipient({kind:'accept',offer}),capsule=await sender({kind:'pack',accept});
  const raw=JSON.stringify(capsule);assert.ok(!raw.includes('Never disclose this private message'));assert.ok(!raw.includes('room.message'));assert.ok(!raw.includes('privateKey'));
  const out=await recipient({kind:'receive',capsule});assert.equal(out.receipt.sender,a.id);assert.equal(out.receipt.destination,destination);
  assert.equal(out.release.release.title,'Peer exchange release');assert.equal(out.posts[0].text,'Selected public note');
  assert.deepEqual(out.counts,{snapshots:1,releases:1,posts:1,scope:'offline-only'});
 });
 test('wrong peer or destination, missing exact approval, expiry, tampering, duplicate issuance and replay fail closed',async()=>{
  const accounts=createFixtureAccounts(),[a,b]=accounts,[c]=createFixtureAccounts(),snapshot=await make(accounts),p=prepareSnapshotFile(snapshot);
  let now=1000;const destination=randomBytes(16).toString('hex'),args={destination,now:()=>now};
  const A=createPeerExchange({...args,localKey:a.privateKey,peer:b.id}),index=createPublicSnapshotIndex(),B=createPeerExchange({...args,localKey:b.privateKey,peer:a.id,index});
  const C=createPeerExchange({...args,localKey:c.privateKey,peer:a.id}),wrong=createPeerExchange({...args,localKey:b.privateKey,peer:a.id,destination:randomBytes(16).toString('hex')});
  assert.throws(()=>A.offer(snapshot,{approvedDigest:p.digest,expiresAt:1100,rightsConfirmed:false}));
  assert.throws(()=>A.offer(snapshot,{approvedDigest:'0'.repeat(64),expiresAt:1100,rightsConfirmed:true}));
  const offer=A.offer(snapshot,{approvedDigest:p.digest,expiresAt:1100,rightsConfirmed:true});
  assert.throws(()=>C.accept(offer,{approvedDigest:p.digest}));assert.throws(()=>wrong.accept(offer,{approvedDigest:p.digest}));assert.throws(()=>B.accept(offer,{approvedDigest:'0'.repeat(64)}));
  const accept=B.accept(offer,{approvedDigest:p.digest});assert.throws(()=>B.accept(offer,{approvedDigest:p.digest}));
  const capsule=A.pack({offer,accept,snapshot,approvedDigest:p.digest});
  assert.throws(()=>A.pack({offer,accept,snapshot,approvedDigest:p.digest}));
  const changed=structuredClone(capsule);changed.snapshot.payload.card.title='forged';
  assert.throws(()=>B.receive(changed,{approvedDigest:p.digest}));assert.equal(index.counts().snapshots,0);
  assert.throws(()=>B.receive(capsule,{approvedDigest:'0'.repeat(64)}));
  assert.equal(B.receive(capsule,{approvedDigest:p.digest}).duplicate,false);assert.throws(()=>B.receive(capsule,{approvedDigest:p.digest}));
  const fresh=createPeerExchange({...args,localKey:b.privateKey,peer:a.id,index});assert.throws(()=>fresh.receive(capsule,{approvedDigest:p.digest}));
  const later=A.offer(snapshot,{approvedDigest:p.digest,expiresAt:1100,rightsConfirmed:true}),approval=B.accept(later,{approvedDigest:p.digest});
  const expired=A.pack({offer:later,accept:approval,snapshot,approvedDigest:p.digest});now=1100;assert.throws(()=>B.receive(expired,{approvedDigest:p.digest}));
 });
}
