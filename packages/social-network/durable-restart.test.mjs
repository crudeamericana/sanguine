import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,generateKeyPairSync} from 'node:crypto';
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {openJournal} from './journal.mjs';
import {createFixtureAccounts} from './fixture.mjs';
import {startSocialPreview} from './preview.mjs';
import {createSocialGraph} from './graph.mjs';
import {signEnvelope} from './core.mjs';

test('actual durable preview restart replays exact signed social records and release without retaining private ephemeral lifecycle',async()=>{
 const root=await mkdtemp(join(tmpdir(),'paradise-social-restart-'));await chmod(root,0o700);
 const key=randomBytes(32),accounts=createFixtureAccounts();let journal,preview;
 async function begin(){journal=await openJournal({root,key});preview=await startSocialPreview({journal,accounts});return (await (await fetch(preview.origin+'/api/session')).json())}
 async function post(session,actor,input){const r=await fetch(preview.origin+'/api/action',{method:'POST',headers:{Origin:preview.origin,'Content-Type':'application/json','X-Paradise-Local':session.token},body:JSON.stringify({actor,input})});const j=await r.json();assert.equal(r.status,200,j.error);return j.data}
 async function repo(actor,id){return (await (await fetch(preview.origin+'/api/repository?actor='+actor+'&repo='+id)).json()).data}
 async function view(actor){return (await (await fetch(preview.origin+'/api/view?actor='+actor)).json()).data}
 async function stop(){await preview.close();preview=null;await journal.close();journal=null}
 try{
  let s=await begin();const a=s.actor,b=s.data.actors.find(x=>x.id!==a).id;
  await post(s,a,{kind:'post',text:'Persistent synthetic message'});
  await post(s,b,{kind:'follow',targetType:'actor',target:a,enabled:true});
  const following=await (await fetch(preview.origin+'/api/feed?actor='+b+'&mode=following&query=Persistent')).json();assert.equal(following.data.items[0].text,'Persistent synthetic message');
  let d=await post(s,a,{kind:'prepare',title:'Persistent creation',text:'Synthetic durable preview',share:true});
  const id=d.repos[0].repo;
  await post(s,b,{kind:'review',repo:id,approvalDigest:(await repo(b,id)).composer.approvalDigest,approved:true});
  d=await post(s,a,{kind:'publish',repo:id,approvalDigest:(await repo(a,id)).composer.approvalDigest,approved:true});
  const expected=d.feed.items;const release=(await repo(a,id)).state.release;
  await post(s,b,{kind:'seed',release,approved:true});
  await post(s,a,{kind:'room-create',title:'Ephemeral private room'});
  const signed=journal.read();assert.ok(signed.length>4);assert.ok(!signed.some(e=>e.kind.startsWith('room.')||e.kind.startsWith('seed.')));
  await stop();
  s=await begin();
  assert.equal(s.actor,a);assert.deepEqual(journal.read(),signed);
  assert.deepEqual((await view(a)).feed.items,expected);
  assert.deepEqual((await (await fetch(preview.origin+'/api/social-relations?actor='+b)).json()).data.followingActors,[a]);
  assert.equal((await repo(b,id)).state.release,release);
  assert.equal((await repo(b,id)).availability.localRetentions,0);
  assert.equal((await view(a)).rooms.length,0);
  assert.ok((await view(a)).stats.persistent);
  await post(s,b,{kind:'post',text:'After durable restart'});
  assert.equal((await view(a)).feed.items[0].text,'After durable restart');
 }finally{await preview?.close();await journal?.close();key.fill(0);await rm(root,{recursive:true,force:true})}
});
test('journal failure does not expose staged mutation',async()=>{
 let reject=false;const journal={read:()=>[],append:async()=>{if(reject)throw Error('synthetic disk failure')}};
 const graph=createSocialGraph({journal}),k=generateKeyPairSync('ed25519').privateKey;
 await graph.submit(signEnvelope(k,'identity.register',{type:'external-human'}));reject=true;
 await assert.rejects(graph.submit(signEnvelope(k,'feed.post',{text:'Invisible after failed write'})),/disk failure/);
 assert.equal(graph.feed().items.length,0);assert.equal(graph.stats().accepted,1);
});

