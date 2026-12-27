import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {generateKeyPairSync} from 'node:crypto';
import {createFixtureAccounts,createSocialFixture} from './fixture.mjs';
import {exportPublicSnapshot,createPublicSnapshotIndex} from './public-snapshot.mjs';
import {canonical,signEnvelope} from './core.mjs';
function child(message){return new Promise((resolve,reject)=>{const p=fork(fileURLToPath(new URL('./public-exchange-child.mjs',import.meta.url)),[],{stdio:['ignore','ignore','ignore','ipc'],serialization:'advanced'});let value;const timer=setTimeout(()=>{p.kill();reject(Error('child exchange timeout'))},10000);p.once('message',m=>value=m);p.once('error',e=>{clearTimeout(timer);reject(e)});p.once('exit',code=>{clearTimeout(timer);code===0&&value?.ok?resolve(value):reject(Error(value?.error??'child failed'))});p.send(message)})}
test('independent processes exchange only exact explicitly signed public disclosure, replay and fresh recipient restart',async()=>{
 const sent=await child({kind:'send'}),raw=canonical(sent.snapshot);
 for(const privateMarker of ['Private room marker','Private room not disclosed','Private draft content marker','Unpublished draft marker','Other author not selected','identity.register','repo.draft','repo.review','room.message','seed.opt-in'])assert.ok(!raw.includes(privateMarker),privateMarker);
 const a=await child({kind:'receive',snapshot:sent.snapshot,releaseId:sent.releaseId});
 assert.equal(a.first.duplicate,false);assert.equal(a.duplicate.duplicate,true);
 assert.equal(a.release.release.title,'Published synthetic release');assert.equal(a.release.verification.independentReview,'referenced-not-independently-disclosed');
 assert.equal(a.posts[0].id,sent.postId);assert.equal(a.posts[0].text,'Explicitly shared synthetic note');
 assert.deepEqual(a.counts,{snapshots:1,releases:1,posts:1,scope:'offline-only'});
 const b=await child({kind:'receive',snapshot:sent.snapshot,releaseId:sent.releaseId});assert.deepEqual(b.release,a.release);assert.deepEqual(b.posts,a.posts);
 const index=createPublicSnapshotIndex();const changed=structuredClone(sent.snapshot);changed.payload.card.title='Tampered';assert.throws(()=>index.receive(changed),/signature/);
 const attacker=generateKeyPairSync('ed25519').privateKey;assert.throws(()=>index.receive(signEnvelope(attacker,'public.snapshot',sent.snapshot.payload)),/author/);
});
test('export rejects draft, unshared release, other-author posts and missing consent',async()=>{
 const accounts=createFixtureAccounts(),f=await createSocialFixture({accounts}),a=f.first,b=f.second;
 await f.action(b,{kind:'post',text:'Different owner'});const other=f.view(a).feed.items[0].id;
 await f.action(a,{kind:'prepare',title:'Unshared release',text:'Not in social feed',share:false});const repo=f.view(a).repos[0].repo;
 const draft=f.repository(a,repo).state.draft;
 const make=(releaseId,extra={})=>exportPublicSnapshot({graph:f.graph,privateKey:accounts[0].privateKey,releaseId,approved:true,rightsConfirmed:true,...extra});
 assert.throws(()=>make(draft),/public shared own release/);
 const review=f.repository(b,repo).composer;await f.action(b,{kind:'review',repo,approved:true,approvalDigest:review.approvalDigest});await f.action(a,{kind:'publish',repo,approved:true,approvalDigest:review.approvalDigest});
 assert.throws(()=>make(f.repository(a,repo).state.release),/public shared own release/);
 await f.action(a,{kind:'prepare',title:'Shared release',text:'Public but exact selection',share:true});const id=f.view(a).repos.find(x=>x.title==='Shared release').repo;
 const r=f.repository(b,id).composer;await f.action(b,{kind:'review',repo:id,approved:true,approvalDigest:r.approvalDigest});await f.action(a,{kind:'publish',repo:id,approved:true,approvalDigest:r.approvalDigest});
 const release=f.repository(a,id).state.release;assert.throws(()=>make(release,{rightsConfirmed:false}),/consent/);assert.throws(()=>make(release,{postIds:[other]}),/selected own public post/);
 const snapshot=make(release);const index=createPublicSnapshotIndex(),x=index.receive(snapshot);assert.equal(x.duplicate,false);
 const bad=structuredClone(snapshot.payload);bad.composer.description='Altered public composer';const malicious=signEnvelope(accounts[0].privateKey,'public.snapshot',bad);
 assert.throws(()=>index.receive(malicious),/composer mismatch/);
 const altered=structuredClone(snapshot.payload);altered.bundle+=' ';const signed=signEnvelope(accounts[0].privateKey,'public.snapshot',altered);assert.throws(()=>index.receive(signed),/bytes/);
});
