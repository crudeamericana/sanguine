// Unshipped operator proof. Uses Node/OpenSSL X25519, HKDF-SHA256 and AES-256-GCM.
// Recipient signing trust is supplied explicitly out of band, not by the DHT.
import {createPublicKey,createCipheriv,createDecipheriv,diffieHellman,generateKeyPairSync,hkdfSync,randomBytes,createHash,sign,verify,timingSafeEqual} from 'node:crypto';
import {actorId} from './core.mjs';
import {inspectPeerCapsule} from './creation-peer-exchange.mjs';
const MAX=65536, TAG=16, DOMAIN=Buffer.from('paradise-freenet-encrypted-capsule-v1\0'), BIND=Buffer.from('paradise-recipient-x25519-v1\0');
const prefix={ed25519:Buffer.from('302a300506032b6570032100','hex'),x25519:Buffer.from('302a300506032b656e032100','hex')};
const check=(ok,message='invalid encrypted capsule')=>{if(!ok)throw Error(message)};
function array(v,n){check(Array.isArray(v)&&v.length===n&&v.every(x=>Number.isInteger(x)&&x>=0&&x<=255),'invalid byte field');return Buffer.from(v)}
const list=b=>[...b], sha=b=>createHash('sha256').update(b).digest();
const equal=(a,b)=>a.length===b.length&&timingSafeEqual(a,b);
function raw(k,type){check(k?.asymmetricKeyType===type,'wrong key type');const der=(k.type==='private'?createPublicKey(k):k).export({format:'der',type:'spki'});check(der.length===prefix[type].length+32&&equal(der.subarray(0,-32),prefix[type]),'invalid public key');return der.subarray(-32)}
function publicKey(b,type){check(b.length===32&&!b.every(x=>x===0),'invalid public key');return createPublicKey({key:Buffer.concat([prefix[type],b]),type:'spki',format:'der'})}
function shape(o,keys){check(o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).sort().join('|')===keys.slice().sort().join('|'),'unexpected envelope fields')}
function bindingBytes(s,e){return Buffer.concat([BIND,s,e])}
export function recipientBinding(signingPrivate,encryptionPublic){
 const s=raw(signingPrivate,'ed25519'),e=raw(encryptionPublic,'x25519');
 return {signing:list(s),encryption:list(e),signature:list(sign(null,bindingBytes(s,e),signingPrivate))};
}
function verifyBinding(binding,expectedRecipient){
 shape(binding,['signing','encryption','signature']);const s=array(binding.signing,32),e=array(binding.encryption,32);
 check(equal(s,raw(expectedRecipient,'ed25519')),'recipient signing pin mismatch');
 check(verify(null,bindingBytes(s,e),publicKey(s,'ed25519'),array(binding.signature,64)),'recipient encryption binding mismatch');
 return {s,e};
}
const fields=['session','sender','recipient','recipient_encryption','ephemeral','nonce','digest','size','rights_confirmed'];
function aad(d){
 shape(d,fields);const session=array(d.session,16),sender=array(d.sender,32),recipient=array(d.recipient,32),encryption=array(d.recipient_encryption,32),ephemeral=array(d.ephemeral,32),nonce=array(d.nonce,12);
 check(!session.every(x=>!x)&&!nonce.every(x=>!x)&&!equal(sender,recipient)&&!equal(encryption,ephemeral)&&d.rights_confirmed===true&&Number.isInteger(d.size)&&d.size>TAG&&d.size<=MAX+TAG,'invalid descriptor bounds');
 for(const [b,t] of [[sender,'ed25519'],[recipient,'ed25519'],[encryption,'x25519'],[ephemeral,'x25519']])publicKey(b,t);
 const size=Buffer.alloc(4);size.writeUInt32BE(d.size);
 return Buffer.concat([DOMAIN,session,sender,recipient,encryption,ephemeral,nonce,size,Buffer.from([1])]);
}
function message(d,kind,offer){return Buffer.concat([Buffer.from(kind+'\0'),aad(d),array(d.digest,32),...(offer?[offer]:[])])}
function material(privateKey,otherPublic,d){
 const shared=diffieHellman({privateKey,publicKey:otherPublic});check(!shared.every(x=>!x),'invalid shared secret');
 try{return Buffer.from(hkdfSync('sha256',shared,array(d.session,16),aad(d),32))}finally{shared.fill(0)}
}
function ciphertextCheck(d,ciphertext){check(Buffer.isBuffer(ciphertext)&&ciphertext.length===d.size&&equal(sha(ciphertext),array(d.digest,32)),'ciphertext digest/length mismatch')}
function checkOffer(offer,ciphertext,expectedSender,recipientSigning,recipientEncryption){
 shape(offer,['descriptor','offer_signature']);const d=offer.descriptor;aad(d);ciphertextCheck(d,ciphertext);
 check(equal(array(d.sender,32),raw(expectedSender,'ed25519')),'sender signing pin mismatch');
 check(equal(array(d.recipient,32),raw(recipientSigning,'ed25519'))&&equal(array(d.recipient_encryption,32),raw(recipientEncryption,'x25519')),'recipient key mismatch');
 const signature=array(offer.offer_signature,64);check(verify(null,message(d,'offer'),expectedSender.type==='private'?createPublicKey(expectedSender):expectedSender,signature),'offer signature mismatch');
 return d;
}
export function makeEncryptedOffer(capsule,senderSigning,binding,expectedRecipient,{approvedDigest}={}){
 const c=inspectPeerCapsule(capsule);check(approvedDigest===c.digest,'exact offer approval required');check(c.bytes.length<=MAX,'capsule cap');
 const {s,e}=verifyBinding(binding,expectedRecipient),sender=raw(senderSigning,'ed25519');check(!equal(sender,s)&&c.publisher!==actorId(sender.toString('hex'))&&c.publisher!==actorId(s.toString('hex')),'distinct transport signers required');
 const ephemeral=generateKeyPairSync('x25519'),d={session:list(randomBytes(16)),sender:list(sender),recipient:list(s),recipient_encryption:list(e),ephemeral:list(raw(ephemeral.publicKey,'x25519')),nonce:list(randomBytes(12)),digest:Array(32).fill(0),size:c.bytes.length+TAG,rights_confirmed:true};
 const key=material(ephemeral.privateKey,publicKey(e,'x25519'),d);
 try{
  const cipher=createCipheriv('aes-256-gcm',key,array(d.nonce,12),{authTagLength:TAG});cipher.setAAD(aad(d));
  const ciphertext=Buffer.concat([cipher.update(c.bytes),cipher.final(),cipher.getAuthTag()]);d.digest=list(sha(ciphertext));
  return {offer:{descriptor:d,offer_signature:list(sign(null,message(d,'offer'),senderSigning))},ciphertext};
 }finally{key.fill(0)}
}
function decryptVerified(offer,ciphertext,expectedSender,recipientSigning,recipientEncryption){
 const d=checkOffer(offer,ciphertext,expectedSender,recipientSigning,recipientEncryption),key=material(recipientEncryption,publicKey(array(d.ephemeral,32),'x25519'),d);
 let plain;
 try{
  const decipher=createDecipheriv('aes-256-gcm',key,array(d.nonce,12),{authTagLength:TAG});decipher.setAAD(aad(d));decipher.setAuthTag(ciphertext.subarray(-TAG));
  plain=Buffer.concat([decipher.update(ciphertext.subarray(0,-TAG)),decipher.final()]);
  return inspectPeerCapsule(plain); // exact original proof/rights including signed ancestry
 }finally{key.fill(0)}
}
export function acceptEncryptedOffer(offer,ciphertext,expectedSender,recipientSigning,recipientEncryption,{approvedDigest}={}){
 const capsule=decryptVerified(offer,ciphertext,expectedSender,recipientSigning,recipientEncryption);
 check(approvedDigest===capsule.digest,'exact recipient approval required');check(capsule.size===ciphertext.length-TAG,'plaintext size mismatch');
 const params={...structuredClone(offer),accept_signature:list(sign(null,message(offer.descriptor,'accept',array(offer.offer_signature,64)),recipientSigning))};
 return params;
}
export function openEncryptedCapsule(params,ciphertext,expectedSender,recipientSigning,recipientEncryption,expectedSession){
 shape(params,['descriptor','offer_signature','accept_signature']);
 const offer={descriptor:params.descriptor,offer_signature:params.offer_signature},d=checkOffer(offer,ciphertext,expectedSender,recipientSigning,recipientEncryption);
 check(equal(array(d.session,16),array(expectedSession,16)),'session mismatch');
 check(verify(null,message(d,'accept',array(offer.offer_signature,64)),recipientSigning.type==='private'?createPublicKey(recipientSigning):recipientSigning,array(params.accept_signature,64)),'recipient consent mismatch');
 return decryptVerified(offer,ciphertext,expectedSender,recipientSigning,recipientEncryption);
}

