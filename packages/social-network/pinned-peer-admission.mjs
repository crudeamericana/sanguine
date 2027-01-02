// Unshipped, directed discovery and admission atop the existing encrypted
// capsule v1. No automatic discovery, persistence, authority or networking.
import {createPublicKey} from 'node:crypto';
import {actorId,hash,recordId,signEnvelope,verifyEnvelope} from './core.mjs';
import {verifyRecipientBinding,verifyEncryptedAcceptance} from './encrypted-capsule-transport.mjs';
const H=/^[a-f0-9]{64}$/,S=/^[a-f0-9]{32}$/,MAX=16,TTL=120000,SPKI=Buffer.from('302a300506032b6570032100','hex');
const check=(v,m='peer admission denied')=>{if(!v)throw Error(m)};
const keys=(o,k)=>o&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
const hex=v=>typeof v==='string'&&H.test(v);
export function peerPublicKey(raw){check(hex(raw)&&raw!=='0'.repeat(64));return createPublicKey({key:Buffer.concat([SPKI,Buffer.from(raw,'hex')]),format:'der',type:'spki'})}
export function peerRawKey(key){const pub=key.type==='private'?createPublicKey(key):key;check(pub.asymmetricKeyType==='ed25519');return pub.export({type:'spki',format:'der'}).subarray(-32).toString('hex')}
const envelope=(v,kind,peer)=>{const e=verifyEnvelope(v);check(e.kind===kind&&e.publicKey===peer,'pinned peer/signature mismatch');return e};
function timekeeper(now,initial=0){let floor=initial;const time=()=>{const t=now();check(Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-TTL&&t>=floor,'clock rollback');floor=t;return t};time.floor=()=>floor;return time}
function live(p,t){check(Number.isSafeInteger(p.issuedAt)&&Number.isSafeInteger(p.expiresAt)&&p.issuedAt>=0&&p.issuedAt<=t&&p.expiresAt>t&&p.expiresAt<=p.issuedAt+TTL,'expired or invalid admission')}
const session=o=>{const v=o?.descriptor?.session;check(Array.isArray(v)&&v.length===16&&v.every(x=>Number.isInteger(x)&&x>=0&&x<=255));const s=Buffer.from(v).toString('hex');check(S.test(s)&&s!=='0'.repeat(32));return s};
function cardInfo(card,peer,local,t,historical=false){
 const e=envelope(card,'peer.discovery.card.v1',peer),p=e.payload;check(keys(p,['audience','challenge','generation','previous','binding','issuedAt','expiresAt'])&&p.audience===actorId(local)&&hex(p.challenge)&&Number.isSafeInteger(p.generation)&&p.generation>=1&&p.generation<=MAX&&(p.previous===null||hex(p.previous)),'invalid card');
 if(historical)check(Number.isSafeInteger(p.issuedAt)&&Number.isSafeInteger(p.expiresAt)&&p.issuedAt>=0&&p.issuedAt<=t&&p.expiresAt>p.issuedAt&&p.expiresAt<=p.issuedAt+TTL,'invalid historical card');else live(p,t);const b=verifyRecipientBinding(p.binding,peerPublicKey(peer));return {e,p,id:recordId(e),encryption:b.encryption};
}
function offerMatches(offer,card,sender,recipient){
 const d=offer?.descriptor;check(d&&Array.isArray(d.sender)&&Array.isArray(d.recipient)&&Array.isArray(d.recipient_encryption));
 check(Buffer.from(d.sender).toString('hex')===sender&&Buffer.from(d.recipient).toString('hex')===recipient&&Buffer.from(d.recipient_encryption).toString('hex')===card.encryption,'offer key/card mismatch');return session(offer);
}
function restored(restore,role,local,peer,now){
 const empty={version:1,role,local,peer,current:null,sessions:[],challenges:[],floor:0},r=restore??empty;
 check(keys(r,Object.keys(empty))&&r.version===1&&r.role===role&&r.local===local&&r.peer===peer&&Number.isSafeInteger(r.floor)&&r.floor>=0,'invalid durable admission state');
 for(const [list,re] of [[r.sessions,S],[r.challenges,H]])check(Array.isArray(list)&&list.length<=MAX&&new Set(list).size===list.length&&list.every(x=>typeof x==='string'&&re.test(x)),'invalid durable replay state');
 check(role!=='sender'||r.challenges.length===0,'invalid sender challenges');
 const time=timekeeper(now,r.floor),t=time(),current=r.current===null?null:role==='sender'?cardInfo(r.current,peer,local,t,true):cardInfo(r.current,local,peer,t,true);
 return {time,current,sessions:new Set(r.sessions),challenges:new Set(r.challenges)};
}
function snapshot(role,local,peer,current,sessions,challenges,time){return {version:1,role,local,peer,current:current?.e??null,sessions:[...sessions],challenges:[...challenges],floor:time.floor()}}
export function createPinnedSender(signing,recipientPin,{now=Date.now,restore=null}={}){
 const local=peerRawKey(signing);peerPublicKey(recipientPin);check(local!==recipientPin);const r=restored(restore,'sender',local,recipientPin,now),{time,sessions,challenges}=r;
 let challenge=null,current=r.current;const invitations=new Map();
 function requestDiscovery(){const t=time();challenge=signEnvelope(signing,'peer.discovery.challenge.v1',{audience:actorId(recipientPin),previous:current?.id??null,generation:(current?.p.generation??0)+1,issuedAt:t,expiresAt:t+TTL});return challenge}
 function admitCard(card,approvedId){
  const t=time();check(challenge,'no pending challenge');live(challenge.payload,t);
  const c=cardInfo(card,recipientPin,local,t);check(c.id===approvedId&&c.p.challenge===recordId(challenge)&&c.p.generation===challenge.payload.generation&&c.p.previous===challenge.payload.previous,'exact discovery approval/challenge mismatch');
  check(c.p.expiresAt<=challenge.payload.expiresAt&&(!current||c.encryption!==current.encryption),'rotation must select a new key');current=c;challenge=null;return c.e;
 }
 function invite(offer,approvedOfferDigest){
  const t=time();check(current&&sessions.size<MAX,'no current card or capacity');live(current.p,t);
  const id=session(offer);check(!sessions.has(id)&&hash(offer)===approvedOfferDigest,'replay or offer approval mismatch');offerMatches(offer,current,local,recipientPin);
  const e=signEnvelope(signing,'peer.capsule.invite.v1',{audience:actorId(recipientPin),card:current.id,offer:hash(offer),session:id,issuedAt:t,expiresAt:Math.min(t+TTL,current.p.expiresAt)});
  sessions.add(id);invitations.set(recordId(e),{e,status:'pending'});return e;
 }
 function authorize(invite,offer,params,receipt,ciphertext){
  const t=time(),id=recordId(invite),r=invitations.get(id);check(r?.status==='pending','unknown or replayed invite');r.status='spent'; // one-shot even on invalid
  live(r.e.payload,t);check(current?.id===r.e.payload.card&&hash(offer)===r.e.payload.offer,'stale card or offer');
  const e=envelope(receipt,'peer.capsule.admit.v1',recipientPin),p=e.payload;check(keys(p,['invite','params','session','audience'])&&p.invite===id&&p.params===hash(params)&&p.session===r.e.payload.session&&p.audience===actorId(local),'exact recipient admission mismatch');return verifyEncryptedAcceptance(offer,params,ciphertext,peerPublicKey(recipientPin));
 }
 return Object.freeze({requestDiscovery,admitCard,invite,authorize,currentCard:()=>current?.e??null,snapshot:()=>snapshot('sender',local,recipientPin,current,sessions,challenges,time)});
}
export function createPinnedRecipient(signing,senderPin,{now=Date.now,restore=null}={}){
 const local=peerRawKey(signing);peerPublicKey(senderPin);check(local!==senderPin);const r=restored(restore,'recipient',local,senderPin,now),{time,sessions,challenges}=r;
 let current=r.current;const tickets=new Map();
 function advertise(challenge,binding,approvedChallengeId){
  const t=time(),e=envelope(challenge,'peer.discovery.challenge.v1',senderPin),p=e.payload,id=recordId(e);live(p,t);
  check(keys(p,['audience','previous','generation','issuedAt','expiresAt'])&&p.audience===actorId(local)&&p.previous===(current?.id??null)&&p.generation===(current?.p.generation??0)+1&&p.generation<=MAX&&id===approvedChallengeId&&!challenges.has(id)&&challenges.size<MAX,'stale discovery or explicit approval missing');
  const b=verifyRecipientBinding(binding,peerPublicKey(local));check(!current||b.encryption!==current.encryption,'rotation requires different encryption key');
  const card=signEnvelope(signing,'peer.discovery.card.v1',{audience:actorId(senderPin),challenge:id,generation:p.generation,previous:p.previous,binding,issuedAt:t,expiresAt:Math.min(t+TTL,p.expiresAt)});
  current=cardInfo(card,local,senderPin,t);challenges.add(id);return card;
 }
 function reserve(invite,offer){
  const t=time(),e=envelope(invite,'peer.capsule.invite.v1',senderPin),p=e.payload;live(p,t);
  check(current&&keys(p,['audience','card','offer','session','issuedAt','expiresAt'])&&p.audience===actorId(local)&&p.card===current.id&&p.expiresAt<=current.p.expiresAt&&p.offer===hash(offer)&&p.session===offerMatches(offer,current,senderPin,local)&&!sessions.has(p.session)&&sessions.size<MAX,'stale, forged or replayed invitation');
  const id=recordId(e);sessions.add(p.session);tickets.set(id,{e,status:'reserved'});return id;
 }
 function approve(id,params){
  const t=time(),r=tickets.get(id);check(r?.status==='reserved','replay or unknown reservation');r.status='spent';
  live(r.e.payload,t);check(current?.id===r.e.payload.card&&session(params)===r.e.payload.session&&hash({descriptor:params.descriptor,offer_signature:params.offer_signature})===r.e.payload.offer,'stale card or exact offer mismatch');
  return signEnvelope(signing,'peer.capsule.admit.v1',{invite:id,params:hash(params),session:r.e.payload.session,audience:actorId(senderPin)});
 }
 function cancel(id){const r=tickets.get(id);if(r?.status!=='reserved')return false;r.status='spent';return true}
 return Object.freeze({advertise,reserve,approve,cancel,currentCard:()=>current?.e??null,snapshot:()=>snapshot('recipient',local,senderPin,current,sessions,challenges,time)});
}
