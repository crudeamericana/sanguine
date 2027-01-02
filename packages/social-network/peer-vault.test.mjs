import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,chmod,readFile,writeFile,rename,unlink,rm,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {generateKeyPairSync,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';import {once} from 'node:events';
import {openPeerVault,decodePeerKey} from './peer-vault.mjs';
import {createPinnedSender,createPinnedRecipient,peerRawKey} from './pinned-peer-admission.mjs';
import {recipientBinding,makeEncryptedOffer} from './encrypted-capsule-transport.mjs';
import {fixtures} from '../../scripts/freenet-capsule-fixture.mjs';
import {hash,recordId} from './core.mjs';
const pass=Buffer.alloc(32,77),key=()=>generateKeyPairSync('ed25519').privateKey;
const sha=b=>createHash('sha256').update(b).digest('hex');
async function root(t){const p=await realpath(await mkdtemp(join(tmpdir(),'paradise-peer-vault-')));await chmod(p,0o700);t.after(()=>rm(p,{force:true,recursive:true}));return p}
test('explicit encrypted vault create/unlock, exact revision, immutable key/pin and independent reopen',async t=>{
 const dir=await root(t),opts={root:dir,passphrase:pass,role:'sender'};
 await assert.rejects(openPeerVault({...opts,create:true}),/approval|explicit/);
 const v=await openPeerVault({...opts,create:true,approved:true});let before;
 try{
  before=v.read();assert.equal(before.revision,0);const raw=await readFile(join(dir,'peer-state.enc'));assert.equal(raw.subarray(0,8).toString(),'PDPER001');assert.ok(!raw.includes(Buffer.from(before.signing)));assert.equal((await lstat(join(dir,'peer-state.enc'))).mode&0o777,0o600);
  await assert.rejects(openPeerVault({...opts,approved:true}),/locked/);
  const pin=peerRawKey(key()),s=createPinnedSender(decodePeerKey(before.signing,'ed25519'),pin),next={...before,revision:1,peer:pin,admission:s.snapshot()};assert.equal(await v.replace(next,0),1);
  await assert.rejects(v.replace(next,0),/stale/);
  const bad={...next,revision:2,peer:peerRawKey(key())};bad.admission={...next.admission,peer:bad.peer};await assert.rejects(v.replace(bad,1),/replacement/);
 }finally{await v.close()}
 assert.throws(()=>v.read(),/unavailable/);const disk=await readFile(join(dir,'peer-state.enc'));
 await assert.rejects(openPeerVault({...opts,passphrase:Buffer.alloc(32,78),approved:true}),/authentication/);
 await assert.rejects(openPeerVault({...opts,role:'recipient',approved:true}),/role/);
 const reopened=await openPeerVault({...opts,approved:true});try{assert.equal(reopened.read().revision,1);assert.equal(reopened.read().signing,before.signing);assert.equal(sha(await readFile(join(dir,'peer-state.enc'))),sha(disk))}finally{await reopened.close()}
});
test('durable replay/card and watermark restore; pending admissions never resume and replay cannot be removed',async t=>{
 const dir=await root(t),opts={root:dir,passphrase:pass,role:'sender',approved:true};const v=await openPeerVault({...opts,create:true});
 let rows=v.read(),signing=decodePeerKey(rows.signing,'ed25519'),rec=key(),enc=generateKeyPairSync('x25519'),pin=peerRawKey(rec),now=()=>1000,s=createPinnedSender(signing,pin,{now}),r=createPinnedRecipient(rec,peerRawKey(signing),{now});
 try{
  const q=s.requestDiscovery(),card=r.advertise(q,recipientBinding(rec,enc.publicKey),recordId(q));s.admitCard(card,recordId(card));
  const cap=fixtures().creation,o=makeEncryptedOffer(cap.bytes,signing,card.payload.binding,rec,{approvedDigest:cap.digest}),invite=s.invite(o.offer,hash(o.offer));r.reserve(invite,o.offer);
  rows={...rows,revision:1,peer:pin,admission:s.snapshot()};await v.replace(rows,0);
  const restored=createPinnedSender(signing,pin,{now,restore:rows.admission});assert.throws(()=>restored.invite(o.offer,hash(o.offer)),/replay/);assert.throws(()=>restored.authorize(invite,o.offer,{}, {},o.ciphertext),/unknown or replayed/);
  const restoredRecipient=createPinnedRecipient(rec,peerRawKey(signing),{now,restore:r.snapshot()});assert.throws(()=>restoredRecipient.reserve(invite,o.offer),/replay/);assert.throws(()=>createPinnedSender(signing,pin,{now:()=>999,restore:rows.admission}),/rollback/);
  await assert.rejects(v.replace({...rows,revision:2,admission:{...rows.admission,sessions:[]}},1),/rollback/);
 }finally{await v.close()}
 const reopened=await openPeerVault(opts);try{assert.deepEqual(reopened.read().admission,rows.admission)}finally{await reopened.close()}
});
test('authenticated tamper, unresolved temp and file substitution fail closed without changing retained bytes',async t=>{
 const dir=await root(t),opts={root:dir,passphrase:pass,role:'recipient',approved:true},v=await openPeerVault({...opts,create:true});const file=join(dir,'peer-state.enc');await v.close();const raw=await readFile(file);
 const bad=Buffer.from(raw);bad[bad.length-1]^=1;await writeFile(file,bad,{mode:0o600});await assert.rejects(openPeerVault(opts),/authentication/);
 await writeFile(file,raw,{mode:0o600});await writeFile(join(dir,'peer-state.tmp'),Buffer.from('interrupted'),{mode:0o600});await assert.rejects(openPeerVault(opts),/unresolved/);assert.equal(sha(await readFile(file)),sha(raw));await unlink(join(dir,'peer-state.tmp'));
 const opened=await openPeerVault(opts);try{await rename(file,join(dir,'retained.enc'));await writeFile(file,raw,{mode:0o600});assert.throws(()=>opened.read(),/changed/)}finally{await opened.close()}
 assert.equal(sha(await readFile(join(dir,'retained.enc'))),sha(raw));
});
test('actual killed writer leaves stale lock; reopen refuses automatic recovery and retains exact encrypted state',async t=>{
 const dir=await root(t),url=new URL('./peer-vault.mjs',import.meta.url).href;
 const child=spawn(process.execPath,['--input-type=module','-e',`import {openPeerVault} from ${JSON.stringify(url)};await openPeerVault({root:process.argv[1],passphrase:Buffer.alloc(32,77),role:'sender',create:true,approved:true});console.log('ready');setInterval(()=>{},1000)`,dir],{stdio:['ignore','pipe','ignore']});
 t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL')});
 const [chunk]=await once(child.stdout,'data');assert.equal(String(chunk).trim(),'ready');const before=await readFile(join(dir,'peer-state.enc'));const exited=once(child,'exit');child.kill('SIGKILL');await exited;
 await assert.rejects(openPeerVault({root:dir,passphrase:pass,role:'sender',approved:true}),/locked/);assert.equal(sha(await readFile(join(dir,'peer-state.enc'))),sha(before));assert.equal((await lstat(join(dir,'peer-state.lock'))).mode&0o777,0o600);
});
