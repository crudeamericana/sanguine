import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {generateKeyPairSync,randomBytes} from 'node:crypto';
import {signEnvelope,hash} from './core.mjs';
import {openPrivateState,PRIVATE_STATE_MAX_BYTES} from './private-state.mjs';
async function setup(t){
  const base=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'paradise-private-state-'));
  t.after(()=>fs.rm(base,{recursive:true,force:true}));
  const root=path.join(base,'store');await fs.mkdir(root,{mode:0o700});await fs.chmod(root,0o700);
  const key=randomBytes(32);const {privateKey}=generateKeyPairSync('ed25519');
  const event=signEnvelope(privateKey,'feed.post',{text:'fixture only private content'});
  const snapshot={version:1,social:[event],collaboration:{version:1,events:[],retention:[]},receipts:[{actor:event.actor,nonce:event.nonce,id:hash(event),kind:event.kind,accepted:true}],recognition:null};
  const file=n=>path.join(root,n);
  return{base,root,key,snapshot,file};
}
test('encrypted aggregate state opens empty, restarts and preserves exact copied bytes',async t=>{
  const f=await setup(t);const j=await openPrivateState(f);
  assert.equal(j.read(),null);
  const one=structuredClone(f.snapshot);one.collaboration.retention=[{id:'fixture',bytes:Buffer.from('test synthetic retained bytes').toString('base64')}];
  await j.replace(one);const copy=j.read();copy.collaboration.retention=[];assert.deepEqual(j.read(),one);
  assert.equal((await fs.stat(f.file('private-state.enc'))).mode&0o777,0o600);
  const raw=await fs.readFile(f.file('private-state.enc'));assert.equal(raw.subarray(0,8).toString(),'PDSTA001');
  assert.ok(!raw.includes(Buffer.from('fixture only private content'))&&!raw.includes(Buffer.from(one.collaboration.retention[0].bytes)));
  await j.close();await assert.rejects(fs.stat(f.file('private-state.lock')),{code:'ENOENT'});
  const reopen=await openPrivateState(f);assert.deepEqual(reopen.read(),one);
  const two=structuredClone(one);two.collaboration.retention=[];
  await reopen.replace(two);await reopen.close();
  const again=await openPrivateState(f);assert.deepEqual(again.read(),two);await again.close();
});
test('serialized replacements, signed social verification and explicit exact receipt bounds',async t=>{
  const f=await setup(t);const j=await openPrivateState(f);
  const a=structuredClone(f.snapshot),b=structuredClone(f.snapshot);a.collaboration.watermark=1;b.collaboration.watermark=2;
  await Promise.all([j.replace(a),j.replace(b)]);assert.deepEqual(j.read(),b);
  for(const invalid of [{...b,unknown:true},{...b,social:[{...b.social[0],payload:{text:'tampered'}}]},{...b,social:[b.social[0],b.social[0]]},{...b,receipts:[{...b.receipts[0],other:true}]},{...b,receipts:[b.receipts[0],b.receipts[0]]},{...b,collaboration:{oversized:'x'.repeat(PRIVATE_STATE_MAX_BYTES)}}])await assert.rejects(j.replace(invalid));
  assert.deepEqual(j.read(),b);await j.close();
});
test('wrong key and tampered ciphertext fail closed without changing records',async t=>{
  const f=await setup(t);const j=await openPrivateState(f);await j.replace(f.snapshot);await j.close();
  const original=await fs.readFile(f.file('private-state.enc'));
  await assert.rejects(openPrivateState({...f,key:randomBytes(32)}),/authentication failed/);
  const tampered=Buffer.from(original);tampered[tampered.length-1]^=1;await fs.writeFile(f.file('private-state.enc'),tampered);
  await assert.rejects(openPrivateState(f),/authentication failed/);assert.deepEqual(await fs.readFile(f.file('private-state.enc')),tampered);
  await fs.writeFile(f.file('private-state.enc'),original);const r=await openPrivateState(f);assert.deepEqual(r.read(),f.snapshot);await r.close();
});
test('owner-only root, symlink/hardlink and stale writer/temp fail closed',async t=>{
  const f=await setup(t);const alias=path.join(f.base,'alias');await fs.symlink(f.root,alias);
  await assert.rejects(openPrivateState({...f,root:alias}));await fs.chmod(f.root,0o755);await assert.rejects(openPrivateState(f));await fs.chmod(f.root,0o700);
  const target=path.join(f.base,'target');await fs.writeFile(target,'sentinel',{mode:0o600});
  await fs.symlink(target,f.file('private-state.enc'));await assert.rejects(openPrivateState(f));await fs.unlink(f.file('private-state.enc'));
  await fs.link(target,f.file('private-state.enc'));await assert.rejects(openPrivateState(f));await fs.unlink(f.file('private-state.enc'));assert.equal(await fs.readFile(target,'utf8'),'sentinel');
  const j=await openPrivateState(f);await assert.rejects(openPrivateState(f),/locked/);await j.close();
  await fs.writeFile(f.file('private-state.lock'),'stale',{mode:0o600});await assert.rejects(openPrivateState(f),/locked/);assert.equal(await fs.readFile(f.file('private-state.lock'),'utf8'),'stale');await fs.unlink(f.file('private-state.lock'));
  await fs.writeFile(f.file('private-state.tmp'),'crash',{mode:0o600});await assert.rejects(openPrivateState(f),/unresolved/);assert.equal(await fs.readFile(f.file('private-state.tmp'),'utf8'),'crash');
});
test('external modification poisons writer and never overwrites unrelated lock',async t=>{
  const f=await setup(t);const j=await openPrivateState(f);await j.replace(f.snapshot);
  await fs.writeFile(f.file('private-state.enc'),'changed');
  await assert.rejects(j.replace(f.snapshot),/file changed/);assert.throws(()=>j.read(),/unavailable/);await j.close();
  await fs.unlink(f.file('private-state.enc'));const r=await openPrivateState(f);
  await fs.unlink(f.file('private-state.lock'));await fs.writeFile(f.file('private-state.lock'),'other',{mode:0o600});
  await assert.rejects(r.replace(f.snapshot),/lock changed/);await assert.rejects(r.close(),/lock changed/);assert.equal(await fs.readFile(f.file('private-state.lock'),'utf8'),'other');
});
