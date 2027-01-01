import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync} from 'node:crypto';
import {signEnvelope} from './core.mjs';
import {createCollaborationState,COLLAB_LIMITS} from './collaboration.mjs';
const bytes = Buffer.from('original harmless synthetic fixture');
const hashBytes = v => createHash('sha256').update(v).digest('hex');
function fixture(){
  let time=1700000000000;
  const identities=new Set(), releases=new Map();
  const actor=()=>{const {privateKey}=generateKeyPairSync('ed25519'), id=signEnvelope(privateKey,'synthetic.probe',{}).actor;identities.add(id);return {id,sign:(k,p,n)=>signEnvelope(privateKey,k,p,n)};};
  const a=actor(), b=actor(), c=actor(), d=actor();
  const s=createCollaborationState({hasIdentity:id=>identities.has(id),publicRelease:id=>releases.get(id),now:()=>time});
  const release=(content=bytes)=>{const id=hashBytes(Buffer.from('release:'+content.toString('hex')));const digest=hashBytes(content);releases.set(id,{digest,size:content.length});return {id,digest};};
  return {s,a,b,c,d,actor,release,releases,identities,now:()=>time,advance:ms=>{time+=ms;}};
}
const act=(s,a,k,p,o)=>s.apply(a.sign(k,p),o).id;
test('group invites need exact signed consent; private history and revoked membership stay hidden',()=>{
  const {s,a,b,c,now}=fixture(), room=act(s,a,'room.create',{mode:'group',title:'Private project'});
  act(s,a,'room.message',{room,text:'before joining'});
  const invitation=act(s,a,'room.invite',{room,target:b.id,expiresAt:now()+1000});
  assert.equal(s.room(room,b.id),null);assert.equal(s.rooms(c.id).length,0);
  assert.equal(s.invitations(c.id).length,0);assert.equal(s.invitations(b.id)[0].invitation,invitation);
  assert.throws(()=>act(s,c,'room.accept',{room,invitation}));
  const e=b.sign('room.accept',{room,invitation});s.apply(e);
  assert.throws(()=>s.apply(e));assert.equal(s.invitations(b.id).length,0);
  assert.equal(s.room(room,b.id).messages.length,0);
  act(s,b,'room.message',{room,text:'joined'});assert.equal(s.room(room,a.id).messages.length,2);
  assert.equal(s.room(room,b.id).messages[0].text,'joined');
  assert.throws(()=>act(s,b,'room.revoke',{room,target:a.id}));
  act(s,a,'room.revoke',{room,target:b.id});assert.equal(s.room(room,b.id),null);
  assert.throws(()=>act(s,b,'room.message',{room,text:'denied'}));
  const invitation2=act(s,a,'room.invite',{room,target:b.id,expiresAt:now()+1000});
  act(s,b,'room.accept',{room,invitation:invitation2});assert.equal(s.room(room,b.id).messages.length,0);
});
test('invitation expiry, exact fields, tamper and nonce reuse fail closed',()=>{
  const {s,a,b,c,now,advance}=fixture(), room=act(s,a,'room.create',{mode:'project',title:'Local collaboration'});
  const invite=act(s,a,'room.invite',{room,target:b.id,expiresAt:now()+1});advance(1);
  assert.deepEqual(s.invitations(b.id),[]);assert.throws(()=>act(s,b,'room.accept',{room,invitation:invite}));
  assert.throws(()=>act(s,a,'room.invite',{room,target:b.id,expiresAt:now()+COLLAB_LIMITS.ttlMs+1}));
  const e=a.sign('room.invite',{room,target:b.id,expiresAt:now()+500});
  assert.throws(()=>s.apply({...e,payload:{...e.payload,target:c.id}}));
  assert.throws(()=>act(s,a,'room.message',{room,text:'x',extra:true}));
  s.apply(e);assert.throws(()=>s.apply(a.sign('room.message',{room,text:'reuse nonce'},e.nonce)));
  assert.equal(s.room(room,a.id).messages.length,0);
});
test('DM requires mutual consent, supports blocking, notifications, redaction and closure',()=>{
  const {s,a,b,c,now}=fixture(), room=act(s,a,'room.create',{mode:'dm',title:'Local DM'});
  assert.throws(()=>act(s,a,'room.message',{room,text:'unsolicited'}));
  act(s,b,'room.block',{target:a.id,enabled:true});assert.throws(()=>act(s,a,'room.invite',{room,target:b.id,expiresAt:now()+1000}));
  act(s,b,'room.block',{target:a.id,enabled:false});const i=act(s,a,'room.invite',{room,target:b.id,expiresAt:now()+1000});
  act(s,b,'room.accept',{room,invitation:i});assert.throws(()=>act(s,a,'room.invite',{room,target:c.id,expiresAt:now()+1000}));
  const m=act(s,b,'room.message',{room,text:'hello'});act(s,b,'room.notify',{room,enabled:false});assert.equal(s.room(room,b.id).notifications,false);
  act(s,a,'room.redact',{room,message:m});assert.equal(s.room(room,b.id).messages[0].text,'');assert.equal(s.room(room,b.id).messages[0].redacted,true);
  act(s,b,'room.block',{target:a.id,enabled:true});assert.equal(s.room(room,a.id),null);
  assert.throws(()=>act(s,b,'room.message',{room,text:'blocked'}));
  act(s,a,'room.revoke',{room,target:b.id});assert.equal(s.room(room,b.id),null);
  act(s,a,'room.close',{room});assert.equal(s.room(room,a.id),null);
});
test('seed retention requires explicit rights consent and exact authorized bytes; private owner copy, expiry and stop',()=>{
  const {s,a,b,c,release,releases,now,advance}=fixture(), r=release();
  const p={release:r.id,digest:r.digest,expiresAt:now()+1000,rightsConfirmed:true};
  assert.throws(()=>act(s,a,'seed.opt-in',{...p,rightsConfirmed:false},{bytes}));
  assert.throws(()=>act(s,a,'seed.opt-in',p,{bytes:Buffer.from('wrong')}));
  assert.throws(()=>act(s,a,'seed.opt-in',{...p,digest:'a'.repeat(64)},{bytes}));
  assert.equal(s.availability(r.id,a.id).localRetentions,0);
  const original=Buffer.from(bytes);act(s,a,'seed.opt-in',p,{bytes:original});original.fill(0);
  assert.deepEqual(s.readRetained(r.id,a.id),bytes);assert.equal(s.readRetained(r.id,c.id),null);
  assert.throws(()=>act(s,b,'seed.stop',{release:r.id,digest:r.digest}));
  act(s,b,'seed.opt-in',p,{bytes});
  assert.equal(s.availability(r.id,c.id).localRetentions,2);assert.equal(s.availability(r.id,c.id).scope,'local-only');
  act(s,a,'seed.stop',{release:r.id,digest:r.digest});
  assert.equal(s.readRetained(r.id,a.id),null);assert.equal(s.availability(r.id,b.id).localRetentions,1);
  advance(1000);assert.equal(s.availability(r.id,b.id).localRetentions,0);assert.equal(s.readRetained(r.id,b.id),null);
  act(s,a,'seed.opt-in',{...p,expiresAt:now()+500},{bytes});releases.delete(r.id);
  assert.equal(s.availability(r.id,a.id),null);assert.equal(s.readRetained(r.id,a.id),null);
});
test('per-actor seed quota bounds and capacity frees on explicit stop',()=>{
  const {s,a,release,now}=fixture();const retained=[];
  for(let n=0;n<COLLAB_LIMITS.claimsPerActor;n++){
    const b=Buffer.from('synthetic fixture '+n),r=release(b);retained.push(r);
    act(s,a,'seed.opt-in',{release:r.id,digest:r.digest,expiresAt:now()+1000,rightsConfirmed:true},{bytes:b});
  }
  const b=Buffer.from('quota overflow fixture'),r=release(b),p={release:r.id,digest:r.digest,expiresAt:now()+1000,rightsConfirmed:true};
  assert.throws(()=>act(s,a,'seed.opt-in',p,{bytes:b}));
  assert.equal(s.availability(r.id,a.id).localRetentions,0);
  act(s,a,'seed.stop',{release:retained[0].id,digest:retained[0].digest});act(s,a,'seed.opt-in',p,{bytes:b});
  assert.equal(s.availability(r.id,a.id).localRetentions,1);
});
test('revoked identity may not read or sign; synthetic record views are copies',()=>{
  const {s,a,b,identities,now}=fixture(), room=act(s,a,'room.create',{mode:'group',title:'Local'});
  const i=act(s,a,'room.invite',{room,target:b.id,expiresAt:now()+1000});
  act(s,b,'room.accept',{room,invitation:i});act(s,b,'room.message',{room,text:'original'});
  const view=s.room(room,b.id);view.messages[0].text='edited copy';
  assert.equal(s.room(room,b.id).messages[0].text,'original');
  identities.delete(b.id);
  assert.equal(s.room(room,b.id),null);assert.throws(()=>act(s,b,'room.message',{room,text:'denied'}));
});

