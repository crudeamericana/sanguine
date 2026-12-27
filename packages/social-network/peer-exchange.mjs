// Explicit public-only exchange readiness over an already trusted local handoff.
// These capsules neither open listeners nor establish federation. Native host must
// independently pin peer key fingerprints and a fresh random destination/session ID
// for every new receiver process. Consent/replay state is intentionally session-only.
import {createPublicKey} from 'node:crypto';
import {actorId,recordId,verifyEnvelope,signEnvelope,MAX_RECORD_BYTES} from './core.mjs';
import {prepareSnapshotFile} from './public-exchange-file.mjs';
import {createPublicSnapshotIndex} from './public-snapshot.mjs';
const HEX=/^[a-f0-9]{64}$/,SESSION=/^[a-f0-9]{32}$/;
const LIMIT=128,TTL=5*60*1000;
const fail=()=>{throw Error('local peer exchange denied')};
function exact(o,keys){if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)))fail()}
function id(v){if(typeof v!=='string'||!HEX.test(v))fail();return v}
function approval(d,expected){if(id(d)!==expected)fail()}
export function createPeerExchange({localKey,peer,destination,now=Date.now,index=createPublicSnapshotIndex()}){
 const key=createPublicKey(localKey);if(key.asymmetricKeyType!=='ed25519')fail();
 const local=actorId(key.export({format:'der',type:'spki'}).subarray(-32).toString('hex'));
 id(peer);if(peer===local||typeof destination!=='string'||!SESSION.test(destination)||typeof now!=='function'||typeof index?.receive!=='function')fail();
 const issued=new Map(),accepted=new Map(),nonces=new Set();let watermark=0;
 function time(){const t=now();if(!Number.isSafeInteger(t)||t<0||t>Number.MAX_SAFE_INTEGER-TTL)fail();return watermark=Math.max(watermark,t)}
 function validateOffer(raw,sender,recipient){
  const e=verifyEnvelope(raw),p=e.payload,t=time();
  exact(p,['recipient','destination','snapshot','digest','size','expiresAt','rightsConfirmed']);
  if(e.kind!=='peer.offer'||e.actor!==sender||p.recipient!==recipient||p.destination!==destination||p.rightsConfirmed!==true||
    !Number.isSafeInteger(p.size)||p.size<1||p.size>MAX_RECORD_BYTES||!Number.isSafeInteger(p.expiresAt)||p.expiresAt<=t||p.expiresAt>t+TTL)fail();
  id(p.snapshot);id(p.digest);return e;
 }
 function validateAccept(raw,offer,recipient){
  const e=verifyEnvelope(raw),p=e.payload,o=offer.payload;
  exact(p,['offer','sender','destination','snapshot','digest','expiresAt']);
  if(e.kind!=='peer.accept'||e.actor!==recipient||p.offer!==recordId(offer)||p.sender!==offer.actor||p.destination!==o.destination||
    p.snapshot!==o.snapshot||p.digest!==o.digest||p.expiresAt!==o.expiresAt||p.expiresAt<=time())fail();
  return e;
 }
 function snapshotFor(raw,offer){
  const snapshot=verifyEnvelope(raw),v=prepareSnapshotFile(snapshot),p=offer.payload;
  if(snapshot.actor!==offer.actor||v.id!==p.snapshot||v.digest!==p.digest||v.size!==p.size)fail();
  return snapshot;
 }
 function remember(map,k,v,nonce){
  if(map.size>=LIMIT||nonces.size>=2*LIMIT||map.has(k)||nonces.has(nonce))fail();
  map.set(k,v);nonces.add(nonce);
 }
 function offer(snapshot,{approvedDigest,rightsConfirmed,expiresAt}={}){
  if(rightsConfirmed!==true)fail();const raw=verifyEnvelope(snapshot),v=prepareSnapshotFile(raw);
  if(raw.actor!==local)fail();approval(approvedDigest,v.digest);
  const e=signEnvelope(localKey,'peer.offer',{recipient:peer,destination,snapshot:v.id,digest:v.digest,size:v.size,expiresAt,rightsConfirmed:true});
  validateOffer(e,local,peer);remember(issued,recordId(e),{used:false},e.actor+':'+e.nonce);return e;
 }
 function inspectOffer(raw){
  const e=validateOffer(raw,peer,local);return Object.freeze({offer:recordId(e),sender:e.actor,...structuredClone(e.payload)});
 }
 function accept(raw,{approvedDigest}={}){
  const e=validateOffer(raw,peer,local),p=e.payload;approval(approvedDigest,p.digest);
  const a=signEnvelope(localKey,'peer.accept',{offer:recordId(e),sender:e.actor,destination,snapshot:p.snapshot,digest:p.digest,expiresAt:p.expiresAt});
  remember(accepted,recordId(e),{accept:recordId(a),used:false},e.actor+':'+e.nonce);return a;
 }
 function pack({offer:rawOffer,accept:rawAccept,snapshot:rawSnapshot,approvedDigest}){
  const o=validateOffer(rawOffer,local,peer),state=issued.get(recordId(o));
  if(!state||state.used)fail();const a=validateAccept(rawAccept,o,peer);
  approval(approvedDigest,o.payload.digest);const snapshot=snapshotFor(rawSnapshot,o);
  const n=a.actor+':'+a.nonce;if(nonces.has(n)||nonces.size>=2*LIMIT)fail();
  state.used=true;nonces.add(n);
  return Object.freeze({offer:o,accept:a,snapshot});
 }
 function receive(capsule,{approvedDigest}={}){
  exact(capsule,['offer','accept','snapshot']);
  const o=validateOffer(capsule.offer,peer,local),state=accepted.get(recordId(o));
  if(!state||state.used)fail();const a=validateAccept(capsule.accept,o,local);
  if(recordId(a)!==state.accept)fail();approval(approvedDigest,o.payload.digest);
  const snapshot=snapshotFor(capsule.snapshot,o);
  const result=index.receive(snapshot);state.used=true;
  return Object.freeze({...result,digest:o.payload.digest,sender:o.actor,destination,scope:'local-offline-only'});
 }
 return Object.freeze({local,peer,destination,offer,inspectOffer,accept,pack,receive});
}
