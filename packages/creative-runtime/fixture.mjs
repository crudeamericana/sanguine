// Pure synthetic lifecycle and typed output admission only; no engine, interpreter,
// process, file, network, storage, GPU, provider, key access or production authority.
import {randomBytes} from 'node:crypto';
import {canonical} from '../app-framework/protocol.mjs';
import {ABI,PREVIEW,LIMITS,hex,check,exact,int,limitsMatch,capsMatch,digest,inspectCreativeCandidate} from './manifest.mjs';
const REVIEW_MS=120000, ID=/^[a-f0-9]{32}$/, id=x=>typeof x==='string'&&ID.test(x);
const bindingKeys=['kind','instanceId','reviewDigest','identity','artifactDigest','actor','revision','epoch','sequence'];
const requestKeys=['format','runtimeABI','instanceId','reviewDigest','identity','artifactDigest','actor','revision','epoch','capabilities','limits','syntheticOnly'];
function requestOf(r){
 check(exact(r,requestKeys)&&r.format==='paradise.creative.synthetic-request.v1'&&r.runtimeABI===ABI&&id(r.instanceId)&&hex(r.reviewDigest)&&hex(r.identity)&&hex(r.artifactDigest)&&hex(r.actor)&&hex(r.revision)&&hex(r.epoch)&&capsMatch(r.capabilities)&&limitsMatch(r.limits)&&r.syntheticOnly===true,'invalid fixture request');return r;
}
const bound=(r,e)=>['instanceId','reviewDigest','identity','artifactDigest','actor','revision','epoch'].every(k=>r[k]===e[k]);
export function validateFixtureFrame(f){
 check(exact(f,['format','width','height','commands'])&&f.format==='paradise.creative.frame.v1'&&int(f.width,1,LIMITS.frameWidth)&&int(f.height,1,LIMITS.frameHeight)&&Array.isArray(f.commands)&&f.commands.length<=LIMITS.commands,'invalid frame shape');
 for(const c of f.commands){
  check(c&&['rect','text'].includes(c.kind),'unknown drawing command');
  check(exact(c,c.kind==='rect'?['kind','x','y','w','h','color']:['kind','x','y','text','color'])&&int(c.x,0,f.width-1)&&int(c.y,0,f.height-1)&&typeof c.color==='string'&&/^#[0-9a-f]{6}$/.test(c.color),'invalid drawing command');
  if(c.kind==='rect')check(int(c.w,1,f.width-c.x)&&int(c.h,1,f.height-c.y),'out-of-bounds rectangle');
  else check(typeof c.text==='string'&&c.text.length>=1&&c.text.length<=128&&/^[A-Za-z0-9 .-]+$/.test(c.text),'invalid inert label');
 }
 const n=Buffer.byteLength(canonical(f));check(n<=LIMITS.frameBytes,'frame byte limit');return {frame:structuredClone(f),bytes:n};
}
// This helper makes a fixed non-executable geometry fixture from digest metadata.
// It never sees the artifact bytes and is not a runtime capability.
export function syntheticCompletion(request,sequence=1){
 const r=requestOf(request);check(int(sequence,1,LIMITS.events),'invalid sequence');
 const output=r.capabilities.includes(PREVIEW)?{format:'paradise.creative.frame.v1',width:128,height:128,commands:[{kind:'rect',x:16,y:16,w:64,h:64,color:'#'+r.artifactDigest.slice(0,6)},{kind:'text',x:8,y:96,text:'Synthetic fixture',color:'#ffffff'}]}:null;
 const outputBytes=output?validateFixtureFrame(output).bytes:0;
 return {kind:'completed',instanceId:r.instanceId,reviewDigest:r.reviewDigest,identity:r.identity,artifactDigest:r.artifactDigest,actor:r.actor,revision:r.revision,epoch:r.epoch,sequence,fuelUsed:1000,memoryBytes:4096,outputBytes,output};
}
export function createCreativeRuntimeFixture({readScope,now=Date.now}={}){
 check(typeof readScope==='function'&&typeof now==='function','fixture scope and clock required');let review=null,active=null,lastGood=null,status='idle';
 function time(){const t=now();check(int(t,0,Number.MAX_SAFE_INTEGER-REVIEW_MS),'invalid clock');return t;}
 function scope(r){try{const s=readScope();return exact(s,['actor','revision','epoch','unlocked'])&&s.unlocked===true&&s.actor===r.actor&&s.revision===r.revision&&s.epoch===r.epoch;}catch{return false;}}
 function prune(){if(lastGood&&!scope(lastGood))lastGood=null;}
 function live(){prune();if(!active)return false;let ok=false;try{const t=time();ok=t>=active.lastTime&&t<=active.deadline&&scope(active.request);if(ok)active.lastTime=t;}catch{}if(!ok){active=null;status='held';}return ok;}
 function stage(input){
  if(active&&live())throw Error('one active synthetic instance');review=null;status='held';prune();
  check(exact(input,['actor','revision','epoch','candidate'])&&hex(input.actor)&&hex(input.revision)&&hex(input.epoch)&&scope(input),'invalid fixture intent');const c=inspectCreativeCandidate(input.candidate),m=c.manifest();check(m.author===input.actor,'private claimed author mismatch');
  const issued=time(),target={domain:'paradise.creative.synthetic-review.v1',actor:input.actor,revision:input.revision,epoch:input.epoch,identity:c.identity,manifest:m,executionHeld:true,authority:'none',signatureVerified:false,privateOnly:true};
  const reviewDigest=digest(target),ticket=randomBytes(16).toString('hex');review={target,reviewDigest,ticket,issued,lastTime:issued};status='review';return {ticket,reviewDigest,target:structuredClone(target),expiresAt:issued+REVIEW_MS};
 }
 function begin(input){
  const p=review;review=null;prune();if(!active)status='held';
  check(!active&&p&&exact(input,['ticket','reviewDigest','actor','revision','epoch','approved','syntheticOnly','rightsReviewed','capabilities'])&&input.ticket===p.ticket&&input.reviewDigest===p.reviewDigest&&input.actor===p.target.actor&&input.revision===p.target.revision&&input.epoch===p.target.epoch&&input.approved===true&&input.syntheticOnly===true&&input.rightsReviewed===true&&capsMatch(input.capabilities)&&canonical(input.capabilities)===canonical(p.target.manifest.capabilityRequests),'fresh exact synthetic consent required');
  const t=time();check(t>=p.lastTime&&t<=p.issued+REVIEW_MS&&scope(p.target),'stale review');check(p.target.manifest.artifact.kind==='synthetic-token-v1','arbitrary executable launch held');
  const request={format:'paradise.creative.synthetic-request.v1',runtimeABI:ABI,instanceId:randomBytes(16).toString('hex'),reviewDigest:p.reviewDigest,identity:p.target.identity,artifactDigest:p.target.manifest.artifact.sha256,actor:p.target.actor,revision:p.target.revision,epoch:p.target.epoch,capabilities:[...p.target.manifest.capabilityRequests],limits:{...LIMITS},syntheticOnly:true};
  active={request,deadline:t+LIMITS.wallMs,lastTime:t,sequence:0,fuel:0,memory:0};status='synthetic-active';return structuredClone(request);
 }
 function receive(e){
  check(active&&e&&e.instanceId===active.request.instanceId,'stale or unknown synthetic instance');check(live(),'synthetic instance held');const p=active,r=p.request;
  try{
   check(bound(r,e)&&int(e.sequence,1,LIMITS.events)&&e.sequence===p.sequence+1,'event binding');
   if(e.kind==='progress'){
    check(exact(e,[...bindingKeys,'fuelUsed','memoryBytes'])&&int(e.fuelUsed,p.fuel,LIMITS.fuel)&&int(e.memoryBytes,p.memory,LIMITS.memoryBytes)&&e.sequence<LIMITS.events,'fixture resource quota');p.sequence=e.sequence;p.fuel=e.fuelUsed;p.memory=e.memoryBytes;return {status:'synthetic-active',sequence:p.sequence};
   }
   if(e.kind==='failed'){
    check(exact(e,[...bindingKeys,'code'])&&['synthetic-failure','quota','deadline','invalid-frame'].includes(e.code),'invalid failure event');active=null;status='failed';return {status};
   }
   check(e.kind==='completed'&&exact(e,[...bindingKeys,'fuelUsed','memoryBytes','outputBytes','output'])&&int(e.fuelUsed,p.fuel,LIMITS.fuel)&&int(e.memoryBytes,p.memory,LIMITS.memoryBytes)&&int(e.outputBytes,0,LIMITS.frameBytes),'invalid terminal result');
   const expected=syntheticCompletion(r,e.sequence);
   let output=null;if(r.capabilities.includes(PREVIEW)){const v=validateFixtureFrame(e.output);check(v.bytes===e.outputBytes&&canonical(v.frame)===canonical(expected.output),'fixture output mismatch');output=v.frame;}
   else check(e.output===null&&e.outputBytes===0,'undeclared preview capability');
   check(e.fuelUsed===expected.fuelUsed&&e.memoryBytes===expected.memoryBytes&&e.outputBytes===expected.outputBytes&&live()&&active===p,'terminal proof or scope changed');
   lastGood={actor:r.actor,revision:r.revision,epoch:r.epoch,identity:r.identity,output};active=null;status='synthetic-completed';return {status,identity:r.identity,output:structuredClone(output),privateOnly:true,committed:false,published:false,executionHeld:true,authority:'none'};
  }catch(e){active=null;status='failed';throw e;}
 }
 function cancel(instanceId){check(active&&active.request.instanceId===instanceId,'unknown synthetic instance');active=null;review=null;prune();status='cancelled';return {status};}
 function tick(){live();if(review){try{const t=time();if(t<review.lastTime||t>review.issued+REVIEW_MS||!scope(review.target)){review=null;status='held';}else review.lastTime=t;}catch{review=null;status='held';}}return {status};}
 function candidate(){prune();return lastGood?{identity:lastGood.identity,output:structuredClone(lastGood.output),privateOnly:true,committed:false,published:false,executionHeld:true,authority:'none'}:null;}
 return Object.freeze({stage,begin,receive,cancel,tick,candidate,cancelReview(){if(review){review=null;status='cancelled'}},revoke(){review=null;active=null;lastGood=null;status='held';return {status};}});
}
