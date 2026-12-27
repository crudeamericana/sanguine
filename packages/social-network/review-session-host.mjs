// Trusted local native review coordinator; no plaintext review packet crosses the UI boundary.
// Ephemeral sessions and outgoing request state are deliberately in-memory and expire.
import {recordId,verifyEnvelope,hash} from './core.mjs';
import {createPrivateReviewRecipient,sealPrivateReview,preparePrivateReviewFile,writePrivateReviewFile,inspectPrivateReviewFile} from './private-review-file.mjs';
const H=/^[a-f0-9]{64}$/;
const exact=(x,keys)=>{if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==keys.length||!keys.every(k=>Object.hasOwn(x,k)))throw Error('Unexpected local review command')};
const ok=(text,data={})=>({ok:true,text,data});
export function createReviewSessionHost({host,vault,now=Date.now}){
 let recipient=null,incoming=null,outgoing=null,originalRequest=null,pending=null,sealedPacket=null,receivedPacket=null;
 async function selected(){const s=await host.perform({command:'status'}),actor=s?.data?.selected;if(!s.ok||typeof actor!=='string'||!H.test(actor)||!vault.list().some(x=>x.id===actor))throw Error('Select your active local identity');return actor}
 function signer(actor){return {actor,sign:(kind,payload)=>vault.sign(actor,kind,payload)}}
 function clear(){recipient?.close();recipient=null;incoming=null;outgoing=null;originalRequest=null;pending=null;sealedPacket=null;receivedPacket=null}
 async function perform(x){
  if(x.command==='select'||x.command==='lock'){clear();return host.perform(x)}
  if(x.command==='review-channel-reset'){exact(x,['command']);clear();return ok('Local review session cleared')}
  if(x.command==='review-channel-session'){
   exact(x,['command','peer','expiresAt','approved']);const actor=await selected();if(x.approved!==true||!H.test(x.peer)||x.peer===actor||vault.list().some(v=>v.id===x.peer))throw Error('Distinct explicitly pinned reviewer key required');
   recipient?.close();recipient=createPrivateReviewRecipient({localKey:signer(actor),peer:x.peer,now});
   const session=await recipient.session({expiresAt:x.expiresAt,approved:true});return ok('Share this signed receive session with the selected key; no private draft included.',{session})
  }
  if(x.command==='review-channel-seal'){
   exact(x,['command','peer','session','approvedDigest','approved']);const actor=await selected();if(x.approved!==true||!outgoing||outgoing.actor!==actor||x.approvedDigest!==recordId(outgoing))throw Error('Exact outgoing review approval required');
   const sealed=await sealPrivateReview({localKey:signer(actor),peer:x.peer,session:x.session,review:outgoing,approvedDigest:x.approvedDigest,now});outgoing=null;sealedPacket=sealed;return ok('Encrypted private review packet ready for explicit local file handoff.',{digest:sealed.digest,size:sealed.size,recipient:x.peer})
  }
  if(x.command==='review-file-write'){
   exact(x,['command','root','filename','approvedDigest','approved']);if(x.approved!==true||!sealedPacket||sealedPacket.digest!==x.approvedDigest)throw Error('Exact encrypted file approval required');
   const result=await writePrivateReviewFile({root:x.root,filename:x.filename,packet:sealedPacket.packet,approvedDigest:x.approvedDigest,now});sealedPacket=null;return ok('Encrypted review file written; no plaintext draft exported.',result)
  }
  if(x.command==='review-file-read'){
   exact(x,['command','root','filename','approved']);if(x.approved!==true)throw Error('Explicit selected encrypted file required');
   const loaded=await inspectPrivateReviewFile({root:x.root,filename:x.filename});const meta=preparePrivateReviewFile(loaded.packet);receivedPacket=loaded.packet;return ok('Encrypted packet inspected; approve exact digest before opening.',meta)
  }
  if(x.command==='review-channel-open'){
   exact(x,['command','approvedDigest','approved']);if(x.approved!==true||!recipient||!receivedPacket)throw Error('Explicit receive session and packet approval required');
   const actor=await selected(),opened=recipient.open(receivedPacket,{approvedDigest:x.approvedDigest});const e=verifyEnvelope(opened);if(!['review.request','review.response'].includes(e.kind)||e.actor===actor)throw Error('Unexpected private review packet');
   incoming=e;receivedPacket=null;return ok('Encrypted review opened locally; no approval or publication applied.',{id:recordId(e),kind:e.kind,sender:e.actor})
  }
  if(x.command==='review-request-inspect'){exact(x,['command']);if(incoming?.kind!=='review.request')throw Error('Open an encrypted review request first');return host.perform({command:'review-request-inspect',request:incoming})}
  if(x.command==='prepare'){
   let action=x.action;pending=null;
   if(action?.command==='review-request-approve'){exact(action,['command','approvedDigest']);if(incoming?.kind!=='review.request')throw Error('Open exact encrypted review request first');action={...action,request:incoming}}
   if(action?.command==='review-response-import'){exact(action,['command']);if(!originalRequest||incoming?.kind!=='review.response')throw Error('Open response for current outgoing request first');action={...action,request:originalRequest,response:incoming}}
   const r=await host.perform({...x,action});if(r.ok)pending={command:action.command,token:r.token};return r
  }
  if(x.command==='confirm'){
   const p=pending;pending=null;const r=await host.perform(x);
   if(!r.ok||!p||p.token!==x.token)return r;
   if(p.command==='review-request-export'){const e=verifyEnvelope(r.data.request);originalRequest=e;outgoing=e;return ok('Exact review is staged privately; seal to the selected recipient session.',{id:recordId(e),kind:e.kind,recipient:e.payload.reviewer})}
   if(p.command==='review-request-approve'){const e=verifyEnvelope(r.data.response);outgoing=e;incoming=null;return ok('Signed response staged privately; seal to the owner receive session.',{id:recordId(e),kind:e.kind,recipient:e.payload.owner})}
   if(p.command==='review-response-import'){incoming=null;originalRequest=null}
   return r
  }
  return host.perform(x)
 }
 return Object.freeze({perform,close:async()=>{clear();await host.close()}})
}