test('revoked room owner invalidates pending invitations, revoked DM counterpart stops sending',()=>{
  const {s,a,b,c,identities,now}=fixture(), group=act(s,a,'room.create',{mode:'group',title:'Group'});
  const i=act(s,a,'room.invite',{room:group,target:b.id,expiresAt:now()+1000});
  const dm=act(s,c,'room.create',{mode:'dm',title:'DM'}), j=act(s,c,'room.invite',{room:dm,target:a.id,expiresAt:now()+1000});
  act(s,a,'room.accept',{room:dm,invitation:j});identities.delete(a.id);
  assert.deepEqual(s.invitations(b.id),[]);assert.throws(()=>act(s,b,'room.accept',{room:group,invitation:i}));
  assert.equal(s.room(dm,c.id),null);assert.throws(()=>act(s,c,'room.message',{room:dm,text:'no longer authorized'}));
});
function reopen(f, checkpoint){return createCollaborationState({hasIdentity:id=>f.identities.has(id),publicRelease:id=>f.releases.get(id),now:f.now,checkpoint});}
test('private checkpoint replays signed room admissions with original timestamps and restored replay protection',()=>{
  const f=fixture(),{s,a,b,c,now,advance}=f, room=act(s,a,'room.create',{mode:'group',title:'local'});
  act(s,a,'room.message',{room,text:'earlier'});
  const i=act(s,a,'room.invite',{room,target:b.id,expiresAt:now()+100});
  act(s,b,'room.accept',{room,invitation:i});
  const signed=b.sign('room.message',{room,text:'after admission'});s.apply(signed);
  const expired=act(s,a,'room.invite',{room,target:c.id,expiresAt:now()+50});
  const cp=s.checkpoint();advance(101);
  const again=reopen(f,cp);assert.deepEqual(again.room(room,b.id).messages.map(m=>m.text),['after admission']);
  assert.throws(()=>again.apply(signed));assert.throws(()=>act(again,c,'room.accept',{room,invitation:expired}));
  f.identities.delete(b.id);const revoked=reopen(f,again.checkpoint());assert.equal(revoked.room(room,b.id),null);
  assert.equal(revoked.room(room,a.id).messages.length,2);
  const corrupted=structuredClone(cp);corrupted.events[3].envelope.payload.text='forged';
  assert.throws(()=>reopen(f,corrupted));
});
test('restart keeps only latest live exact seed copy; no removed/expired/withdrawn claim resurrection',()=>{
  const f=fixture(),{s,a,b,release,now,advance}=f,r=release();
  const p={release:r.id,digest:r.digest,expiresAt:now()+100,rightsConfirmed:true};
  act(s,a,'seed.opt-in',p,{bytes});act(s,b,'seed.opt-in',p,{bytes});
  const earlier=s.checkpoint();act(s,a,'seed.stop',{release:r.id,digest:r.digest});
  const cp=s.checkpoint();assert.equal(cp.retention.length,1);
  const reopened=reopen(f,cp);assert.equal(reopened.readRetained(r.id,a.id),null);
  assert.deepEqual(reopened.readRetained(r.id,b.id),bytes);
  assert.equal(reopened.retainedUntil(r.id,a.id),null);assert.equal(reopened.retainedUntil(r.id,b.id),p.expiresAt);
  const resurrect=structuredClone(cp);resurrect.retention.push(earlier.retention[0]);assert.throws(()=>reopen(f,resurrect));
  const bad=structuredClone(cp);bad.retention[0].bytes=Buffer.from('corrupted').toString('base64');assert.throws(()=>reopen(f,bad));
  const missing=structuredClone(cp);missing.retention=[];assert.equal(reopen(f,missing).availability(r.id,b.id).localRetentions,0);
  advance(100);const expired=reopen(f,cp);assert.equal(expired.availability(r.id,b.id).localRetentions,0);assert.equal(expired.retainedUntil(r.id,b.id),null);assert.deepEqual(expired.checkpoint().retention,[]);
  advance(-99);assert.equal(reopen(f,expired.checkpoint()).availability(r.id,b.id).localRetentions,0);
  advance(100);act(s,b,'seed.opt-in',{...p,expiresAt:now()+100},{bytes});
  f.releases.delete(r.id);assert.deepEqual(s.checkpoint().retention,[]);
});
