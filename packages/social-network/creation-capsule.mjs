// Closed, inert offline transfer of one original signed literal layout.
// Signature attributes bytes to a public key, never to verified personhood.
import {createHash} from 'node:crypto';
import {canonical,verifyEnvelope,recordId} from './core.mjs';
import {validateCreationDescriptor,inspectCreation} from './creation-artifact.mjs';
import {inspectPortableLayout} from '../app-framework/portable-layout.mjs';
import {inspectPackage} from '../app-framework/protocol.mjs';
export const CAPSULE_FORMAT='paradise.creation-capsule.v1',MAX_CAPSULE=64*1024,MAX_CAPSULE_ARTIFACT=16*1024;
const check=(v,m='invalid signed creation capsule')=>{if(!v)throw Error(m)};
const shape=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const digest=b=>createHash('sha256').update(b).digest('hex');
const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
function validate(proof,artifact){
 const signed=verifyEnvelope(proof);
 check(signed.kind==='publish.creation'&&shape(signed.payload,['postType','descriptor'])&&signed.payload.postType==='publish','original signed Publish required');
 const descriptor=validateCreationDescriptor(signed.payload.descriptor);
 check(descriptor.kind==='layout'&&descriptor.previous===null&&descriptor.preview.kind==='layout'&&descriptor.preview.widgetTitle!==null&&descriptor.size<=MAX_CAPSULE_ARTIFACT,'only original literal tool layouts supported');
 check(Buffer.isBuffer(artifact)&&artifact.length===descriptor.size&&digest(artifact)===descriptor.digest,'signed artifact mismatch');
 const portable=inspectPortableLayout(artifact);
 check(portable.recipe.widget!==null&&portable.recipe.provenance.parents.length===0,'complete original provenance required; remix chains held');
 check(canonical(inspectCreation({...descriptor,bytes:artifact,rightsConfirmed:true}))===canonical(descriptor),'signed creation descriptor differs from exact artifact');
 const widget=inspectPackage(portable.recipe.widget);
 return {proof:signed,creationId:recordId(signed),publisher:signed.actor,descriptor,portable,widgetDigest:widget.digest};
}
export function makeCreationCapsule(proof,artifact){
 check(Buffer.isBuffer(artifact)||artifact instanceof Uint8Array,'artifact bytes required');
 check(artifact.byteLength>0&&artifact.byteLength<=MAX_CAPSULE_ARTIFACT,'artifact cap');
 const b=Buffer.from(artifact),checked=validate(proof,b);
 const bytes=Buffer.from(canonical({format:CAPSULE_FORMAT,proof:checked.proof,artifactBase64:b.toString('base64')})+'\n');
 check(bytes.length<=MAX_CAPSULE,'capsule cap');
 return {...checked,bytes,digest:digest(bytes)};
}
export function inspectCreationCapsule(input){
 check(Buffer.isBuffer(input)||input instanceof Uint8Array||typeof input==='string','capsule bytes required');
 const bytes=Buffer.from(input);check(bytes.length>0&&bytes.length<=MAX_CAPSULE,'capsule cap');
 const text=decoder.decode(bytes),v=JSON.parse(text);
 check(shape(v,['format','proof','artifactBase64'])&&v.format===CAPSULE_FORMAT&&typeof v.artifactBase64==='string'&&v.artifactBase64.length<=Math.ceil(MAX_CAPSULE_ARTIFACT/3)*4,'closed capsule schema');
 const artifact=Buffer.from(v.artifactBase64,'base64');
 check(artifact.toString('base64')===v.artifactBase64,'canonical artifact encoding required');
 const result=makeCreationCapsule(v.proof,artifact);
 check(result.bytes.equals(bytes),'canonical exact capsule required');
 return result;
}
export function capsuleReview(c){return {creationId:c.creationId,publisherKeyFingerprint:c.publisher,descriptor:c.descriptor,capsuleDigest:c.digest,capsuleSize:c.bytes.length,widgetDigest:c.widgetDigest,signatureVerified:true,verifiedPersonhood:false,localOnly:true,noAutomaticExecution:true,noNetwork:true};}
