import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,generateKeyPairSync} from 'node:crypto';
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
