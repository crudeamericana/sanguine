import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash} from 'node:crypto';
import {signEnvelope,actorId} from './core.mjs';
import {createPublicationState} from './publication.mjs';
import {makePackage,inspectPackage,canonical} from '../app-framework/protocol.mjs';
import {exportPublication,inspectPublication,forkDeclaration} from '../community-index/publication.mjs';
const person=()=>{const {privateKey,publicKey}=generateKeyPairSync('ed25519'), raw=publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('hex');return {privateKey,raw,id:actorId(raw)}};
const event=(a,kind,payload,nonce)=>signEnvelope(a.privateKey,kind,payload,nonce);
const bundle=chain=>canonical({format:'paradise.community.bundle.v1',chain})+'\n';
function signed(a,id='tiny-tool',version='1.0.0',parent=null,title='Tiny Tool'){
 const bytes=makePackage({id,version,title,license:'MIT',blocks:[{type:'text',text:'A useful literal preview'}]});
 const p=inspectPackage(bytes);
 return exportPublication(bytes,{author:a.raw,parent,privateKey:a.privateKey,licenseText:'Synthetic fixture license',attribution:'Original fixture author',approval:{digest:p.digest,resources:p.resources},licenseReviewed:true});
}
function setup(){
 const owner=person(),reviewer=person(),other=person(), active=new Set([owner.id,reviewer.id,other.id]), state=createPublicationState({hasIdentity:x=>active.has(x)});
 const create=(actor=owner)=>state.apply(event(actor,'repo.create',{name:'My workspace',description:'Working on a small tool'})).repo;
 const repo=create();
 const draft=(repoId=repo,{by=owner,withReview=reviewer,chain=[signed(by)],visibility='public',share=true}={})=>state.apply(event(by,'repo.draft',{repo:repoId,bundle:bundle(chain),description:'Introducing this tool',reviewer:withReview.id,visibility,share}));
 const review=(d,by=reviewer)=>state.apply(event(by,'repo.review',{repo:d.repo,draft:d.id,approvalDigest:d.approvalDigest,approve:true}));
 const releaseEnvelope=(d,r,by=owner,overrides={})=>{const c=state.preparePublish(d.repo,d.id,by.id);return event(by,'publish.release',{repo:d.repo,draft:d.id,review:r.id,approvalDigest:d.approvalDigest,visibility:c?.visibility??'public',share:c?.share??true,...overrides})};
 const publish=(d,r,by=owner)=>state.apply(releaseEnvelope(d,r,by));
 return {owner,reviewer,other,active,state,create,repo,draft,review,publish,releaseEnvelope};
}
test('repository draft stays off public graph; exact intentional publish creates one stable card and immutable details',()=>{
 const f=setup(),{state,repo,owner,reviewer,other}=f;
 assert.equal(state.publicProject(repo),null);
 const d=f.draft();assert.equal(state.publicRelease(d.id),null);assert.equal(state.repository(repo,other.id),null);
 assert.equal(state.preparePublish(repo,d.id,other.id),null);
 const c=state.preparePublish(repo,d.id,owner.id);
 assert.equal(c.title,'Tiny Tool');assert.equal(c.version,'1.0.0');assert.equal(c.license,'MIT');assert.deepEqual(c.resources,[]);
 assert.equal(state.preparePublish(repo,d.id,reviewer.id).approvalDigest,c.approvalDigest);
 assert.ok(c.bundle.includes('Synthetic fixture license'));assert.equal(c.readyToPublish,false);
 c.preview[0].text='changed after review';assert.equal(state.preparePublish(repo,d.id,owner.id).preview[0].text,'A useful literal preview');
 const r=f.review(d);assert.equal(state.preparePublish(repo,d.id,owner.id).readyToPublish,true);
 const e=f.releaseEnvelope(d,r), out=state.apply(e);
 assert.equal(out.share,true);assert.deepEqual(state.apply(e),out);assert.deepEqual(state.publicRelease(out.id),out);
 const detail=state.release(out.id,other.id);
 assert.equal(detail.digest,createHash('sha256').update(detail.bundle).digest('hex'));assert.equal(detail.size,Buffer.byteLength(detail.bundle));
 assert.equal(detail.evidence.attribution,'Original fixture author');assert.equal(detail.review.actor,reviewer.id);
 assert.deepEqual(state.publicProject(repo).releases,[out]);assert.deepEqual(state.publicProject(repo).drafts,[]);
 detail.evidence.lineage.length=0;assert.equal(state.release(out.id,other.id).evidence.lineage.length,1);
});
test('review must be independent, designated, exact; changed release audience/share/approval cannot mutate state',()=>{
 const f=setup(),d=f.draft();
 assert.throws(()=>f.review(d,f.owner),/designated independent/);
 assert.throws(()=>f.review(d,f.other),/designated independent/);
 assert.throws(()=>f.state.apply(event(f.reviewer,'repo.review',{repo:f.repo,draft:d.id,approvalDigest:'a'.repeat(64),approve:true})),/exact approval/);
 const r=f.review(d);
 for(const changes of [{share:false},{visibility:'private',share:false},{approvalDigest:'b'.repeat(64)},{review:'c'.repeat(64)}]) assert.throws(()=>f.state.apply(f.releaseEnvelope(d,r,f.owner,changes)),/differs|review required/);
 assert.equal(f.state.publicProject(f.repo),null);
 assert.throws(()=>f.state.apply(f.releaseEnvelope(d,r,f.other)),/owner required/);
 assert.equal(f.publish(d,r).visibility,'public');
});
test('exact event retry idempotent; changed nonce replay, stale approvals and duplicate released versions rejected',()=>{
 const f=setup(),{state,owner}=f,nonce='1'.repeat(32);
 const e=event(owner,'repo.create',{name:'Replay',description:'One'},nonce);
 assert.deepEqual(state.apply(e),state.apply(e));
 assert.throws(()=>state.apply(event(owner,'repo.create',{name:'Replay',description:'Two'},nonce)),/nonce replay/);
 const old=f.draft(), oldReview=f.review(old), d=f.draft(f.repo,{chain:[signed(owner,'tiny-tool','1.0.1')]});
 assert.throws(()=>f.publish(old,oldReview),/current draft/);
 const r=f.review(d);f.publish(d,r);
 assert.throws(()=>f.publish(d,r),/current draft/);
 assert.throws(()=>f.draft(f.repo,{chain:[signed(owner,'tiny-tool','1.0.1')]}),/immutable version/);
});
test('private release remains private; public unshared release can be discovered in project but is not a Publish feed card',()=>{
 const f=setup(), d=f.draft(f.repo,{visibility:'private',share:false});
 const priv=f.publish(d,f.review(d));
 assert.equal(f.state.publicRelease(priv.id),null);assert.equal(f.state.publicProject(f.repo),null);assert.equal(f.state.release(priv.id,f.other.id),null);
 assert.ok(f.state.release(priv.id,f.reviewer.id));f.active.delete(f.reviewer.id);assert.equal(f.state.release(priv.id,f.reviewer.id),null);assert.equal(f.state.repository(f.repo,f.reviewer.id),null);f.active.add(f.reviewer.id);
 const next=f.draft(f.repo,{chain:[signed(f.owner,'tiny-tool','1.0.1')],share:false});
 const pub=f.publish(next,f.review(next));
 assert.equal(pub.share,false);assert.equal(f.state.publicProject(f.repo).releases.length,1);
 assert.equal(f.state.publicProject(f.repo).releases[0].id,pub.id);assert.deepEqual(f.state.publicProject(f.repo).drafts,[]);
 assert.throws(()=>f.draft(f.repo,{chain:[signed(f.owner,'tiny-tool','1.0.2')],visibility:'private',share:true}),/visibility/);
});
test('public signed fork inherits exact ancestry and rights; unreleased parent and foreign leaf denied',()=>{
 const f=setup(),parent=signed(f.owner),parentDigest=inspectPublication(parent).publicationDigest;
 const fork=forkDeclaration(parent,{id:'child-tool',version:'1.0.0',title:'Child',approved:true}),p=inspectPackage(fork.bytes);
 const child=exportPublication(fork.bytes,{author:f.other.raw,privateKey:f.other.privateKey,parent:fork.parent,licenseText:fork.licenseText,attribution:fork.attribution,approval:{digest:p.digest,resources:p.resources},licenseReviewed:true});
 const childRepo=f.create(f.other);
 assert.throws(()=>f.draft(childRepo,{by:f.other,chain:[parent,child]}),/ancestor not publicly released/);
 assert.throws(()=>f.draft(f.repo,{chain:[child]}),/missing or mismatched parent|owner key/);
 const root=f.draft(f.repo,{chain:[parent]});f.publish(root,f.review(root));
 const d=f.draft(childRepo,{by:f.other,chain:[parent,child]}), c=f.state.preparePublish(childRepo,d.id,f.other.id);
 assert.equal(c.parent,parentDigest);assert.equal(c.root,parentDigest);assert.equal(c.lineage.length,2);assert.equal(c.attribution,'Original fixture author');
 const out=f.publish(d,f.review(d),f.other);
 assert.equal(f.state.release(out.id).evidence.lineage[0].publication,parentDigest);
 assert.throws(()=>f.draft(childRepo,{by:f.other,chain:[signed(f.other,'child-tool','1.0.1')]}),/lineage\/license binding mismatch/);
});
test('reject tampered bundle, mismatched artifact signer, unknown actor and revoked reviewer',()=>{
 const f=setup(), foreign=signed(f.other);
 assert.throws(()=>f.draft(f.repo,{chain:[foreign]}),/owner key/);
 const tamper=signed(f.owner);tamper.signature='0'.repeat(128);
 assert.throws(()=>f.draft(f.repo,{chain:[tamper]}),/publication mismatch/);
 const outsider=person();assert.throws(()=>f.create(outsider),/active signed actor/);
 const d=f.draft(), r=f.review(d);f.active.delete(f.reviewer.id);
 assert.equal(f.state.preparePublish(f.repo,d.id,f.reviewer.id),null);assert.throws(()=>f.publish(d,r),/active review/);assert.equal(f.state.publicProject(f.repo),null);
});
test('exact artifact reviewer chosen in signed draft; tampered author record rejected and no publication created',()=>{
 const f=setup(),e=event(f.owner,'repo.create',{name:'Valid',description:'Valid'});
 const bad=structuredClone(e);bad.payload.name='tampered';
 assert.throws(()=>f.state.apply(bad),/signature rejected/);
 assert.throws(()=>f.draft(f.repo,{withReview:f.owner}),/independent known reviewer/);
 assert.equal(f.state.publicProject(f.repo),null);
});