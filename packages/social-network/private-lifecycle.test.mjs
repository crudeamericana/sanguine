import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,chmod,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {openPrivateState} from './private-state.mjs';
import {createSocialGraph} from './graph.mjs';
import {createFixtureAccounts,createSocialFixture} from './fixture.mjs';
import {signEnvelope} from './core.mjs';
function child(m){return new Promise((resolve,reject)=>{const p=fork(fileURLToPath(new URL('./private-lifecycle-child.mjs',import.meta.url)),[],{stdio:['ignore','ignore','ignore','ipc'],serialization:'advanced'});let value;const timer=setTimeout(()=>{p.kill();reject(Error('child timeout'))},10000);p.once('message',x=>value=x);p.once('error',reject);p.once('exit',code=>{clearTimeout(timer);code===0&&value?.ok?resolve(value.result):reject(Error(value?.error??'child failed'))});p.send(m)})}
test('private durable room, retained copy, recognition and revocation survive independent process restart',async()=>{
 const root=await mkdtemp(join(tmpdir(),'paradise-private-lifecycle-'));await chmod(root,0o700);
 const key=randomBytes(32),accounts=createFixtureAccounts();let s;
 try{
  s=await openPrivateState({root,key});let f=await createSocialFixture({privateState:s,accounts}),a=f.first,b=f.second;
  await f.action(a,{kind:'room-create',title:'Synthetic private room'});const room=f.view(a).rooms[0].id;
  await f.action(a,{kind:'room-invite',room,target:b});const inv=f.view(b).invitations[0];
  await f.action(b,{kind:'room-accept',room,invitation:inv.invitation});await f.action(b,{kind:'room-message',room,text:'Private restart sentinel'});
  await f.action(a,{kind:'prepare',title:'Persistent release',text:'Synthetic private retention',share:true});const repo=f.view(a).repos[0].repo;
  await f.action(b,{kind:'review',repo,approved:true,approvalDigest:f.repository(b,repo).composer.approvalDigest});
  await f.action(a,{kind:'publish',repo,approved:true,approvalDigest:f.repository(a,repo).composer.approvalDigest});const release=f.repository(a,repo).state.release;
  await f.action(b,{kind:'seed',release,approved:true});assert.equal(f.repository(b,repo).availability.localRetentions,1);
  assert.ok(f.view(b).recognition.achievements.some(x=>x.kind==='first-retention'));
  await f.action(b,{kind:'recognition-display',enabled:true});
  const choices={...f.view(b).recognition.cosmetics.selected,publicProfile:true};await f.action(b,{kind:'cosmetics-select',choices});
  await s.close();s=null;
  const replay=await child({root,key:Buffer.from(key),room,release,viewer:b});assert.equal(replay.room.messages[0].text,'Private restart sentinel');assert.equal(replay.availability.localRetentions,1);assert.ok(replay.profile.some(x=>x.kind==='first-retention'));
  s=await openPrivateState({root,key});f=await createSocialFixture({privateState:s,accounts});assert.equal(f.view(b).recognition.cosmetics.selected.publicProfile,true);
  await f.action(a,{kind:'room-revoke',room,target:b});await f.action(b,{kind:'unseed',release});
  assert.equal(s.read().collaboration.retention.length,0);await s.close();s=null;
  const removed=await child({root,key:Buffer.from(key),room,release,viewer:b});assert.equal(removed.room,null);assert.equal(removed.availability.localRetentions,0);
 }finally{await s?.close();key.fill(0);await rm(root,{recursive:true,force:true})}
});
test('failed durable collaboration commit is never visible; expired retention pruned before durable refresh',async()=>{
 let saved=null,reject=false;const store={read:()=>saved,replace:async x=>{if(reject)throw Error('disk failure');saved=structuredClone(x)}};
 const accounts=createFixtureAccounts();let now=Date.now();const g=createSocialGraph({privateState:store,now:()=>now}),a=accounts[0],b=accounts[1];
 for(const x of accounts)await g.submit(signEnvelope(x.privateKey,'identity.register',{type:'external-human'}));
 reject=true;await assert.rejects(g.submit(signEnvelope(a.privateKey,'room.create',{mode:'group',title:'Not committed'})),/disk failure/);assert.equal(g.rooms(a.id).length,0);
 reject=false;await g.submit(signEnvelope(a.privateKey,'room.create',{mode:'group',title:'Committed'}));const room=g.rooms(a.id)[0].id;
 await g.submit(signEnvelope(a.privateKey,'room.invite',{room,target:b.id,expiresAt:now+1000}));assert.equal(g.invitations(b.id).length,1);now+=2000;await g.refreshPrivate();assert.equal(g.invitations(b.id).length,0);
});

