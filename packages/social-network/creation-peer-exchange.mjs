// Unshipped trusted-host contract. Explicit selected signed literal capsule only.
// Transport identity attributes the offer, not the original creator/publisher.
import {createPublicKey,createHash} from 'node:crypto';
import {actorId,recordId,signEnvelope,verifyEnvelope,MAX_RECORD_BYTES} from './core.mjs';
import {inspectCreationCapsule} from './creation-capsule.mjs';
import {inspectBoardProof,SIGNED_BOARD_FORMAT} from './board-transfer.mjs';
const H=/^[0-9a-f]{64}$/,S=/^[0-9a-f]{32}$/,LIMIT=64,TTL=30000;
const fail=()=>{throw Error('signed capsule peer exchange denied')};
const check=v=>{if(!v)fail()};
const hex=v=>typeof v==='string'&&H.test(v);
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const sha=b=>createHash('sha256').update(b).digest('hex');
const decoder=new TextDecoder('utf8',{fatal:true,ignoreBOM:true});
export const MAX_PEER_CAPSULE=MAX_RECORD_BYTES;
export function inspectPeerCapsule(raw){
 check((Buffer.isBuffer(raw)||raw instanceof Uint8Array)&&raw.byteLength>0&&raw.byteLength<=MAX_PEER_CAPSULE);
 const bytes=Buffer.from(raw),format=JSON.parse(decoder.decode(bytes))?.format;
 const board=format===SIGNED_BOARD_FORMAT;
 const v=board?inspectBoardProof(bytes):inspectCreationCapsule(bytes);
 check((!board||v.publication)&&v.descriptor.license==='CC0-1.0'&&hex(v.creationId)&&hex(v.publisher)&&v.digest===sha(bytes));
 return Object.freeze({kind:board?'signed-board':'signed-creation',creationId:v.creationId,publisher:v.publisher,digest:v.digest,size:bytes.length,bytes});
}
export function createCreationPeer({localKey,peer,destination,now=Date.now}){
 const key=createPublicKey(localKey);check(key.asymmetricKeyType==='ed25519');
 const local=actorId(key.export({format:'der',type:'spki'}).subarray(-32).toString('hex'));
 check(hex(peer)&&peer!==local&&typeof destination==='string'&&S.test(destination)&&typeof now==='function');
 const issued=new Map(),accepted=new Map(),seen=new Set(),received=new Map();let watermark=0;
 function time(){const t=now();check(Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-TTL);return watermark=Math.max(watermark,t)}
 function remember(map,id,value,e){const n=e.actor+':'+e.nonce;check(map.size<LIMIT&&seen.size<4*LIMIT&&!map.has(id)&&!seen.has(n));map.set(id,value);seen.add(n)}
 function verifyOffer(raw,sender,recipient){
  const e=verifyEnvelope(raw),p=e.payload,t=time();
  check(e.kind==='peer.capsule.offer'&&e.actor===sender&&exact(p,['recipient','destination','port','kind','creationId','publisher','digest','size','expiresAt','rightsConfirmed'])&&
   p.recipient===recipient&&p.destination===destination&&Number.isInteger(p.port)&&p.port>=1024&&p.port<=65535&&['signed-board','signed-creation'].includes(p.kind)&&
   hex(p.creationId)&&hex(p.publisher)&&hex(p.digest)&&Number.isInteger(p.size)&&p.size>0&&p.size<=MAX_PEER_CAPSULE&&p.rightsConfirmed===true&&
   Number.isSafeInteger(p.expiresAt)&&p.expiresAt>t&&p.expiresAt<=t+TTL);
  return e;
 }
 function verifyAccept(raw,o,recipient){
  const e=verifyEnvelope(raw),p=e.payload;
  check(e.kind==='peer.capsule.accept'&&e.actor===recipient&&exact(p,['offer','sender','destination','digest','expiresAt'])&&p.offer===recordId(o)&&p.sender===o.actor&&p.destination===destination&&p.digest===o.payload.digest&&p.expiresAt===o.payload.expiresAt&&p.expiresAt>time());return e;
 }
 function offer(raw,{approvedDigest,rightsConfirmed,port,expiresAt}={}){
  const c=inspectPeerCapsule(raw);check(rightsConfirmed===true&&approvedDigest===c.digest);
  const e=signEnvelope(localKey,'peer.capsule.offer',{recipient:peer,destination,port,kind:c.kind,creationId:c.creationId,publisher:c.publisher,digest:c.digest,size:c.size,expiresAt,rightsConfirmed:true});
  verifyOffer(e,local,peer);remember(issued,recordId(e),{used:false,bytes:Buffer.from(c.bytes)},e);return e;
 }
 function inspectOffer(raw){const e=verifyOffer(raw,peer,local);return Object.freeze({offer:recordId(e),sender:e.actor,...structuredClone(e.payload)});}
 function accept(raw,{approvedDigest,rightsConfirmed}={}){
  const o=verifyOffer(raw,peer,local),p=o.payload;check(rightsConfirmed===true&&approvedDigest===p.digest&&!received.has(p.creationId)&&!received.has(p.digest));
  const a=signEnvelope(localKey,'peer.capsule.accept',{offer:recordId(o),sender:o.actor,destination,digest:p.digest,expiresAt:p.expiresAt});
  remember(accepted,recordId(o),{accept:recordId(a),used:false},o);return a;
 }
 function pack(rawOffer,rawAccept){
  const o=verifyOffer(rawOffer,local,peer),s=issued.get(recordId(o));check(s&&!s.used&&s.bytes);
  const a=verifyAccept(rawAccept,o,peer),n=a.actor+':'+a.nonce;check(!seen.has(n)&&seen.size<4*LIMIT);
  const result=s.bytes;s.used=true;s.bytes=null;seen.add(n);return result;
 }
 function cancel(raw){const e=verifyEnvelope(raw),id=recordId(e),s=issued.get(id)??accepted.get(id);if(!s||s.used)return false;s.used=true;if(Object.hasOwn(s,'bytes'))s.bytes=null;return true;}
 function receive(rawOffer,rawAccept,raw,{approvedDigest,rightsConfirmed}={}){
  const o=verifyOffer(rawOffer,peer,local),s=accepted.get(recordId(o)),p=o.payload;check(s&&!s.used);
  const a=verifyAccept(rawAccept,o,local);check(recordId(a)===s.accept&&rightsConfirmed===true&&approvedDigest===p.digest);
  // Spend the exact accepted transfer before validation; retry requires a new offer.
  s.used=true;
  const c=inspectPeerCapsule(raw);check(c.kind===p.kind&&c.creationId===p.creationId&&c.publisher===p.publisher&&c.digest===p.digest&&c.size===p.size&&!received.has(c.creationId)&&!received.has(c.digest));
  check(received.size<2*LIMIT);received.set(c.creationId,c.digest);received.set(c.digest,c.creationId);
  return Object.freeze({bytes:Buffer.from(c.bytes),receipt:Object.freeze({kind:c.kind,creationId:c.creationId,publisher:c.publisher,digest:c.digest,size:c.size,sender:o.actor,recipient:local,destination,signatureVerified:true,verifiedPersonhood:false,scope:'local-loopback-preview-only',retained:false,placed:false,executed:false})});
 }
 return Object.freeze({local,peer,destination,offer,inspectOffer,accept,pack,cancel,receive});
}