// Unshipped endpoint admissions only: authenticated preview metadata, never
// plaintext output, and sender-side exact consent verification without a secret.
export function inspectEncryptedOffer(offer,ciphertext,expectedSender,recipientSigning,recipientEncryption){
 const c=decryptVerified(offer,ciphertext,expectedSender,recipientSigning,recipientEncryption);
 return Object.freeze({kind:c.kind,digest:c.digest,size:c.size,creationId:c.creationId,publisher:c.publisher});
}
export function verifyEncryptedAcceptance(offer,params,ciphertext,expectedRecipient){
 shape(params,['descriptor','offer_signature','accept_signature']);shape(offer,['descriptor','offer_signature']);
 const d=params.descriptor;aad(d);ciphertextCheck(d,ciphertext);
 check(equal(message(d,'offer'),message(offer.descriptor,'offer'))&&equal(array(params.offer_signature,64),array(offer.offer_signature,64)),'exact offer mismatch');
 check(equal(array(d.recipient,32),raw(expectedRecipient,'ed25519')),'recipient signing pin mismatch');
 check(verify(null,message(d,'accept',array(params.offer_signature,64)),expectedRecipient.type==='private'?createPublicKey(expectedRecipient):expectedRecipient,array(params.accept_signature,64)),'recipient consent mismatch');
 return true;
}
export function verifyRecipientBinding(binding,expectedRecipient){const {s,e}=verifyBinding(binding,expectedRecipient);return {signing:s.toString('hex'),encryption:e.toString('hex')}}
