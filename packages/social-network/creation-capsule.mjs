// Closed, inert offline transfer of a signed literal layout or complete single-parent ancestry.
// Signature attributes bytes to a public key, never to verified personhood.
import {createHash} from 'node:crypto';
import {canonical,verifyEnvelope,recordId} from './core.mjs';
import {validateCreationDescriptor,inspectCreation} from './creation-artifact.mjs';
import {inspectPortableLayout} from '../app-framework/portable-layout.mjs';
import {inspectPackage} from '../app-framework/protocol.mjs';
export const CAPSULE_FORMAT='paradise.creation-capsule.v1',CHAIN_CAPSULE_FORMAT='paradise.creation-capsule.v2',MAX_CAPSULE=64*1024,MAX_CAPSULE_ARTIFACT=16*1024,MAX_ANCESTORS=8;
const check=(v,m='invalid signed creation capsule')=>{if(!v)throw Error(m)};
const shape=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const digest=b=>createHash('sha256').update(b).digest('hex');
const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
function validate(proof,artifact){
 const signed=verifyEnvelope(proof);
 check(signed.kind==='publish.creation'&&shape(signed.payload,['postType','descriptor'])&&signed.payload.postType==='publish','original signed Publish required');
 const descriptor=validateCreationDescriptor(signed.payload.descriptor);
 check(descriptor.kind==='layout'&&descriptor.preview.kind==='layout'&&descriptor.preview.widgetTitle!==null&&descriptor.size<=MAX_CAPSULE_ARTIFACT,'only literal tool layouts supported');
 check(Buffer.isBuffer(artifact)&&artifact.length===descriptor.size&&digest(artifact)===descriptor.digest,'signed artifact mismatch');
 const portable=inspectPortableLayout(artifact);
 check(portable.recipe.widget!==null,'literal widget required');
 check(canonical(inspectCreation({...descriptor,bytes:artifact,rightsConfirmed:true}))===canonical(descriptor),'signed creation descriptor differs from exact artifact');
 const widget=inspectPackage(portable.recipe.widget);
 return {proof:signed,creationId:recordId(signed),publisher:signed.actor,descriptor,portable,widgetDigest:widget.digest};
}
export function makeCreationCapsule(proof,artifact){
 check(Buffer.isBuffer(artifact)||artifact instanceof Uint8Array,'artifact bytes required');
 check(artifact.byteLength>0&&artifact.byteLength<=MAX_CAPSULE_ARTIFACT,'artifact cap');
 const b=Buffer.from(artifact),checked=validate(proof,b);
 check(checked.descriptor.previous===null,'only original literal tool layouts supported');
 check(checked.portable.recipe.provenance.parents.length===0,'complete original provenance required; use verified remix chain');
 const bytes=Buffer.from(canonical({format:CAPSULE_FORMAT,proof:checked.proof,artifactBase64:b.toString('base64')})+'\n');
 check(bytes.length<=MAX_CAPSULE,'capsule cap');
 return {...checked,bytes,digest:digest(bytes)};
}
function checkedNode(input){
 check(shape(input,['proof','artifactBase64'])&&typeof input.artifactBase64==='string'&&input.artifactBase64.length<=Math.ceil(MAX_CAPSULE_ARTIFACT/3)*4,'closed ancestry node schema');
 const artifact=Buffer.from(input.artifactBase64,'base64');
 check(artifact.toString('base64')===input.artifactBase64,'canonical artifact encoding required');
 return {checked:validate(input.proof,artifact),encoded:{proof:input.proof,artifactBase64:input.artifactBase64}};
}
const encodeNode=(proof,artifact)=>{
 check(Buffer.isBuffer(artifact)||artifact instanceof Uint8Array,'artifact bytes required');
 check(artifact.byteLength>0&&artifact.byteLength<=MAX_CAPSULE_ARTIFACT,'artifact cap');
 return {proof,artifactBase64:Buffer.from(artifact).toString('base64')};
};
const desc=x=>({creationId:x.creationId,publisherKeyFingerprint:x.publisher,artifactDigest:x.descriptor.digest,widgetDigest:x.widgetDigest,license:x.descriptor.license});
function validateLineage(nodes){
 check(nodes.length>=2&&nodes.length<=MAX_ANCESTORS+1,'ancestry count');
 const ids=new Set(),digests=new Set();
 for(let i=0;i<nodes.length;i++){
  const child=nodes[i],parent=nodes[i+1];
  check(!ids.has(child.creationId)&&!digests.has(child.descriptor.digest),'duplicate or cyclic ancestry');ids.add(child.creationId);digests.add(child.descriptor.digest);
  check(child.descriptor.previous===(parent?.creationId??null),'unknown, reordered or incomplete signed parent');
  if(parent)check(child.descriptor.license===parent.descriptor.license&&(child.publisher!==parent.publisher||child.descriptor.version!==parent.descriptor.version),'ancestor license or version mismatch');
  const expected=nodes.slice(i+1).map(p=>({digest:p.portable.digest,author:p.portable.recipe.provenance.author}));
  check(canonical(child.portable.recipe.provenance.parents)===canonical(expected),'incomplete or conflicting recipe ancestry');
 }
}
export function makeCreationChainCapsule(proof,artifact,ancestors){
 check(Array.isArray(ancestors)&&ancestors.length>=1&&ancestors.length<=MAX_ANCESTORS,'ancestry count');
 const encoded=[encodeNode(proof,artifact),...ancestors.map(x=>{check(shape(x,['proof','artifact']),'closed ancestor input');return encodeNode(x.proof,x.artifact)})];
 const nodes=encoded.map(checkedNode).map(x=>x.checked);validateLineage(nodes);
 const bytes=Buffer.from(canonical({format:CHAIN_CAPSULE_FORMAT,nodes:encoded.map((x,i)=>({proof:nodes[i].proof,artifactBase64:x.artifactBase64}))})+'\n');
 check(bytes.length<=MAX_CAPSULE,'capsule cap');
 return {...nodes[0],ancestry:nodes.slice(1).map(desc),bytes,digest:digest(bytes)};
}
export function inspectCreationCapsule(input){
 check(Buffer.isBuffer(input)||input instanceof Uint8Array||typeof input==='string','capsule bytes required');
 const bytes=Buffer.from(input);check(bytes.length>0&&bytes.length<=MAX_CAPSULE,'capsule cap');
 const text=decoder.decode(bytes),v=JSON.parse(text);
 if(v?.format===CHAIN_CAPSULE_FORMAT){
  check(shape(v,['format','nodes'])&&Array.isArray(v.nodes)&&v.nodes.length>=2&&v.nodes.length<=MAX_ANCESTORS+1,'closed chain capsule schema');
  const nodes=v.nodes.map(checkedNode);const result=makeCreationChainCapsule(nodes[0].checked.proof,Buffer.from(nodes[0].encoded.artifactBase64,'base64'),nodes.slice(1).map(n=>({proof:n.checked.proof,artifact:Buffer.from(n.encoded.artifactBase64,'base64')})));
  check(result.bytes.equals(bytes),'canonical exact chain capsule required');return result;
 }
 check(shape(v,['format','proof','artifactBase64'])&&v.format===CAPSULE_FORMAT&&typeof v.artifactBase64==='string'&&v.artifactBase64.length<=Math.ceil(MAX_CAPSULE_ARTIFACT/3)*4,'closed capsule schema');
 const artifact=Buffer.from(v.artifactBase64,'base64');
 check(artifact.toString('base64')===v.artifactBase64,'canonical artifact encoding required');
 const result=makeCreationCapsule(v.proof,artifact);
 check(result.bytes.equals(bytes),'canonical exact capsule required');
 return result;
}
export function capsuleReview(c){return {creationId:c.creationId,publisherKeyFingerprint:c.publisher,descriptor:c.descriptor,capsuleDigest:c.digest,capsuleSize:c.bytes.length,widgetDigest:c.widgetDigest,signatureVerified:true,verifiedPersonhood:false,localOnly:true,noAutomaticExecution:true,noNetwork:true,...(c.ancestry?{ancestorCount:c.ancestry.length,ancestors:c.ancestry}: {})};}

