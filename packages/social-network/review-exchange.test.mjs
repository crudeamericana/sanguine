import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {actorId,signEnvelope} from './core.mjs';
import {makePackage,inspectPackage,canonical} from '../app-framework/protocol.mjs';
import {exportPublication} from '../community-index/publication.mjs';
import {createIdentityState} from './identity.mjs';
import {createPublicationState} from './publication.mjs';
import {prepareReviewRequest,inspectReviewRequest,approveReviewRequest,verifyReviewResponse} from './review-exchange.mjs';
function signer(){const {privateKey,publicKey}=generateKeyPairSync('ed25519'),raw=publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex'),id=actorId(raw);const sign=(kind,payload)=>signEnvelope(privateKey,kind,payload);return {raw,id,privateKey,sign,vault:{list:()=>[{id}],sign:(actor,kind,payload)=>{assert.equal(actor,id);return sign(kind,payload)}}}}
function fixture(){
 const owner=signer(),reviewer=signer(),other=signer(),ownerRegistration=owner.sign('identity.register',{type:'external-human'}),reviewerRegistration=reviewer.sign('identity.register',{type:'external-human'});
 const repoCreate=owner.sign('repo.create',{name:'Tool',description:'One local repository'});
 const bytes=makePackage({id:'tiny-tool',version:'1.0.0',title:'Tiny Tool',license:'MIT',blocks:[{type:'text',text:'Literal fixture'}]});
 const p=inspectPackage(bytes),env=exportPublication(bytes,{author:owner.raw,privateKey:owner.privateKey,licenseText:'Fixture only',attribution:'Original author',approval:{digest:p.digest,resources:[]},licenseReviewed:true});
 const bundle=canonical({format:'paradise.community.bundle.v1',chain:[env]})+'\n';
 return {owner,reviewer,other,ownerRegistration,reviewerRegistration,repoCreate,bundle};
}
import {recordId} from './core.mjs';
function setup(){const f=fixture(),draft=f.owner.sign('repo.draft',{repo:recordId(f.repoCreate),bundle:f.bundle,description:'Ready',reviewer:f.reviewer.id,visibility:'private',share:false});const opts={ownerVault:f.owner.vault,owner:f.owner.id,ownerRegistration:f.ownerRegistration,reviewerRegistration:f.reviewerRegistration,repoCreate:f.repoCreate,draft,approved:true,expiresAt:100000,now:1000};
 const prepare=(patch={})=>prepareReviewRequest({...opts,...patch});const inspect=request=>inspectReviewRequest(request,{reviewer:f.reviewer.id,now:1000});const approve=(request,patch={})=>approveReviewRequest({request,reviewerVault:f.reviewer.vault,reviewer:f.reviewer.id,approved:true,approvedDigest:inspect(request).composer.approvalDigest,now:1000,...patch});
 return {...f,draft,prepare,inspect,approve,opts}}
test('two independently generated signing identities review exact selected draft and owner imports signed review only',()=>{
 const f=setup(),request=f.prepare(),view=f.inspect(request);
 assert.equal(view.composer.visibility,'private');assert.equal(view.composer.share,false);assert.equal(view.composer.preview[0].text,'Literal fixture');
 const response=f.approve(request),accepted=verifyReviewResponse(request,response,{owner:f.owner.id,now:1000});
 assert.equal(accepted.review.actor,f.reviewer.id);assert.equal(accepted.review.payload.approvalDigest,view.composer.approvalDigest);assert.deepEqual(accepted.reviewerRegistration,f.reviewerRegistration);
 const id=createIdentityState();id.apply(f.ownerRegistration);id.apply(accepted.reviewerRegistration);const pub=createPublicationState({hasIdentity:id.has});pub.apply(f.repoCreate);pub.apply(f.draft);
 assert.equal(pub.publicProject(view.composer.repo),null);pub.apply(accepted.review);assert.equal(pub.preparePublish(view.composer.repo,view.composer.draft,f.owner.id).readyToPublish,true);
});
test('strict owner disclosure, distinct vault and intended recipient; no implicit shared vault',()=>{
 const f=setup();assert.throws(()=>f.prepare({approved:false}),/explicit/);assert.throws(()=>f.prepare({owner:f.other.id}),/owner identity/);
 assert.throws(()=>f.prepare({ownerVault:{...f.owner.vault,list:()=>[{id:f.owner.id},{id:f.reviewer.id}]}}),/separate/);
 const req=f.prepare();assert.throws(()=>inspectReviewRequest(req,{reviewer:f.other.id,now:1000}),/recipient/);
 assert.throws(()=>f.approve(req,{reviewerVault:{...f.reviewer.vault,list:()=>[{id:f.owner.id},{id:f.reviewer.id}]}}),/separate/);
 assert.throws(()=>f.approve(req,{approved:false}),/explicit/);
});
test('expired or excessive expiry, modified draft/approval and wrong audience denied',()=>{
 const f=setup();assert.throws(()=>f.prepare({expiresAt:999}),/expired/);assert.throws(()=>f.prepare({expiresAt:1000+8*86400000}),/lifetime/);
 const req=f.prepare();assert.throws(()=>inspectReviewRequest(req,{reviewer:f.reviewer.id,now:100000}),/expired/);
 assert.throws(()=>f.approve(req,{approvedDigest:'a'.repeat(64)}),/exact draft/);
 const mutated=structuredClone(req);mutated.payload.approvalDigest='b'.repeat(64);
 assert.throws(()=>f.inspect(mutated),/signature/);
 const forged=f.owner.sign('review.request',{...req.payload,approvalDigest:'b'.repeat(64)});assert.throws(()=>f.inspect(forged),/binding/);
});
test('response binds exact request, owner, reviewer, approval and expiry',()=>{
 const f=setup(),req=f.prepare(),res=f.approve(req),another=f.prepare();
 assert.throws(()=>verifyReviewResponse(another,res,{owner:f.owner.id,now:1000}),/request or audience/);
 assert.throws(()=>verifyReviewResponse(req,res,{owner:f.other.id,now:1000}),/owner/);
 assert.throws(()=>verifyReviewResponse(req,res,{owner:f.owner.id,now:100001}),/expired/);
 const changed=f.reviewer.sign('repo.review',{...res.payload.review.payload,approvalDigest:'f'.repeat(64)});
 const bad=f.reviewer.sign('review.response',{...res.payload,review:changed});
 assert.throws(()=>verifyReviewResponse(req,bad,{owner:f.owner.id,now:1000}),/differs/);
 const wrong=f.other.sign('review.response',res.payload);assert.throws(()=>verifyReviewResponse(req,wrong,{owner:f.owner.id,now:1000}),/audience/);
});