test('independent child process reconstructs exact public graph after writer closes',async()=>{
 const root=await mkdtemp(join(tmpdir(),'paradise-social-child-'));await chmod(root,0o700);const key=randomBytes(32);let journal;
 try{
  journal=await openJournal({root,key});const g=createSocialGraph({journal}),k=generateKeyPairSync('ed25519').privateKey;
  await g.submit(signEnvelope(k,'identity.register',{type:'external-agent'}));
  await g.submit(signEnvelope(k,'feed.post',{text:'Independent synthetic restart'}));
  const expected=g.feed();await journal.close();journal=null;
  const replay=await new Promise((resolve,reject)=>{
   const c=fork(fileURLToPath(new URL('./durable-replay-child.mjs',import.meta.url)),[],{stdio:['ignore','ignore','ignore','ipc'],serialization:'advanced'});
   let result;const timer=setTimeout(()=>{c.kill();reject(Error('child replay timeout'))},10000);
   c.once('message',m=>{result=m});c.once('error',e=>{clearTimeout(timer);reject(e)});c.once('exit',code=>{clearTimeout(timer);code===0&&result?.ok?resolve(result.feed):reject(Error('child replay failed'))});
   c.send({root,key:Buffer.from(key)});
  });
  assert.deepEqual(replay,expected);
 }finally{await journal?.close();key.fill(0);await rm(root,{recursive:true,force:true})}
});

test('actual HTTP artifact review installs a safe widget, forks a signed draft, and survives durable AppStore restart',async()=>{
 const root=await mkdtemp(join(tmpdir(),'paradise-artifact-restart-'));await chmod(root,0o700);
 const key=randomBytes(32),accounts=createFixtureAccounts();const jroot=join(root,'journal'),aroot=join(root,'apps');const {mkdir}=await import('node:fs/promises');await mkdir(jroot,{mode:0o700});await mkdir(aroot,{mode:0o700});
 let journal,preview,session;
 const begin=async()=>{journal=await openJournal({root:jroot,key});preview=await startSocialPreview({journal,accounts,artifactRoot:aroot});session=(await (await fetch(preview.origin+'/api/session')).json())};
 const call=async(path,actor,input)=>{const r=await fetch(preview.origin+path,{method:'POST',headers:{Origin:preview.origin,'Content-Type':'application/json','X-Paradise-Local':session.token},body:JSON.stringify({actor,input})});const j=await r.json();assert.equal(r.status,200,j.error);return j.data};
 const repo=async(actor,id)=>(await (await fetch(preview.origin+'/api/repository?actor='+actor+'&repo='+id)).json()).data;
 const approval=(review,kind,rest={})=>({kind,releaseId:review.releaseId,ticket:review.ticket,digest:review.digest,approved:true,licenseReviewed:true,...rest});
 const stop=async()=>{await preview.close();preview=null;await journal.close();journal=null};
 try{
  await begin();const a=session.actor,b=session.data.actors.find(x=>x.id!==a).id;
  let d=await call('/api/action',a,{kind:'prepare',title:'Safe app',text:'Original widget content',share:true});const id=d.repos[0].repo;
  await call('/api/action',b,{kind:'review',repo:id,approvalDigest:(await repo(b,id)).composer.approvalDigest,approved:true});
  d=await call('/api/action',a,{kind:'publish',repo:id,approvalDigest:(await repo(a,id)).composer.approvalDigest,approved:true});const release=(await repo(b,id)).state.release;
  let x=await call('/api/artifact',b,{kind:'inspect',releaseId:release});const inspected=x.review;assert.ok(inspected.canInstall);
  x=await call('/api/artifact',b,approval(inspected,'install'));assert.equal(x.installed.length,1);assert.equal(x.widget.blocks[0].text,'Original widget content');
  x=await call('/api/artifact',b,{kind:'inspect',releaseId:release});x=await call('/api/artifact',b,approval(x.review,'stage-fork',{title:'My adapted app',description:'A private draft until reviewed',edits:[{index:0,text:'Adapted widget content'}],share:true}));assert.equal(x.review.preview[0].text,'Adapted widget content');
  x=await call('/api/artifact',b,approval(x.review,'approve-fork'));assert.equal(x.published,false);const forkId=x.fork;
  const detail=await repo(b,forkId);assert.equal(detail.composer.lineage.length,2);assert.equal(detail.state.release,null);
  assert.equal((await (await fetch(preview.origin+'/api/view?actor='+a)).json()).data.feed.items.length,1);
  await stop();await begin();
  x=await call('/api/artifact',b,{kind:'inspect',releaseId:release});assert.equal(x.installed.length,1);assert.equal((await repo(b,forkId)).composer.lineage.length,2);
 }finally{await preview?.close();await journal?.close();key.fill(0);await rm(root,{recursive:true,force:true})}
});