// Keep the exact signed nodes, never infer registration or add graph identities.
// Structured capsule avoids a per-string canonical envelope limit.
export const MAX_ADMITTED_CAPSULE=48*1024;
export function capsuleNodes(c){
 const verified=inspectCreationCapsule(c.bytes),value=JSON.parse(verified.bytes);
 const nodes=value.format===CHAIN_CAPSULE_FORMAT?value.nodes:[{proof:value.proof,artifactBase64:value.artifactBase64}];
 return nodes.map(n=>({proof:n.proof,artifact:Buffer.from(n.artifactBase64,'base64')}));
}
export function admittedCapsule(value){
 const text=canonical(value)+'\n';
 check(Buffer.byteLength(text)<=MAX_ADMITTED_CAPSULE,'admitted capsule cap');
 const verified=inspectCreationCapsule(text);
 check((verified.ancestry?.length??0)<MAX_ANCESTORS,'parent chain cannot accept another generation');
 return verified;
}

// Private reviewed child marker is *not* a signed child or creator claim.
// It prevents a known exact derived declaration being re-exported as an original.
export const REMIX_DRAFT_MARKERS='signed-remix-drafts.json',MAX_REMIX_DRAFT_MARKERS=65536;
export function inspectRemixDraftMarkers(raw){
 if(raw===null)return [];
 check(typeof raw==='string'&&Buffer.byteLength(raw)<=MAX_REMIX_DRAFT_MARKERS,'remix marker cap');
 const v=JSON.parse(raw),H=/^[a-f0-9]{64}$/;
 check(shape(v,['format','records'])&&v.format==='paradise.signed-remix-drafts.v1'&&Array.isArray(v.records)&&v.records.length<=128&&raw===canonical(v)+'\n','invalid signed remix markers');
 let previous='';
 for(const r of v.records){check(shape(r,['widgetDigest','parentCreationId','parentCapsuleDigest'])&&Object.values(r).every(x=>typeof x==='string'&&H.test(x))&&r.widgetDigest>previous,'invalid signed remix marker');previous=r.widgetDigest}
 return v.records;
}
