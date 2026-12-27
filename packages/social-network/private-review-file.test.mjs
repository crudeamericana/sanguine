import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mkdtemp,realpath,chmod,rm,readFile,writeFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {actorId,signEnvelope,recordId} from './core.mjs';
import {createPrivateReviewRecipient,sealPrivateReview,writePrivateReviewFile,inspectPrivateReviewFile,preparePrivateReviewFile} from './private-review-file.mjs';
const PRIVATE='synthetic private artifact must not appear in handoff file';
function account(){
 const {privateKey,publicKey}=generateKeyPairSync('ed25519'),actor=actorId(publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex'));
 return {actor,privateKey,sign:async(kind,payload)=>signEnvelope(privateKey,kind,payload)};
}
function request(a,b,expiresAt){
 // Transport fixture uses signed shape only; higher-level review module verifies nested evidence.
 return signEnvelope(a.privateKey,'review.request',{reviewer:b.actor,expiresAt,ownerRegistration:{},reviewerRegistration:{},repoCreate:{},draft:{artifact:PRIVATE},approvalDigest:'a'.repeat(64)});
}
if(process.argv.includes('--private-review-child')){
 const me=account();let recipient;
 process.on('message',async m=>{
  try{
   let value;
   if(m.kind==='hello')value={actor:me.actor};
   else if(m.kind==='session'){
    recipient=createPrivateReviewRecipient({localKey:me,peer:m.peer});value=await recipient.session({expiresAt:Date.now()+60000,approved:true});
   }else if(m.kind==='write'){
    const review=request(me,{actor:m.peer},Date.now()+60000);
    const v=await sealPrivateReview({localKey:me,peer:m.peer,session:m.session,review,approvedDigest:recordId(review)});
    value=await writePrivateReviewFile({root:m.root,filename:'review.json',packet:v.packet,approvedDigest:v.digest});
   }else if(m.kind==='read'){
    const v=await inspectPrivateReviewFile({root:m.root,filename:'review.json'});assert.equal(v.digest,m.digest);
    const e=recipient.open(v.packet,{approvedDigest:v.digest});assert.equal(e.payload.draft.artifact,PRIVATE);
    assert.throws(()=>recipient.open(v.packet,{approvedDigest:v.digest}));value={verified:true,actor:e.actor};
   }else throw Error('unknown fixture');
   process.send({ok:true,value});
  }catch(e){process.send({ok:false,error:e.message});}
 });
}else{
 function child(t){const p=fork(fileURLToPath(import.meta.url),['--private-review-child'],{stdio:['ignore','ignore','ignore','ipc']});t.after(()=>p.kill());
  return m=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>{p.kill();reject(Error('test child timeout'))},10000);
   const onExit=()=>{clearTimeout(timer);reject(Error('child exited'))};p.once('exit',onExit);
   p.once('message',v=>{clearTimeout(timer);p.off('exit',onExit);v.ok?resolve(v.value):reject(Error(v.error))});p.send(m)
  })}
 async function root(t){const path=await realpath(await mkdtemp(join(tmpdir(),'paradise-private-review-')));await chmod(path,0o700);t.after(()=>rm(path,{recursive:true,force:true}));return path}
 test('independent sender and recipient exchange selected recipient encrypted review via private file',async t=>{
  const path=await root(t),sender=child(t),receiver=child(t),a=await sender({kind:'hello'}),b=await receiver({kind:'hello'});
  const session=await receiver({kind:'session',peer:a.actor}),sent=await sender({kind:'write',peer:b.actor,session,root:path});
  const raw=await readFile(join(path,'review.json'),'utf8');
  assert.ok(!raw.includes(PRIVATE));assert.ok(!raw.includes('draft'));assert.ok(!raw.includes('privateKey'));assert.ok(!raw.includes('review.request'));
  assert.deepEqual(await receiver({kind:'read',root:path,digest:sent.digest}),{verified:true,actor:a.actor});
 });
 test('recipient/session/approval/expiry binding, tamper and replay; response direction independently scoped',async()=>{
  let now=1000;const a=account(),b=account(),c=account(),clock=()=>now;
  const B=createPrivateReviewRecipient({localKey:b,peer:a.actor,now:clock});
  await assert.rejects(B.session({expiresAt:1100,approved:false}));
  const session=await B.session({expiresAt:1100,approved:true}),review=request(a,b,1200);
  const args={localKey:a,peer:b.actor,session,review,approvedDigest:recordId(review),now:clock};
  await assert.rejects(sealPrivateReview({...args,approvedDigest:'0'.repeat(64)}));
  const unfair=request(a,c,1200);await assert.rejects(sealPrivateReview({...args,review:unfair,approvedDigest:recordId(unfair)}));
  const v=await sealPrivateReview(args),C=createPrivateReviewRecipient({localKey:c,peer:a.actor,now:clock});assert.throws(()=>C.open(v.packet,{approvedDigest:v.digest}));
  const tampered=structuredClone(v.packet);tampered.ciphertext[0]='A'+tampered.ciphertext[0].slice(1);if(tampered.ciphertext[0]===v.packet.ciphertext[0])tampered.ciphertext[0]='B'+tampered.ciphertext[0].slice(1);
  assert.throws(()=>preparePrivateReviewFile(tampered));assert.throws(()=>B.open(v.packet,{approvedDigest:'f'.repeat(64)}));
  assert.equal(recordId(B.open(v.packet,{approvedDigest:v.digest})),recordId(review));assert.throws(()=>B.open(v.packet,{approvedDigest:v.digest}));
  const A=createPrivateReviewRecipient({localKey:a,peer:b.actor,now:clock}),replySession=await A.session({expiresAt:1100,approved:true});
  const response=signEnvelope(b.privateKey,'review.response',{requestId:recordId(review),owner:a.actor,expiresAt:1200,review:{}});
  const reply=await sealPrivateReview({localKey:b,peer:a.actor,session:replySession,review:response,approvedDigest:recordId(response),now:clock});
  assert.equal(recordId(A.open(reply.packet,{approvedDigest:reply.digest})),recordId(response));
  const second=await B.session({expiresAt:1100,approved:true});const expired=await sealPrivateReview({...args,session:second});now=1100;
  assert.throws(()=>B.open(expired.packet,{approvedDigest:expired.digest}));await assert.rejects(sealPrivateReview({...args,session:second}));
 });
 test('owner-only exact ciphertext file rejects overwrite, traversal, symlink and noncanonical bytes',async t=>{
  const path=await root(t),a=account(),b=account(),B=createPrivateReviewRecipient({localKey:b,peer:a.actor});
  const session=await B.session({expiresAt:Date.now()+60000,approved:true}),review=request(a,b,Date.now()+60000);
  const v=await sealPrivateReview({localKey:a,peer:b.actor,session,review,approvedDigest:recordId(review)});
  const opts={root:path,filename:'review.json',packet:v.packet,approvedDigest:v.digest};
  await assert.rejects(writePrivateReviewFile({...opts,filename:'../other.json'}));
  await assert.rejects(writePrivateReviewFile({...opts,approvedDigest:'0'.repeat(64)}));
  await writePrivateReviewFile(opts);await assert.rejects(writePrivateReviewFile(opts));
  const file=join(path,'review.json');await symlink(file,join(path,'symlink.json'));await assert.rejects(inspectPrivateReviewFile({root:path,filename:'symlink.json'}));
  const raw=await readFile(file);await writeFile(join(path,'changed.json'),Buffer.concat([raw,Buffer.from('\n')]),{mode:0o600});await assert.rejects(inspectPrivateReviewFile({root:path,filename:'changed.json'}));
  await chmod(file,0o644);await assert.rejects(inspectPrivateReviewFile({root:path,filename:'review.json'}));
 });
}