test('expired retained bytes are removed from authenticated snapshot on refresh and never restored',async()=>{
 const root=await mkdtemp(join(tmpdir(),'paradise-expired-copy-'));await chmod(root,0o700);const key=randomBytes(32),accounts=createFixtureAccounts();let s;
 try{
 s=await openPrivateState({root,key});const f=await createSocialFixture({privateState:s,accounts}),a=f.first,b=f.second;await f.action(a,{kind:'prepare',title:'Expiring bytes',text:'Only synthetic',share:true});const repo=f.view(a).repos[0].repo;
 const p=f.repository(b,repo).composer;await f.action(b,{kind:'review',repo,approved:true,approvalDigest:p.approvalDigest});await f.action(a,{kind:'publish',repo,approved:true,approvalDigest:p.approvalDigest});
 const release=f.repository(a,repo).state.release;await f.action(b,{kind:'seed',release,approved:true});assert.equal(s.read().collaboration.retention.length,1);
 const future=Date.now()+120000,g=createSocialGraph({privateState:s,now:()=>future});await g.refreshPrivate();assert.equal(g.availability(release,b).localRetentions,0);assert.equal(s.read().collaboration.retention.length,0);
 await s.close();s=await openPrivateState({root,key});const again=createSocialGraph({privateState:s,now:()=>future});await again.refreshPrivate();assert.equal(again.availability(release,b).localRetentions,0);
 }finally{await s?.close();key.fill(0);await rm(root,{recursive:true,force:true})}
});

test('opt-in recap records only subsequent trusted contributions, persists and dismisses exact shown result',async()=>{
 let saved=null;const privateState={read:()=>saved,replace:async x=>{saved=structuredClone(x)}},accounts=createFixtureAccounts(),f=await createSocialFixture({privateState,accounts}),a=f.first,b=f.second;
 await f.action(a,{kind:'recap',preference:{kind:'prefs',prefs:{enabled:true,paused:false,calendar:true}}});
 await f.action(a,{kind:'recap',preference:{kind:'challenge',challenge:'publish'}});
 await f.action(a,{kind:'prepare',title:'Recap evidence',text:'A reviewed real local synthetic release',share:true});const id=f.view(a).repos[0].repo,review=f.repository(b,id).composer;
 await f.action(b,{kind:'review',repo:id,approved:true,approvalDigest:review.approvalDigest});await f.action(a,{kind:'publish',repo:id,approved:true,approvalDigest:review.approvalDigest});
 const rec=f.view(a).recognition.recap;assert.equal(rec.items[0].kind,'publish');assert.equal(rec.challenge.status,'completed');assert.equal(rec.calendar.length,1);
 const again=await createSocialFixture({privateState,accounts});const replay=again.view(a).recognition.recap;assert.deepEqual(replay,rec);
 await again.action(a,{kind:'recap',preference:{kind:'dismiss',cursor:replay.cursor}});assert.equal(again.view(a).recognition.recap.items.length,0);assert.equal(again.view(b).recognition.recap.items.length,0);
});

test('unchanged private refresh uses only retention IDs and still rejects closed storage',async()=>{
 const root=await mkdtemp(join(tmpdir(),'paradise-refresh-'));await chmod(root,0o700);const key=randomBytes(32);let s;
 try{
  s=await openPrivateState({root,key});let fullReads=0,replaces=0;
  const adapter={read(){fullReads++;return s.read()},retentionIds:s.retentionIds,async replace(x){replaces++;return s.replace(x)}};
  const f=await createSocialFixture({privateState:adapter}),a=f.first;
  await f.action(a,{kind:'room-create',title:'Private room'});
  // Reopen graph against latest state to avoid mixed writer use.
  const reopened=createSocialGraph({privateState:adapter});const reads=fullReads,writes=replaces;
  for(let i=0;i<20;i++)await reopened.refreshPrivate();
  assert.equal(fullReads,reads);assert.equal(replaces,writes);assert.equal(reopened.rooms(a).length,1);
  await s.close();await assert.rejects(reopened.refreshPrivate(),/journal unavailable/);s=null;
 }finally{await s?.close();key.fill(0);await rm(root,{recursive:true,force:true})}
});
