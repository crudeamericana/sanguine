// Explicit LOCAL review handoff. Signatures identify keys, not independent humans.
// Signed capsule is not encrypted; never put it on a public feed or public exchange.
import {verifyEnvelope,recordId} from './core.mjs';
import {createIdentityState} from './identity.mjs';
import {createPublicationState} from './publication.mjs';
const H=/^[a-f0-9]{64}$/, MAX_TTL=7*24*60*60*1000;
const ck=(v,m)=>{if(!v)throw Error(m)};
const hex=x=>typeof x==='string'&&H.test(x);
function exact(x,keys){ck(x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k)),'unexpected review fields')}
function time(now,expiresAt){ck(Number.isSafeInteger(now)&&now>=0&&Number.isSafeInteger(expiresAt)&&expiresAt>now&&expiresAt-now<=MAX_TTL,'expired or invalid review lifetime')}
function separate(vault,actor,other){
 ck(vault&&typeof vault.list==='function'&&typeof vault.sign==='function','trusted local vault required');
 const list=vault.list();ck(Array.isArray(list)&&list.some(x=>x.id===actor)&&!list.some(x=>x.id===other),'separate local vaults required');
}
function replay({ownerRegistration,reviewerRegistration,repoCreate,draft}){
 const or=verifyEnvelope(ownerRegistration),rr=verifyEnvelope(reviewerRegistration),rc=verifyEnvelope(repoCreate),d=verifyEnvelope(draft);
 ck(or.kind==='identity.register'&&rr.kind==='identity.register'&&rc.kind==='repo.create'&&d.kind==='repo.draft','wrong review event types');
 ck(or.actor!==rr.actor&&rc.actor===or.actor&&d.actor===or.actor&&d.payload.reviewer===rr.actor,'review actor or audience mismatch');
 const identity=createIdentityState();identity.apply(or);identity.apply(rr);
 ck(identity.has(or.actor)&&identity.has(rr.actor),'invalid registration');
 const pub=createPublicationState({hasIdentity:identity.has});
 const repo=pub.apply(rc),row=pub.apply(d),composer=pub.preparePublish(repo.repo,row.id,rr.actor);
 ck(composer&&composer.actor===or.actor&&composer.reviewer===rr.actor&&composer.repo===repo.repo&&composer.draft===row.id&&composer.eligible&&!composer.reviewed,'exact draft unavailable');
 return {owner:or.actor,reviewer:rr.actor,ownerRegistration:or,reviewerRegistration:rr,repoCreate:rc,draft:d,composer};
}
export function prepareReviewRequest({ownerVault,owner,reviewerRegistration,ownerRegistration,repoCreate,draft,approved,expiresAt,now=Date.now()}={}){
 ck(approved===true,'explicit selected review disclosure required');time(now,expiresAt);
 const r=replay({ownerRegistration,reviewerRegistration,repoCreate,draft});
 ck(owner===r.owner,'owner identity mismatch');separate(ownerVault,owner,r.reviewer);
 const request=ownerVault.sign(owner,'review.request',{reviewer:r.reviewer,expiresAt,ownerRegistration:r.ownerRegistration,reviewerRegistration:r.reviewerRegistration,repoCreate:r.repoCreate,draft:r.draft,approvalDigest:r.composer.approvalDigest});
 inspectReviewRequest(request,{reviewer:r.reviewer,now});return request;
}
export function inspectReviewRequest(request,{reviewer,now=Date.now()}={}){
 const e=verifyEnvelope(request);ck(e.kind==='review.request'&&hex(reviewer),'review request and recipient required');
 const p=e.payload;exact(p,['reviewer','expiresAt','ownerRegistration','reviewerRegistration','repoCreate','draft','approvalDigest']);time(now,p.expiresAt);
 ck(p.reviewer===reviewer,'review request recipient mismatch');
 const r=replay(p);ck(e.actor===r.owner&&p.reviewer===r.reviewer&&p.approvalDigest===r.composer.approvalDigest,'review request binding mismatch');
 return structuredClone({requestId:recordId(e),owner:r.owner,reviewer:r.reviewer,expiresAt:p.expiresAt,composer:r.composer});
}
export function approveReviewRequest({request,reviewerVault,reviewer,approvedDigest,approved,now=Date.now()}={}){
 const r=inspectReviewRequest(request,{reviewer,now});
 ck(approved===true&&approvedDigest===r.composer.approvalDigest,'explicit exact draft approval required');
 separate(reviewerVault,reviewer,r.owner);
 const review=reviewerVault.sign(reviewer,'repo.review',{repo:r.composer.repo,draft:r.composer.draft,approvalDigest:approvedDigest,approve:true});
 const response=reviewerVault.sign(reviewer,'review.response',{requestId:r.requestId,owner:r.owner,expiresAt:r.expiresAt,review});
 verifyReviewResponse(request,response,{owner:r.owner,now});return response;
}
export function verifyReviewResponse(request,response,{owner,now=Date.now()}={}){
 const req=verifyEnvelope(request),e=verifyEnvelope(response);
 ck(req.kind==='review.request'&&req.actor===owner&&e.kind==='review.response','response owner or type mismatch');
 const view=inspectReviewRequest(req,{reviewer:req.payload.reviewer,now}),p=e.payload;
 exact(p,['requestId','owner','expiresAt','review']);time(now,p.expiresAt);
 ck(e.actor===view.reviewer&&p.requestId===view.requestId&&p.owner===owner&&p.expiresAt===view.expiresAt,'response request or audience mismatch');
 const review=verifyEnvelope(p.review);ck(review.actor===view.reviewer&&review.kind==='repo.review','review signature or type mismatch');
 exact(review.payload,['repo','draft','approvalDigest','approve']);
 ck(review.payload.repo===view.composer.repo&&review.payload.draft===view.composer.draft&&review.payload.approvalDigest===view.composer.approvalDigest&&review.payload.approve===true,'review differs from requested draft');
 // Reuse actual publication validator; caller must still check its own current durable graph.
 const r=replay(req.payload),id=createIdentityState();id.apply(r.ownerRegistration);id.apply(r.reviewerRegistration);
 const pub=createPublicationState({hasIdentity:id.has});pub.apply(r.repoCreate);pub.apply(r.draft);pub.apply(review);
 return structuredClone({review,reviewerRegistration:r.reviewerRegistration,requestId:view.requestId,owner,reviewer:view.reviewer});
}
