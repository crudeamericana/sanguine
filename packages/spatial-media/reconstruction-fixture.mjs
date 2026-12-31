// QA-only protocol. No process, decoder, filesystem, network, GPU or model.
// Synthetic tokens are not photographs; this code cannot launch a worker.
import {createHash,randomBytes} from 'node:crypto';
import {canonical} from '../app-framework/protocol.mjs';
import {pointScene} from './point-cloud.mjs';
import {sanitizePointScene,inspectSpatialBundle,MAX_MANIFEST,THUMB_BYTES,STRIDE} from './spatial-bundle.mjs';
import {LIMITS as POINT_LIMITS} from './point-cloud.mjs';
const H=/^[a-f0-9]{64}$/, ID=/^[a-f0-9]{32}$/;
const hash=b=>createHash('sha256').update(b).digest('hex');
const digest=x=>hash(Buffer.from(canonical(x)));
const hex=x=>typeof x==='string'&&H.test(x);
const id=x=>typeof x==='string'&&ID.test(x);
const check=(ok,m)=>{if(!ok)throw Error(m)};
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const integer=(x,min,max)=>Number.isSafeInteger(x)&&!Object.is(x,-0)&&x>=min&&x<=max;
const tokenPrefix='paradise.synthetic-photo.v1:';
export const RESOURCE_LIMITS=Object.freeze({inputs:20,inputBytes:100*1024*1024,stagedBytes:256*1024*1024,workerMemory:1024*1024*1024,deadlineMs:60000,maxEvents:128,outputBytes:POINT_LIMITS.points*STRIDE+MAX_MANIFEST+THUMB_BYTES,activeJobs:1});
const REVIEW_MS=120000;
function select(tokens){
 check(Array.isArray(tokens)&&tokens.length>=1&&tokens.length<=RESOURCE_LIMITS.inputs,'synthetic selection count');
 let total=0;const items=[],seen=new Set();
 for(const token of tokens){
  check(Buffer.isBuffer(token)&&token.length>=tokenPrefix.length+2&&token.length<=64,'synthetic fixture token required');
  const s=token.toString('ascii');check(Buffer.from(s,'ascii').equals(token)&&s.startsWith(tokenPrefix)&&/^[1-9][0-9]{0,5}\n$/.test(s.slice(tokenPrefix.length)),'real photographs and arbitrary input held');
  const content=hash(token);check(!seen.has(content),'duplicate fixture token');seen.add(content);total+=token.length;check(total<=RESOURCE_LIMITS.inputBytes,'input quota');items.push({digest:content,size:token.length});
 }
 const manifest={format:'paradise.spatial.synthetic-selection.v1',count:items.length,totalBytes:total,items};
 return {manifest,identity:digest(manifest)};
}
function validSelection(manifest,identity){
 check(exact(manifest,['format','count','totalBytes','items'])&&manifest.format==='paradise.spatial.synthetic-selection.v1'&&integer(manifest.count,1,RESOURCE_LIMITS.inputs)&&Array.isArray(manifest.items)&&manifest.items.length===manifest.count&&integer(manifest.totalBytes,1,RESOURCE_LIMITS.inputBytes),'invalid selection manifest');
 let sum=0;const seen=new Set();for(const item of manifest.items){check(exact(item,['digest','size'])&&hex(item.digest)&&integer(item.size,tokenPrefix.length+2,64)&&!seen.has(item.digest),'invalid selection item');seen.add(item.digest);sum+=item.size;}
 check(sum===manifest.totalBytes&&hex(identity)&&digest(manifest)===identity,'selection digest mismatch');
}
export function syntheticPhotoToken(n){check(integer(n,1,999999),'fixture number');return Buffer.from(tokenPrefix+String(n)+'\n')}
function limitMatch(v){return exact(v,Object.keys(RESOURCE_LIMITS))&&Object.keys(RESOURCE_LIMITS).every(k=>v[k]===RESOURCE_LIMITS[k])}
function requestOf(r){
 check(exact(r,['format','jobId','reviewDigest','actor','revision','selection','selectionDigest','mode','previous','limits'])&&r.format==='paradise.spatial.synthetic-worker-request.v1'&&id(r.jobId)&&hex(r.reviewDigest)&&hex(r.actor)&&hex(r.revision)&&['build','repair'].includes(r.mode)&&(r.mode==='build'?r.previous===null:hex(r.previous))&&limitMatch(r.limits),'invalid synthetic worker request');
 validSelection(r.selection,r.selectionDigest);return r;
}
// Pure deterministic synthetic generator: a few colored points derived from
// descriptors. No actual capture, reconstruction accuracy or OS isolation claim.
export function syntheticResult(request,sequence=1){
 const r=requestOf(request);check(integer(sequence,1,RESOURCE_LIMITS.maxEvents),'invalid sequence');
 const header=Buffer.from(`ply\nformat binary_little_endian 1.0\nelement vertex ${r.selection.count}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n`),points=Buffer.alloc(r.selection.count*STRIDE);
 const seed=Buffer.from(digest({selection:r.selectionDigest,mode:r.mode,previous:r.previous}),'hex');
 for(let i=0;i<r.selection.count;i++){const d=Buffer.from(r.selection.items[i].digest,'hex'),p=i*STRIDE;for(let axis=0;axis<3;axis++)points.writeFloatLE((d[axis]^seed[axis])/16-8,p+axis*4);for(let k=0;k<3;k++)points[p+12+k]=d[3+k];}
 const bundle=sanitizePointScene(pointScene(Buffer.concat([header,points]))),inspected=inspectSpatialBundle(bundle);
 return {kind:'completed',jobId:r.jobId,reviewDigest:r.reviewDigest,selectionDigest:r.selectionDigest,actor:r.actor,revision:r.revision,sequence,identity:inspected.identity,outputBytes:bundle.manifest.length+bundle.records.length+bundle.thumbnail.length,bundle};
}
const bindingKeys=['kind','jobId','reviewDigest','selectionDigest','actor','revision','sequence'];
const eventBinding=(r,e)=>e.jobId===r.jobId&&e.reviewDigest===r.reviewDigest&&e.selectionDigest===r.selectionDigest&&e.actor===r.actor&&e.revision===r.revision;
// All job lifecycle data are fixture-only. Only ONE pending or running request.
// No autonomous background timer: caller invokes tick; no real process to kill.
export function createReconstructionFixture({readScope,now=Date.now}={}){
 check(typeof readScope==='function'&&typeof now==='function','trusted fixture scope and clock required');
 let review=null,active=null,lastGood=null,status='idle';
 function time(){const t=now();check(integer(t,0,Number.MAX_SAFE_INTEGER-REVIEW_MS),'invalid clock');return t}
 function scoped(actor,revision){try{const s=readScope();return exact(s,['actor','revision','unlocked'])&&s.unlocked===true&&s.actor===actor&&s.revision===revision;}catch{return false;}}
 function prune(){if(lastGood&&!scoped(lastGood.actor,lastGood.revision))lastGood=null;}
 function live(){
  prune();if(!active)return false;
  const r=active.request;let valid=false;try{const t=time();valid=t>=active.lastTime&&t<=active.deadline&&scoped(r.actor,r.revision);if(valid)active.lastTime=t;}catch{}
  if(!valid){active=null;status='held';}return valid;
 }
 function stage(input){
  if(active&&live())throw Error('one active synthetic job');review=null;status='held';prune();
  check(exact(input,['actor','revision','mode','previous','tokens'])&&hex(input.actor)&&hex(input.revision)&&['build','repair'].includes(input.mode)&&scoped(input.actor,input.revision),'invalid fixture intent');
  check(input.mode==='build'?input.previous===null:lastGood&&lastGood.actor===input.actor&&lastGood.revision===input.revision&&input.previous===lastGood.inspected.identity,'exact previous candidate required');
  const chosen=select(input.tokens),issued=time();
  const target={domain:'paradise.spatial.synthetic-review.v1',actor:input.actor,revision:input.revision,mode:input.mode,previous:input.previous,selection:chosen.manifest,selectionDigest:chosen.identity,limits:{...RESOURCE_LIMITS},syntheticOnly:true,launchHeld:true,privateOnly:true};
  const reviewDigest=digest(target),ticket=randomBytes(16).toString('hex');review={target,reviewDigest,ticket,issued,lastTime:issued};status='review';
  return {ticket,reviewDigest,target:structuredClone(target),expiresAt:issued+REVIEW_MS};
 }
 function begin(input){
  const p=review;review=null;prune();if(!active)status='held';
  check(!active&&p&&exact(input,['ticket','reviewDigest','actor','revision','approved','privacyReviewed'])&&input.ticket===p.ticket&&input.reviewDigest===p.reviewDigest&&input.actor===p.target.actor&&input.revision===p.target.revision&&input.approved===true&&input.privacyReviewed===true,'fresh exact synthetic consent required');
  const t=time();check(t>=p.lastTime&&t<=p.issued+REVIEW_MS&&scoped(p.target.actor,p.target.revision),'stale review');
  check(p.target.mode==='build'||lastGood&&lastGood.inspected.identity===p.target.previous,'previous candidate changed');
  const request={format:'paradise.spatial.synthetic-worker-request.v1',jobId:randomBytes(16).toString('hex'),reviewDigest:p.reviewDigest,actor:p.target.actor,revision:p.target.revision,selection:p.target.selection,selectionDigest:p.target.selectionDigest,mode:p.target.mode,previous:p.target.previous,limits:{...RESOURCE_LIMITS}};
  active={request,deadline:t+RESOURCE_LIMITS.deadlineMs,lastTime:t,sequence:0,processed:0,stagedBytes:0};status='synthetic-active';return structuredClone(request);
 }
 function receive(e){
  check(active&&e&&e.jobId===active.request.jobId,'stale or unknown synthetic job');check(live(),'synthetic job held');const p=active,r=p.request;
  try{
   check(eventBinding(r,e)&&integer(e.sequence,1,RESOURCE_LIMITS.maxEvents)&&e.sequence===p.sequence+1,'synthetic event binding');
   if(e.kind==='progress'){
    check(exact(e,[...bindingKeys,'processed','stagedBytes'])&&integer(e.processed,p.processed,r.selection.count)&&integer(e.stagedBytes,p.stagedBytes,RESOURCE_LIMITS.stagedBytes),'invalid progress quota');
    check(e.sequence<RESOURCE_LIMITS.maxEvents,'event quota leaves no terminal');p.sequence=e.sequence;p.processed=e.processed;p.stagedBytes=e.stagedBytes;return {status:'synthetic-active',processed:p.processed,sequence:p.sequence};
   }
   if(e.kind==='failed'){
    check(exact(e,[...bindingKeys,'code'])&&['synthetic-failure','invalid-output','quota','deadline'].includes(e.code),'invalid failure event');active=null;status='failed';return {status};
   }
   check(e.kind==='completed'&&exact(e,[...bindingKeys,'identity','outputBytes','bundle'])&&hex(e.identity)&&integer(e.outputBytes,1,RESOURCE_LIMITS.outputBytes),'invalid result');
   // Independently enforce actual buffer sizes and exact sanitized type/digest.
   const b=e.bundle;check(exact(b,['manifest','records','thumbnail'])&&Buffer.isBuffer(b.manifest)&&Buffer.isBuffer(b.records)&&Buffer.isBuffer(b.thumbnail)&&b.manifest.length>0&&b.manifest.length<=MAX_MANIFEST&&b.records.length>0&&b.records.length<=POINT_LIMITS.points*STRIDE&&b.thumbnail.length===THUMB_BYTES&&e.outputBytes===b.manifest.length+b.records.length+b.thumbnail.length,'result byte quota');
   const inspected=inspectSpatialBundle(b),expected=syntheticResult(r,e.sequence);check(inspected.identity===e.identity&&e.identity===expected.identity&&e.outputBytes===expected.outputBytes,'synthetic output proof');
   check(live()&&active===p,'result scope changed');lastGood={actor:r.actor,revision:r.revision,inspected,selectionDigest:r.selectionDigest};active=null;status='synthetic-completed';
   return {status,identity:inspected.identity,privateOnly:true,committed:false,published:false,launchHeld:true};
  }catch(e){active=null;status='failed';throw e;}
 }
 function cancel(jobId){check(active&&active.request.jobId===jobId,'unknown synthetic job');active=null;review=null;prune();status='cancelled';return {status};}
 function tick(){live();if(review){try{const t=time();if(t<review.lastTime||t>review.issued+REVIEW_MS||!scoped(review.target.actor,review.target.revision)){review=null;status='held';}else review.lastTime=t;}catch{review=null;status='held';}}return {status};}
 function candidate(){prune();return lastGood?{identity:lastGood.inspected.identity,selectionDigest:lastGood.selectionDigest,bundle:lastGood.inspected.bytes(),privateOnly:true,committed:false,published:false}:null;}
 return Object.freeze({stage,begin,receive,cancel,tick,candidate,cancelReview(){if(review){review=null;status='cancelled'}}});
}
