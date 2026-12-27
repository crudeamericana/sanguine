// Synthetic issuer protocol only. This adapter never verifies a real person.
import {randomBytes} from 'node:crypto';
import {hash,verifyEnvelope} from './core.mjs';
const HEX=/^[0-9a-f]{64}$/;
const TTL=5*60*1000, MAX=4096;
function ck(v,m){if(!v)throw Error(m)}
function id(v){ck(typeof v==='string'&&HEX.test(v),'invalid opaque identifier');return v}
function exact(o,keys){ck(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k)),'unexpected attestation fields')}
function timestamp(t){ck(Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-TTL,'invalid attestation time');return t}
export function createPersonhoodAdapter({audience,trustedIssuers,now=Date.now,checkpoint}={}){
  id(audience);ck(typeof now==='function'&&Array.isArray(trustedIssuers)&&trustedIssuers.length>0&&trustedIssuers.length<=32,'trusted issuer configuration required');
  const trust=new Map(),pending=new Map(),receipts=new Map(),subjects=new Map(),challengeUsed=new Set(),issuerNonces=new Set(),consentNonces=new Set();
  for(const entry of trustedIssuers){
    exact(entry,['issuer','from','until']);id(entry.issuer);timestamp(entry.from);
    if(entry.until!==null){timestamp(entry.until);ck(entry.until>entry.from,'invalid issuer interval')}
    ck(!trust.has(entry.issuer),'duplicate issuer configuration');
    trust.set(entry.issuer,{issuer:entry.issuer,from:entry.from,until:entry.until});
  }
  function time(){return timestamp(now())}
  function trustedAt(issuer,t){const x=trust.get(issuer);return Boolean(x&&t>=x.from&&(x.until===null||t<x.until))}
  function checkPair(consentRaw,attestationRaw,admittedAt) {
    timestamp(admittedAt);
    const consent=verifyEnvelope(consentRaw),attestation=verifyEnvelope(attestationRaw),p=consent.payload,a=attestation.payload;
    ck(consent.kind==='personhood.consent'&&attestation.kind==='personhood.attestation','wrong proof type');
    exact(p,['challenge','audience','expiresAt']);exact(a,['actor','challenge','audience','subject','expiresAt','consentId']);
    id(p.challenge);id(a.subject);id(a.actor);id(a.consentId);timestamp(p.expiresAt);timestamp(a.expiresAt);
    ck(p.audience===audience&&a.audience===audience&&a.actor===consent.actor&&a.challenge===p.challenge&&a.expiresAt===p.expiresAt&&a.consentId===hash(consent),'attestation binding rejected');
    ck(admittedAt<a.expiresAt&&a.expiresAt-admittedAt<=TTL,'attestation expired or excessive lifetime');
    ck(attestation.actor!==consent.actor&&trustedAt(attestation.actor,admittedAt),'untrusted or self issuer');
    return {proof:hash(attestation),actor:consent.actor,subject:a.subject,challenge:p.challenge,expiresAt:a.expiresAt,consent,attestation,admittedAt};
  }
  function record(r){
    const issuerNonce=r.attestation.actor+':'+r.attestation.nonce, consentNonce=r.consent.actor+':'+r.consent.nonce;
    ck(receipts.size<MAX&&!receipts.has(r.proof)&&!challengeUsed.has(r.challenge)&&!issuerNonces.has(issuerNonce)&&!consentNonces.has(consentNonce)&&!subjects.has(r.subject),'duplicate proof, challenge, nonce or subject');
    receipts.set(r.proof,r);subjects.set(r.subject,r.actor);challengeUsed.add(r.challenge);issuerNonces.add(issuerNonce);consentNonces.add(consentNonce);
  }
  if(checkpoint!==undefined){
    exact(checkpoint,['version','audience','receipts']);ck(checkpoint.version===1&&checkpoint.audience===audience&&Array.isArray(checkpoint.receipts)&&checkpoint.receipts.length<=MAX,'invalid checkpoint');
    let last=-1;const current=time();
    for(const row of checkpoint.receipts){exact(row,['consent','attestation','admittedAt']);ck(row.admittedAt>=last&&row.admittedAt<=current,'checkpoint time ordering');const r=checkPair(row.consent,row.attestation,row.admittedAt);record(r);last=row.admittedAt}
  }
  function challenge(actor){
    id(actor);const t=time();for(const [k,v] of pending)if(v.expiresAt<=t)pending.delete(k);
    ck(pending.size<MAX&&receipts.size<MAX,'challenge capacity');
    const token=randomBytes(32).toString('hex'),c=Object.freeze({actor,challenge:token,audience,expiresAt:t+TTL});
    ck(!challengeUsed.has(token)&&!pending.has(token),'challenge collision');pending.set(token,c);return c;
  }
  function accept({consent,attestation}={}){
    const t=time(),r=checkPair(consent,attestation,t),issued=pending.get(r.challenge);
    ck(issued&&issued.actor===r.actor&&issued.expiresAt===r.expiresAt,'unknown or mismatched challenge');
    const last=[...receipts.values()].at(-1);ck(!last||r.admittedAt>=last.admittedAt,'clock moved backwards');
    record(r);pending.delete(r.challenge);return Object.freeze({actor:r.actor,proof:r.proof,expiresAt:r.expiresAt,assurance:'synthetic-issuer-evidence'});
  }
  function lookup({actor,proof}={}){id(actor);id(proof);const r=receipts.get(proof);ck(r&&r.actor===actor,'proof lookup rejected');return r}
  function verifyPersonhood(input){const r=lookup(input);return Object.freeze({subject:r.subject})}
  function verifyFresh(input){const r=lookup(input),t=time();ck(t>=r.admittedAt&&t<r.expiresAt&&trustedAt(r.attestation.actor,t),'proof no longer fresh');return Object.freeze({subject:r.subject})}
  function revokeIssuer(issuer){
    id(issuer);const old=trust.get(issuer),t=time();ck(old&&old.until===null&&t>old.from,'issuer not active or interval invalid');old.until=t;
  }
  function rotateIssuer(oldIssuer,newIssuer){
    id(newIssuer);ck(!trust.has(newIssuer)&&trust.size<32,'issuer already known or trust capacity');
    const t=time();const old=trust.get(id(oldIssuer));ck(old&&old.until===null&&t>old.from,'issuer not active or interval invalid');
    old.until=t;trust.set(newIssuer,{issuer:newIssuer,from:t,until:null});
  }
  // Both are private host exports; trustConfiguration is trusted operator
  // state, never imported from an untrusted checkpoint. Pending challenges die
  // on restart; accepted signed receipts survive only with anchored trust.
  return Object.freeze({challenge,accept,verifyPersonhood,verifyFresh,revokeIssuer,rotateIssuer,
    trustConfiguration:()=>structuredClone([...trust.values()]),
    checkpoint:()=>({version:1,audience,receipts:[...receipts.values()].map(r=>({consent:structuredClone(r.consent),attestation:structuredClone(r.attestation),admittedAt:r.admittedAt}))})
  });
}
