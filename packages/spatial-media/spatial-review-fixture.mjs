// A pure QA contract fixture; NO production commit, signing, install, seed,
// publish, filesystem or authority integration. A receipt is not a capability.
import {createHash,randomBytes} from 'node:crypto';
import {canonical} from '../app-framework/protocol.mjs';
import {checkedRect} from '../app-framework/board-geometry.mjs';
import {inspectSpatialBundle} from './spatial-bundle.mjs';
const H=/^[a-f0-9]{64}$/;
const hex=x=>typeof x==='string'&&H.test(x);
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const exact=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const digest=v=>createHash('sha256').update(canonical(v)).digest('hex');
const TTL=120000;
function intentOf(x){
 check(x&&['place','export','remix'].includes(x.operation),'unsupported fixture operation');
 const fields=['operation','actor','expectedRevision'];
 if(x.operation==='place')fields.push('surface','rect');
 if(x.operation==='remix')fields.push('sourceId');
 check(exact(x,fields)&&hex(x.actor)&&hex(x.expectedRevision),'invalid fixture intent');
 if(x.operation==='place'){check(['canvas','profile'].includes(x.surface),'invalid surface');return {operation:x.operation,actor:x.actor,expectedRevision:x.expectedRevision,surface:x.surface,rect:checkedRect(x.rect)}}
 if(x.operation==='remix')check(hex(x.sourceId),'invalid remix source');
 return {...x};
}
// readScope is a synthetic trusted test harness callback, not a protocol input.
// A later production adapter must read the real board revision/vault/visibility
// and recheck its normal host approval, signature, licensing and moderation.
export function createSpatialReviewFixture({readScope,now=Date.now}={}){
 check(typeof readScope==='function'&&typeof now==='function','fixture scope and clock required');let pending=null;
 function time(){const t=now();check(Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-TTL,'invalid clock');return t}
 function scopeFor(intent,identity){
  const s=readScope(intent.operation,intent.sourceId??null);
  check(exact(s,['actor','revision','unlocked','source'])&&s.unlocked===true&&s.actor===intent.actor&&s.revision===intent.expectedRevision,'fixture scope changed');
  if(intent.operation==='remix'){
   const src=s.source;check(exact(src,['id','author','identity','visibility','license','remixAllowed','root','parent','depth'])&&src.id===intent.sourceId&&src.identity===identity&&hex(src.author)&&hex(src.root)&&(src.parent===null||hex(src.parent))&&Number.isSafeInteger(src.depth)&&src.depth>=0&&src.depth<7&&src.remixAllowed===true&&src.license==='CC0-1.0'&&(src.visibility==='public'||src.visibility==='private'&&src.author===intent.actor),'source unavailable');
   check(src.depth===0?src.parent===null&&src.root===src.id:src.parent!==null&&src.root!==src.id,'invalid source lineage');
   return structuredClone(src);
  }
  check(s.source===null,'unexpected source scope');return null;
 }
 function stage(input){
  pending=null;check(exact(input,['intent','bundle']),'unknown stage fields');const checked=intentOf(input.intent), inspected=inspectSpatialBundle(input.bundle),src=scopeFor(checked,inspected.identity),issued=time();
  const target={domain:'paradise.spatial.fixture-review.v1',intent:checked,identity:inspected.identity,manifest:inspected.manifest(),provenance:src?{root:src.root,parent:src.id,author:src.author,depth:src.depth+1}:null,license:checked.operation==='place'?null:'CC0-1.0',rightsRequired:checked.operation!=='place',privacyRequired:checked.operation!=='place',privateOnly:true,publishHeld:true};
  const reviewDigest=digest(target),ticket=randomBytes(16).toString('hex');pending={checked,inspected,src,target,reviewDigest,ticket,issued};
  return {ticket,reviewDigest,target:structuredClone(target),thumbnail:inspected.bytes().thumbnail,expiresAt:issued+TTL};
 }
 function consume(input){
  const p=pending;pending=null;
  check(exact(input,['ticket','reviewDigest','actor','expectedRevision','approved','rightsConfirmed','privacyReviewed'])&&p,'fresh fixture approval required');const t=time();
  check(input.ticket===p.ticket&&input.reviewDigest===p.reviewDigest&&input.actor===p.checked.actor&&input.expectedRevision===p.checked.expectedRevision&&input.approved===true&&t>=p.issued&&t<=p.issued+TTL,'exact fixture approval required');
  check(p.target.rightsRequired?input.rightsConfirmed===true&&input.privacyReviewed===true:input.rightsConfirmed===false&&input.privacyReviewed===false,'explicit rights/privacy review required');
  const fresh=scopeFor(p.checked,p.inspected.identity);check(canonical(fresh)===canonical(p.src),'source revision or visibility changed');
  const receipt={format:'paradise.spatial.fixture-receipt.v1',reviewDigest:p.reviewDigest,identity:p.inspected.identity,operation:p.checked.operation,actor:p.checked.actor,expectedRevision:p.checked.expectedRevision,privateOnly:true,committed:false,published:false,placementHeld:true,authority:'none',provenance:structuredClone(p.target.provenance)};
  // Never change production board state. Export/remix references remain private
  // exact bytes; a real graph owner must approve and sign a future format.
  return {receipt,candidate:p.checked.operation==='place'?structuredClone(p.checked):p.inspected.bytes()};
 }
 return Object.freeze({stage,consume,cancel(){pending=null}});
}
