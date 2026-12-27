import test from 'node:test';
import assert from 'node:assert/strict';
import {createSocialFixture} from './fixture.mjs';
import {startSocialPreview} from './preview.mjs';
test('local vertical slice: private draft, exact review, atomic typed Publish, public feed, optional retention, separate rooms',async()=>{
 const f=await createSocialFixture(),a=f.first,b=f.second;
 assert.equal(f.view(a).feed.items.length,0);
 await f.action(a,{kind:'post',text:'Hello from my workspace'});
 const text=f.view(b).feed.items[0];assert.equal(text.text,'Hello from my workspace');
 await f.action(b,{kind:'like',target:text.id,enabled:true});assert.equal(f.view(b).feed.items[0].likes,1);
 await f.action(a,{kind:'prepare',title:'My useful dashboard',text:'A harmless local starter',share:true});
 const p=f.view(a).repos[0];assert.equal(f.view(b).feed.items.length,1);
 const detail=f.repository(b,p.repo);assert.equal(detail.composer.readyToPublish,false);
 await assert.rejects(()=>f.action(a,{kind:'publish',repo:p.repo,approved:true,approvalDigest:detail.composer.approvalDigest}));
 await assert.rejects(()=>f.action(b,{kind:'review',repo:p.repo,approved:true,approvalDigest:'0'.repeat(64)}));
 await f.action(b,{kind:'review',repo:p.repo,approved:true,approvalDigest:detail.composer.approvalDigest});
 const composer=f.repository(a,p.repo).composer;assert.equal(composer.readyToPublish,true);
 await f.action(a,{kind:'publish',repo:p.repo,approved:true,approvalDigest:composer.approvalDigest});
 const publish=f.view(b).feed.items[0];assert.equal(publish.type,'publish');assert.equal(publish.release.projectId,p.repo);
 const release=f.repository(b,p.repo).state.release;assert.equal(f.repository(b,p.repo).availability.localRetentions,0);
 await f.action(b,{kind:'seed',release,approved:true});assert.equal(f.repository(b,p.repo).availability.localRetentions,1);
 await f.action(b,{kind:'unseed',release});assert.equal(f.repository(b,p.repo).availability.localRetentions,0);
 await f.action(a,{kind:'room-create',title:'Project room'});const room=f.view(a).rooms[0].id;
 assert.equal(f.view(b).rooms.length,0);
 await f.action(a,{kind:'room-invite',room,target:b});const invite=f.view(b).invitations[0];
 await f.action(b,{kind:'room-accept',room,invitation:invite.invitation});await f.action(b,{kind:'room-message',room,text:'Private discussion'});
 assert.equal(f.view(a).rooms[0].messages[0].text,'Private discussion');
 assert.equal(f.view(a).feed.items.length,2);
});
test('actual local HTTP preview uses bounded synthetic origin and exact session',async()=>{
 const p=await startSocialPreview();try{
  const root=await fetch(p.origin);assert.equal(root.status,200);assert.match(await root.text(),/PARADISE/);assert.match(root.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  const v=await (await fetch(p.origin+'/api/session')).json();
  const body=JSON.stringify({actor:v.actor,input:{kind:'post',text:'Synthetic HTTP post'}});
  const headers={'Content-Type':'application/json','X-Paradise-Local':v.token,Origin:p.origin};
  assert.equal((await fetch(p.origin+'/api/action',{method:'POST',headers:{...headers,Origin:'https://example.invalid'},body})).status,403);
  assert.equal((await fetch(p.origin+'/api/action',{method:'POST',headers:{...headers,'X-Paradise-Local':'0'.repeat(64)},body})).status,403);
  const res=await fetch(p.origin+'/api/action',{method:'POST',headers,body});assert.equal(res.status,200);
  assert.equal((await res.json()).data.feed.items[0].text,'Synthetic HTTP post');
  const b=v.data.actors.find(x=>x.id!==v.actor).id;assert.equal((await (await fetch(p.origin+'/api/view?actor='+b)).json()).data.feed.items[0].text,'Synthetic HTTP post');
 }finally{await p.close()}
});

test('cross-module nonce replay and unlinked agent scope fail closed',async()=>{
 const {createSocialGraph}=await import('./graph.mjs'),{signEnvelope}=await import('./core.mjs'),{generateKeyPairSync}=await import('node:crypto');
 const g=createSocialGraph(), key=generateKeyPairSync('ed25519').privateKey,nonce='a'.repeat(32);
 const registration=signEnvelope(key,'identity.register',{type:'external-agent'},nonce);
 const first=g.submit(registration);assert.deepEqual(g.submit(registration),first);
 assert.throws(()=>g.submit(signEnvelope(key,'feed.post',{text:'conflicting nonce'},nonce)),/nonce conflict/);
 const unlinked=generateKeyPairSync('ed25519').privateKey;g.submit(signEnvelope(unlinked,'identity.register',{type:'paradise-primary-agent'}));
 assert.throws(()=>g.submit(signEnvelope(unlinked,'feed.post',{text:'not linked'})),/scope denied/);
 assert.equal(g.feed().items.length,0);
 assert.equal(g.stats().accepted,2);
});
test('public unshared releases remain discoverable in repository, not feed',async()=>{
 const f=await createSocialFixture(),a=f.first,b=f.second;
 await f.action(a,{kind:'prepare',title:'Quiet release',text:'No feed announcement',share:false});
 const p=f.view(a).repos[0],r=f.repository(b,p.repo).composer;
 await f.action(b,{kind:'review',repo:p.repo,approved:true,approvalDigest:r.approvalDigest});
 await f.action(a,{kind:'publish',repo:p.repo,approved:true,approvalDigest:r.approvalDigest});
 assert.equal(f.view(b).feed.items.length,0);assert.ok(f.repository(b,p.repo).state.release);
});
