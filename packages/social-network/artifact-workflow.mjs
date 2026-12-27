// Trusted local host boundary: reviewed artifacts are data, never installed or executed automatically.
import {randomBytes} from 'node:crypto';
import {actorId,canonical as socialCanonical} from './core.mjs';
import {canonical,inspectPackage,sha256} from '../app-framework/protocol.mjs';
import {createCommunityControls,inspectBundle} from '../community-index/controls.mjs';
import {exportPublication} from '../community-index/publication.mjs';
const H=/^[a-f0-9]{64}$/, MAX_BYTES=32768, TTL=120000;
const check=(ok,message)=>{if(!ok)throw Error(message)};
const clone=x=>structuredClone(x);
function hex(x){return typeof x==='string'&&H.test(x)}
function exact(x,fields){check(x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k)),'invalid approval fields')}
const APPROVAL=['ticket','releaseId','viewer','digest','resources','approved','licenseReviewed'];
export function createArtifactWorkflow({getRelease,store,resolveSigner,now=Date.now}={}){
 check(typeof getRelease==='function'&&typeof resolveSigner==='function'&&typeof now==='function','trusted graph, signer and clock required');
 const controls=createCommunityControls(store);let pending=null;
 function time(){const t=now();check(Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-TTL,'invalid clock');return t}
 function reset(){pending=null;controls.cancel()}
 function lookup(releaseId,viewer){
  check(hex(releaseId)&&hex(viewer),'authenticated viewer and release required');
  const r=getRelease(releaseId,viewer);
  check(r&&r.id===releaseId&&['public','private'].includes(r.visibility)&&hex(r.actor)&&hex(r.repo),'release unavailable');
  check(typeof r.bundle==='string'&&Buffer.byteLength(r.bundle)>0&&Buffer.byteLength(r.bundle)<=MAX_BYTES,'bounded release bytes required');
  const raw=r.bundle, size=Buffer.byteLength(raw), digest=sha256(Buffer.from(raw));
  check(r.digest===digest&&r.size===size,'release byte digest or size mismatch');
  const b=inspectBundle(raw);
  check(r.artifact===b.publication&&r.actor===actorId(b.author)&&r.version===b.manifest.version&&r.title===b.manifest.title,'release evidence mismatch');
  const parsed=JSON.parse(raw), leaf=parsed.chain.at(-1), pkg=inspectPackage(leaf.package);
  check(pkg.digest===b.lineage.at(-1).manifest,'manifest evidence mismatch');
  const fingerprint=socialCanonical({id:r.id,repo:r.repo,actor:r.actor,digest,size,artifact:r.artifact,visibility:r.visibility,version:r.version,title:r.title});
  return {raw,digest,size,b,pkg,parsed,fingerprint};
 }
 function ticket(){return randomBytes(16).toString('hex')}
 function consume(input,phase,fields=APPROVAL){
  const p=pending;pending=null;
  try{
   exact(input,fields);
   const t=time();
   check(p&&p.phase===phase&&p.ticket===input.ticket&&p.releaseId===input.releaseId&&p.viewer===input.viewer&&p.digest===input.digest&&t>=p.issued&&t<=p.issued+TTL,'fresh exact artifact review required');
   check(input.approved===true&&input.licenseReviewed===true&&Array.isArray(input.resources)&&input.resources.length===0,'exact license and zero-resource consent required');
   const fresh=lookup(p.releaseId,p.viewer);
   check(fresh.fingerprint===p.fingerprint&&fresh.b.resources.length===0,'release changed or resource access held');
   return {p,fresh};
  }catch(e){reset();throw e}
 }
 function inspect(input){
  reset();exact(input,['releaseId','viewer']);
  const fresh=lookup(input.releaseId,input.viewer), k=ticket(), reviewed=controls.inspect(fresh.raw), issued=time();
  const canInstall=fresh.b.resources.length===0,canFork=canInstall&&fresh.b.manifest.source.kind==='declarative'&&fresh.b.lineage.length<8;
  pending={phase:'parent',ticket:k,releaseId:input.releaseId,viewer:input.viewer,digest:fresh.digest,fingerprint:fresh.fingerprint,controlTicket:reviewed.ticket,controlDigest:reviewed.digest,issued};
  return clone({ticket:k,releaseId:input.releaseId,viewer:input.viewer,digest:fresh.digest,bundleDigest:fresh.b.digest,packageDigest:fresh.pkg.digest,size:fresh.size,publication:fresh.b.publication,manifest:fresh.b.manifest,preview:fresh.pkg.widget.blocks,resources:fresh.b.resources,licenseText:fresh.b.licenseText,attribution:fresh.b.attribution,lineage:fresh.b.lineage,expiresAt:issued+TTL,canInstall,canFork,heldReason:canInstall?null:'resource-bearing artifacts require a separate supported grant'});
 }
 function install(input){
  const {p}=consume(input,'parent');
  try{return controls.install({ticket:p.controlTicket,digest:p.controlDigest,resources:[],approved:true,licenseReviewed:true})}finally{reset()}
 }
 function stageFork(input){
  const {p,fresh}=consume(input,'parent',[...APPROVAL,'id','version','title','edits']);
  try{
   check(fresh.b.manifest.source.kind==='declarative'&&fresh.b.lineage.length<8&&!fresh.b.lineage.some(x=>x.id===input.id),'declarative fork and distinct lineage ID required');
   check(Array.isArray(input.edits),'literal edits array required');
   const opts={ticket:p.controlTicket,digest:p.controlDigest,resources:[],approved:true,licenseReviewed:true,id:input.id,version:input.version,title:input.title};
   const prepared=input.edits.length?controls.remix({...opts,edits:input.edits}):controls.fork(opts);
   const child=inspectPackage(prepared.draft.bytes);
   check(child.resources.length===0&&child.manifest.source.kind==='declarative','fork capabilities held');
   const issued=time(), k=ticket();
   // Keep private immutable copies; returned preview/draft edits cannot change the approval target.
   const draft=clone(prepared.draft);
   pending={phase:'child',ticket:k,releaseId:p.releaseId,viewer:p.viewer,digest:child.digest,fingerprint:p.fingerprint,draft,issued};
   return clone({ticket:k,releaseId:p.releaseId,viewer:p.viewer,digest:child.digest,manifest:child.manifest,preview:child.widget.blocks,resources:child.resources,licenseText:draft.licenseText,attribution:draft.attribution,parent:draft.parent,lineage:fresh.b.lineage,draft,expiresAt:issued+TTL,requiresTrustedSigner:true});
  }catch(e){pending=null;throw e}finally{controls.cancel()}
 }
 function approveFork(input){
  const {p,fresh}=consume(input,'child');
  try{
   const child=inspectPackage(p.draft.bytes);
   check(child.digest===p.digest&&child.resources.length===0&&p.draft.parent===fresh.b.publication,'exact child/parent evidence required');
   const signer=resolveSigner(p.viewer);
   check(signer&&hex(signer.author)&&actorId(signer.author)===p.viewer&&signer.privateKey,'trusted viewer signing identity required');
   const signed=exportPublication(child.bytes,{author:signer.author,privateKey:signer.privateKey,parent:p.draft.parent,licenseText:p.draft.licenseText,attribution:p.draft.attribution,approval:{digest:child.digest,resources:[]},licenseReviewed:true});
   const bundle=canonical({format:'paradise.community.bundle.v1',chain:[...fresh.parsed.chain,signed]})+'\n';
   check(Buffer.byteLength(bundle)<=MAX_BYTES,'fork bundle exceeds local social bound');
   const b=inspectBundle(bundle);
   check(b.author===signer.author&&b.resources.length===0&&b.lineage.length===fresh.b.lineage.length+1,'fork lineage verification failed');
   return clone({bundle,packageDigest:child.digest,publication:b.publication,manifest:b.manifest,lineage:b.lineage,attribution:b.attribution,licenseText:b.licenseText,published:false});
  }finally{reset()}
 }
 return Object.freeze({inspect,install,stageFork,approveFork,cancel:reset});
}
