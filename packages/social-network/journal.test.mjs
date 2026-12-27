import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCipheriv,generateKeyPairSync,randomBytes} from 'node:crypto';
import {canonical,hash,signEnvelope} from './core.mjs';
import {openJournal,JOURNAL_MAX_BYTES,JOURNAL_MAX_RECORDS} from './journal.mjs';

async function fixture(t){
  const base=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'paradise-journal-'));
  // Test cleanup only removes its own disposable directory.
  t.after(()=>fs.rm(base,{recursive:true,force:true}));
  const root=path.join(base,'store');await fs.mkdir(root,{mode:0o700});await fs.chmod(root,0o700);
  const key=randomBytes(32),{privateKey}=generateKeyPairSync('ed25519');
  const sign=(kind,payload,nonce)=>signEnvelope(privateKey,kind,payload,nonce);
  const file=n=>path.join(root,n);
  return {base,root,key,sign,file};
}
async function missing(f){await assert.rejects(fs.lstat(f),{code:'ENOENT'})}
function ciphertext(text,key){
  const magic=Buffer.from('PDJNL001'),iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,iv,{authTagLength:16});cipher.setAAD(magic);
  const bytes=Buffer.concat([cipher.update(Buffer.from(text)),cipher.final()]);
  return Buffer.concat([magic,iv,cipher.getAuthTag(),bytes]);
}
test('actual filesystem restart and encrypted owner-only bytes',async t=>{
  const f=await fixture(t),provided=Buffer.from(f.key);
  const j=await openJournal({root:f.root,key:provided});t.after(()=>j.close());
  // Host input is copied rather than retained by reference.
  provided.fill(0);
  assert.deepEqual(j.read(),[]);
  const e=f.sign('feed.post',{text:'distinct synthetic private content'});
  assert.deepEqual(await j.append(e),{recordId:hash(e),duplicate:false});
  const copy=j.read();copy[0].payload.text='local mutation';assert.deepEqual(j.read(),[e]);
  assert.equal((await fs.stat(f.file('records.enc'))).mode&0o777,0o600);
  assert.equal((await fs.stat(f.file('records.lock'))).mode&0o777,0o600);
  const raw=await fs.readFile(f.file('records.enc'));assert.equal(raw.subarray(0,8).toString(),'PDJNL001');
  assert.ok(!raw.includes(Buffer.from(e.payload.text)));
  await j.close();await j.close();await missing(f.file('records.lock'));await missing(f.file('records.tmp'));
  assert.throws(()=>j.read(),/unavailable/);
  const r=await openJournal({root:f.root,key:f.key});t.after(()=>r.close());
  assert.deepEqual(r.read(),[e]);assert.deepEqual(await r.append(e),{recordId:hash(e),duplicate:true});
  await r.close();
});
test('concurrent appends serialize; duplicate idempotent and conflicting nonce rejected',async t=>{
  const f=await fixture(t),j=await openJournal(f);t.after(()=>j.close());
  const nonce='1'.repeat(32),a=f.sign('feed.post',{text:'a'},nonce);
  const conflict=f.sign('feed.post',{text:'b'},nonce);
  const b=f.sign('repo.create',{title:'synthetic'});
  const settled=await Promise.allSettled([j.append(a),j.append(a),j.append(conflict),j.append(b)]);
  assert.equal(settled[0].value.duplicate,false);
  assert.equal(settled[1].value.duplicate,true);
  assert.match(settled[2].reason.message,/conflicting event nonce/);
  assert.equal(settled[3].value.duplicate,false);
  assert.deepEqual(j.read(),[a,b]);
  await assert.rejects(j.append({...b,payload:{title:'tampered'}}),/signature rejected/);
  await assert.rejects(j.append(f.sign('room.message',{text:'not durable yet'})),/unsupported durable/);
  await assert.rejects(j.append(f.sign('seed.opt-in',{bytes:'not journal bytes'})),/unsupported durable/);
  assert.deepEqual(j.read(),[a,b]);await j.close();
});
test('wrong key, altered ciphertext and unsupported authenticated framing fail closed',async t=>{
  const f=await fixture(t),j=await openJournal(f);t.after(()=>j.close());
  const e=f.sign('identity.register',{type:'external-agent'});await j.append(e);await j.close();
  const original=await fs.readFile(f.file('records.enc'));
  await assert.rejects(openJournal({root:f.root,key:randomBytes(32)}),/authentication failed/);
  await missing(f.file('records.lock'));
  const altered=Buffer.from(original);altered[altered.length-1]^=1;
  await fs.writeFile(f.file('records.enc'),altered);
  await assert.rejects(openJournal(f),/authentication failed/);
  assert.deepEqual(await fs.readFile(f.file('records.enc')),altered);
  await missing(f.file('records.lock'));
  for(const invalid of [canonical(e),canonical(e)+'\n'+canonical(e)+'\n',' '+canonical(e)+'\n']){
    await fs.writeFile(f.file('records.enc'),ciphertext(invalid,f.key));
    await assert.rejects(openJournal(f),/framing|noncanonical|duplicate/);
    await missing(f.file('records.lock'));
  }
  await fs.writeFile(f.file('records.enc'),original);
  const r=await openJournal(f);t.after(()=>r.close());assert.deepEqual(r.read(),[e]);await r.close();
});
test('noncanonical root, permissive mode, unsafe file links and modes rejected',async t=>{
  const f=await fixture(t);
  const alias=path.join(f.base,'alias');await fs.symlink(f.root,alias);
  await assert.rejects(openJournal({root:alias,key:f.key}),/canonical root/);
  await fs.chmod(f.root,0o755);await assert.rejects(openJournal(f),/private owner-only root/);await fs.chmod(f.root,0o700);
  const target=path.join(f.base,'outside');await fs.writeFile(target,'sentinel',{mode:0o600});
  await fs.symlink(target,f.file('records.enc'));
  await assert.rejects(openJournal(f),/unsafe journal file/);
  assert.equal(await fs.readFile(target,'utf8'),'sentinel');
  await fs.unlink(f.file('records.enc'));
  await fs.link(target,f.file('records.enc'));
  await assert.rejects(openJournal(f),/unsafe journal file/);
  assert.equal(await fs.readFile(target,'utf8'),'sentinel');
  await fs.unlink(f.file('records.enc'));
  const j=await openJournal(f);await j.close();
  await fs.chmod(f.file('records.enc'),0o644);await assert.rejects(openJournal(f),/unsafe journal file/);
  await missing(f.file('records.lock'));
});
test('exclusive writer and explicit stale-lock/temp recovery without deleting artifacts',async t=>{
  const f=await fixture(t),j=await openJournal(f);t.after(()=>j.close());
  await assert.rejects(openJournal(f),/writer already locked/);
  await j.close();
  await fs.writeFile(f.file('records.lock'),'stale marker',{mode:0o600});
  await assert.rejects(openJournal(f),/explicit operator recovery/);
  assert.equal(await fs.readFile(f.file('records.lock'),'utf8'),'stale marker');
  await fs.unlink(f.file('records.lock')); // explicit test operator action
  await fs.writeFile(f.file('records.tmp'),'incomplete marker',{mode:0o600});
  await assert.rejects(openJournal(f),/unresolved journal temp/);
  assert.equal(await fs.readFile(f.file('records.tmp'),'utf8'),'incomplete marker');
  await missing(f.file('records.lock'));
});
test('changed state file poisons writer; replaced lock is never removed',async t=>{
  const f=await fixture(t),j=await openJournal(f);
  const e=f.sign('feed.post',{text:'a'});await j.append(e);
  const corrupted=Buffer.from('changed state');
  await fs.writeFile(f.file('records.enc'),corrupted);
  await assert.rejects(j.append(e),/journal file changed/);
  assert.throws(()=>j.read(),/unavailable/);
  await assert.rejects(j.append(f.sign('feed.post',{text:'b'})),/unavailable/);
  await j.close();assert.deepEqual(await fs.readFile(f.file('records.enc')),corrupted);
  // Separate disposable state; simulate unrelated process replacing the lock.
  await fs.unlink(f.file('records.enc'));
  const r=await openJournal(f);
  await fs.unlink(f.file('records.lock'));await fs.writeFile(f.file('records.lock'),'other lock',{mode:0o600});
  await assert.rejects(r.append(e),/lock changed/);
  await assert.rejects(r.close(),/lock changed/);
  assert.equal(await fs.readFile(f.file('records.lock'),'utf8'),'other lock');
});
test('actual sparse oversized file and authenticated record count cap rejected before replay',async t=>{
  const f=await fixture(t),j=await openJournal(f);await j.close();
  await fs.truncate(f.file('records.enc'),JOURNAL_MAX_BYTES+1000);
  await assert.rejects(openJournal(f),/unsafe journal file/);
  await missing(f.file('records.lock'));
  const e=f.sign('feed.post',{text:'bounded fixture'}),line=canonical(e)+'\n';
  await fs.writeFile(f.file('records.enc'),ciphertext(line.repeat(JOURNAL_MAX_RECORDS+1),f.key));
  await assert.rejects(openJournal(f),/record limit/);
  await missing(f.file('records.lock'));
});
