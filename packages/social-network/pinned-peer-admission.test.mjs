import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {recordId,hash,signEnvelope} from './core.mjs';
import {fixtures} from '../../scripts/freenet-capsule-fixture.mjs';
import {recipientBinding,makeEncryptedOffer,inspectEncryptedOffer,acceptEncryptedOffer,openEncryptedCapsule} from './encrypted-capsule-transport.mjs';
import {createPinnedSender,createPinnedRecipient,peerRawKey} from './pinned-peer-admission.mjs';
const capsule=fixtures().creation;
function rig(){
 let t=1000;const sender=generateKeyPairSync('ed25519'),recipient=generateKeyPairSync('ed25519'),now=()=>t;
 const s=createPinnedSender(sender.privateKey,peerRawKey(recipient.publicKey),{now}),r=createPinnedRecipient(recipient.privateKey,peerRawKey(sender.publicKey),{now});
 function rotate(){const x=generateKeyPairSync('x25519'),challenge=s.requestDiscovery(),card=r.advertise(challenge,recipientBinding(recipient.privateKey,x.publicKey),recordId(challenge));s.admitCard(card,recordId(card));return {x,challenge,card}}
 function offer(card){const e=makeEncryptedOffer(capsule.bytes,sender.privateKey,card.payload.binding,recipient.publicKey,{approvedDigest:capsule.digest});return {...e,invite:s.invite(e.offer,hash(e.offer))}}
 function accept(q,x,id){const params=acceptEncryptedOffer(q.offer,q.ciphertext,sender.publicKey,recipient.privateKey,x.privateKey,{approvedDigest:capsule.digest}),receipt=r.approve(id,params);return {params,receipt}}
 return {sender,recipient,s,r,rotate,offer,accept,clock:v=>{t=v}};
}
test('directed signed discovery pins identity and exact challenge; explicit rotation rejects stale and substituted card',()=>{
 const q=rig(),first=q.rotate(),challenge=q.s.requestDiscovery(),x=generateKeyPairSync('x25519'),binding=recipientBinding(q.recipient.privateKey,x.publicKey);
 assert.throws(()=>q.s.admitCard(first.card,recordId(first.card)),/challenge/);
 assert.throws(()=>q.r.advertise(challenge,binding,'0'.repeat(64)),/approval/);
 const card=q.r.advertise(challenge,binding,recordId(challenge));
 assert.throws(()=>q.r.advertise(challenge,binding,recordId(challenge)),/stale/);
 assert.throws(()=>q.s.admitCard(card,'0'.repeat(64)),/approval/);
 const impostor=generateKeyPairSync('ed25519'),forged=signEnvelope(impostor.privateKey,card.kind,card.payload);
 assert.throws(()=>q.s.admitCard(forged,recordId(forged)),/pin/);
 assert.equal(q.s.admitCard(card,recordId(card)).payload.generation,2);
 assert.throws(()=>q.s.admitCard(card,recordId(card)),/challenge/);
});
test('one-shot private preview, exact digest approval, cancelled and stale invitations never gain admission',()=>{
 const q=rig(),first=q.rotate(),a=q.offer(first.card),id=q.r.reserve(a.invite,a.offer);
 assert.equal(inspectEncryptedOffer(a.offer,a.ciphertext,q.sender.publicKey,q.recipient.privateKey,first.x.privateKey).digest,capsule.digest);
 assert.throws(()=>q.r.reserve(a.invite,a.offer),/replay/);assert.ok(q.r.cancel(id));assert.equal(q.r.cancel(id),false);
 assert.throws(()=>q.accept(a,first.x,id),/replay/);
 const b=q.offer(first.card),bid=q.r.reserve(b.invite,b.offer),{params,receipt}=q.accept(b,first.x,bid);
 assert.ok(q.s.authorize(b.invite,b.offer,params,receipt,b.ciphertext));assert.throws(()=>q.s.authorize(b.invite,b.offer,params,receipt,b.ciphertext),/replay/);
 const stale=q.offer(first.card);q.rotate();assert.throws(()=>q.r.reserve(stale.invite,stale.offer),/stale/);
 assert.equal(openEncryptedCapsule(params,b.ciphertext,q.sender.publicKey,q.recipient.privateKey,first.x.privateKey,params.descriptor.session).digest,capsule.digest);
});
test('expiry at exact boundary, altered deadline, rollback and expired pending consent fail closed',()=>{
 const q=rig(),first=q.rotate(),a=q.offer(first.card),id=q.r.reserve(a.invite,a.offer);
 q.clock(a.invite.payload.expiresAt);assert.throws(()=>q.accept(a,first.x,id),/expired/);
 assert.throws(()=>q.r.reserve(a.invite,a.offer),/expired/);assert.throws(()=>q.offer(first.card),/expired/);
 q.clock(1000);assert.throws(()=>q.s.requestDiscovery(),/rollback/);assert.throws(()=>q.r.reserve(a.invite,a.offer),/rollback/);
 const p=rig(),b=p.rotate(),o=p.offer(b.card),forged=structuredClone(o.invite);forged.payload.expiresAt+=1;
 assert.throws(()=>p.r.reserve(forged,o.offer),/signature/);
 const i=p.r.reserve(o.invite,o.offer),approved=p.accept(o,b.x,i);
 p.clock(o.invite.payload.expiresAt);assert.throws(()=>p.s.authorize(o.invite,o.offer,approved.params,approved.receipt,o.ciphertext),/expired/);
});
test('sender consumes forged or mismatched admission before network and does not allow retry',()=>{
 const q=rig(),first=q.rotate(),a=q.offer(first.card),id=q.r.reserve(a.invite,a.offer),{params,receipt}=q.accept(a,first.x,id);
 const bad=structuredClone(receipt);bad.payload.params='0'.repeat(64);
 assert.throws(()=>q.s.authorize(a.invite,a.offer,params,bad,a.ciphertext),/signature/);
 assert.throws(()=>q.s.authorize(a.invite,a.offer,params,receipt,a.ciphertext),/replay/);
});
test('operator uses independent role processes and preserves existing WASM authority boundary',async()=>{
 const {readFile}=await import('node:fs/promises'),read=p=>readFile(new URL('../../'+p,import.meta.url),'utf8');
 const [py,sh,endpoint,pack]=await Promise.all(['scripts/prove-freenet-pinned-endpoints.py','scripts/prove-freenet-pinned-endpoints.sh','scripts/freenet-pinned-endpoint.mjs','native/macos/prove-beta.sh'].map(read));
 assert.match(py,/endpoints\[0\]\.pid!=endpoints\[1\]\.pid/);assert.match(py,/cancelledPreviewDenied':True/);assert.match(py,/previousAcceptedCapsuleReadableAfterRotation':True/);assert.match(sh,/deny network\*/);assert.match(endpoint,/role==='sender'\?fixtures\(\):null/);assert.doesNotMatch(endpoint,/export\(\{.*pkcs8/);assert.doesNotMatch(pack,/pinned-peer-admission|freenet-pinned-endpoint/);
});
test('rotation invalidates reserved and approved-but-not-sent invitations without silent key reuse',()=>{
 const q=rig(),first=q.rotate(),a=q.offer(first.card),id=q.r.reserve(a.invite,a.offer),b=q.offer(first.card),bid=q.r.reserve(b.invite,b.offer),approved=q.accept(b,first.x,bid);
 const challenge=q.s.requestDiscovery();
 assert.throws(()=>q.r.advertise(challenge,recipientBinding(q.recipient.privateKey,first.x.publicKey),recordId(challenge)),/different encryption key/);
 const x=generateKeyPairSync('x25519'),card=q.r.advertise(challenge,recipientBinding(q.recipient.privateKey,x.publicKey),recordId(challenge));
 q.s.admitCard(card,recordId(card));assert.throws(()=>q.accept(a,first.x,id),/stale/);
 assert.throws(()=>q.s.authorize(b.invite,b.offer,approved.params,approved.receipt,b.ciphertext),/stale/);
});
