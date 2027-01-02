import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,sign} from 'node:crypto';
import {fixtures} from '../../scripts/freenet-capsule-fixture.mjs';
import {recipientBinding,makeEncryptedOffer,acceptEncryptedOffer,openEncryptedCapsule} from './encrypted-capsule-transport.mjs';
const data=fixtures();
function setup(cap=data.creation){
 const sender=generateKeyPairSync('ed25519'),recipient=generateKeyPairSync('ed25519'),encryption=generateKeyPairSync('x25519'),binding=recipientBinding(recipient.privateKey,encryption.publicKey);
 const send=(b=binding,pin=recipient.publicKey,approvedDigest=cap.digest)=>makeEncryptedOffer(cap.bytes,sender.privateKey,b,pin,{approvedDigest});
 const {offer,ciphertext}=send();
 const accept=(o=offer,c=ciphertext,key=encryption.privateKey,approvedDigest=cap.digest)=>acceptEncryptedOffer(o,c,sender.publicKey,recipient.privateKey,key,{approvedDigest});
 const params=accept();
 const open=(p=params,c=ciphertext,key=encryption.privateKey,session=params.descriptor.session)=>openEncryptedCapsule(p,c,sender.publicKey,recipient.privateKey,key,session);
 return {cap,sender,recipient,encryption,binding,send,offer,ciphertext,accept,params,open};
}
test('recipient-bound encryption preserves independent signed creation and board proof, fresh per-offer key and nonce',()=>{
 for(const cap of Object.values(data)){const q=setup(cap);assert.deepEqual(q.open().bytes,cap.bytes);assert.equal(q.ciphertext.length,cap.bytes.length+16);assert.ok(!q.ciphertext.includes(cap.bytes));assert.notDeepEqual(q.send().offer.descriptor.ephemeral,q.offer.descriptor.ephemeral);assert.notDeepEqual(q.send().offer.descriptor.session,q.offer.descriptor.session);assert.notDeepEqual(q.send().offer.descriptor.nonce,q.offer.descriptor.nonce);assert.ok(!Object.hasOwn(q.offer.descriptor,'creation_id'));assert.ok(!Object.hasOwn(q.offer.descriptor,'publisher'))}
});
test('recipient binding, exact approvals, expected session and distinct pinned keys fail closed',()=>{
 const q=setup(),wrong=generateKeyPairSync('x25519'),signer=generateKeyPairSync('ed25519'),b=structuredClone(q.binding);b.encryption[0]^=1;
 assert.throws(()=>q.send(b),/binding/);assert.throws(()=>q.send(q.binding,signer.publicKey),/pin/);
 assert.throws(()=>q.send(q.binding,q.recipient.publicKey,'wrong'),/approval/);
 assert.throws(()=>q.accept(q.offer,q.ciphertext,q.encryption.privateKey,'wrong'),/approval/);
 assert.throws(()=>q.open(q.params,q.ciphertext,wrong.privateKey),/recipient key/);
 const session=[...q.params.descriptor.session];session[0]^=1;assert.throws(()=>q.open(q.params,q.ciphertext,q.encryption.privateKey,session),/session/);
 const p=structuredClone(q.params);p.accept_signature[0]^=1;assert.throws(()=>q.open(p),/consent/);
});
test('AEAD rejects altered ciphertext/tag even with fresh valid sender signature and digest',()=>{
 const q=setup(),o=structuredClone(q.offer),c=Buffer.from(q.ciphertext);c[c.length-1]^=1;
 assert.throws(()=>q.accept(o,c),/digest/);o.descriptor.digest=[...createHash('sha256').update(c).digest()];
 const d=o.descriptor,size=Buffer.alloc(4);size.writeUInt32BE(d.size);
 const msg=Buffer.concat([Buffer.from('offer\0paradise-freenet-encrypted-capsule-v1\0'),...['session','sender','recipient','recipient_encryption','ephemeral','nonce'].map(k=>Buffer.from(d[k])),size,Buffer.from([1]),Buffer.from(d.digest)]);
 o.offer_signature=[...sign(null,msg,q.sender.privateKey)];assert.throws(()=>q.accept(o,c),/authenticate|Unsupported state/);
 const altered=structuredClone(q.offer);altered.descriptor.nonce[0]^=1;assert.throws(()=>q.accept(altered,q.ciphertext),/offer signature/);
});
test('encrypted contract is separately built, proof has bounded loopback and no shipped transport',async()=>{
 const {readFile}=await import('node:fs/promises');const read=p=>readFile(new URL('../../'+p,import.meta.url),'utf8');
 const [rust,features,sh,py,pack]=await Promise.all(['crates/sanguine-contract/src/encrypted_capsule.rs','crates/sanguine-contract/Cargo.toml','scripts/prove-freenet-encrypted-capsule.sh','scripts/prove-freenet-encrypted-capsule.py','native/macos/prove-beta.sh'].map(read));
 assert.match(rust,/paradise-freenet-encrypted-capsule-v1/);assert.match(rust,/recipient\.verify_strict/);assert.match(rust,/sha\(bytes\)!=self\.descriptor\.digest/);assert.doesNotMatch(rust,/creation_id|pub publisher:/);
 assert.match(features,/encrypted-capsule-contract = \["freenet-stdlib\/contract", "encrypted-capsule-core", "freenet-main-contract"\]/);assert.match(sh,/deny network\*/);assert.match(py,/both-restart/);assert.match(py,/endpoint_result/);assert.match(py,/recipientSecretMemoryOnly':True/);assert.doesNotMatch(pack,/encrypted-capsule-transport|freenet-encrypted-capsule/);
});
