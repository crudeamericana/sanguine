import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {actorId,signEnvelope} from './core.mjs';
import {createPublicationState} from './publication.mjs';
import {makePackage,inspectPackage,canonical,sha256} from '../app-framework/protocol.mjs';
import {AppStore} from '../app-framework/store.mjs';
import {exportPublication,inspectPublication} from '../community-index/publication.mjs';
import {inspectBundle} from '../community-index/controls.mjs';
import {createArtifactWorkflow} from './artifact-workflow.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
function key(){const {privateKey,publicKey}=generateKeyPairSync('ed25519'),author=publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('hex');return {author,privateKey,id:actorId(author)}}
function fixture({resources=[]}={}){
 const author=key(),viewer=key(),other=key();
 const bytes=makePackage({id:'tiny-widget',version:'1.0.0',title:'Tiny Widget',license:'MIT',blocks:[{type:'text',text:'Original literal'}],resources});
 const p=inspectPackage(bytes),signed=exportPublication(bytes,{author:author.author,privateKey:author.privateKey,approval:{digest:p.digest,resources:p.resources},licenseText:'Fixture license',attribution:'Original author',licenseReviewed:true});
 const bundle=canonical({format:'paradise.community.bundle.v1',chain:[signed]})+'\n';
 let release={id:'a'.repeat(64),repo:'b'.repeat(64),actor:author.id,visibility:'public',title:p.manifest.title,version:p.manifest.version,artifact:inspectPublication(signed).publicationDigest,digest:sha256(Buffer.from(bundle)),size:Buffer.byteLength(bundle),bundle},allowed=true,t=1000,signer=viewer,signCalls=0;
 const mock={writes:[],install(bytes,approval){this.writes.push({bytes,approval});return approval.digest},rollback(){throw Error('unexpected rollback')}};
 const make=(store=mock)=>createArtifactWorkflow({store,getRelease:(id,v)=>allowed&&id===release.id&&v===viewer.id?structuredClone(release):null,resolveSigner:()=>{signCalls++;return signer},now:()=>t});
 const input={releaseId:release.id,viewer:viewer.id};
 const approve=(review,extra={})=>({ticket:review.ticket,releaseId:review.releaseId,viewer:review.viewer,digest:review.digest,resources:[],approved:true,licenseReviewed:true,...extra});
 const forkOpts={id:'fork-widget',version:'1.0.0',title:'Updated Widget',edits:[{index:0,text:'Updated literal'}]};
 return {author,viewer,other,mock,make,input,approve,forkOpts,release:()=>structuredClone(release),mutate:patch=>Object.assign(release,patch),revoke:()=>allowed=false,advance:n=>t+=n,setSigner:x=>signer=x,signCalls:()=>signCalls};
}
test('one-use exact install approval, no write during inspection, mismatch consumes review',()=>{
 const f=fixture(),w=f.make(),r=w.inspect(f.input);
 assert.equal(f.mock.writes.length,0);assert.equal(r.canInstall,true);assert.equal(r.canFork,true);assert.equal(r.digest,f.release().digest);
 assert.throws(()=>w.install(f.approve(r,{digest:'c'.repeat(64)})),/fresh exact/);
 assert.throws(()=>w.install(f.approve(r)),/fresh exact/);
 const current=w.inspect(f.input);assert.equal(w.install(f.approve(current)),current.packageDigest);
 assert.equal(f.mock.writes.length,1);assert.equal(inspectPackage(f.mock.writes[0].bytes).widget.blocks[0].text,'Original literal');
 assert.throws(()=>w.install(f.approve(current)),/fresh exact/);assert.equal(f.mock.writes.length,1);
});
test('revocation, changed exact bytes, mismatched actor/evidence and expired reviews fail closed',()=>{
 let f=fixture(),w=f.make(),r=w.inspect(f.input);f.revoke();assert.throws(()=>w.install(f.approve(r)),/unavailable/);assert.equal(f.mock.writes.length,0);
 f=fixture();w=f.make();r=w.inspect(f.input);f.advance(120001);assert.throws(()=>w.install(f.approve(r)),/fresh exact/);
 f=fixture();w=f.make();r=w.inspect(f.input);f.mutate({bundle:f.release().bundle+' '});assert.throws(()=>w.install(f.approve(r)),/digest or size/);
 f=fixture();w=f.make();f.mutate({actor:f.other.id});assert.throws(()=>w.inspect(f.input),/evidence mismatch/);
 f=fixture();w=f.make();r=w.inspect(f.input);f.mutate({visibility:'private'});assert.throws(()=>w.install(f.approve(r)),/changed or resource/);
});
test('resource-bearing artifact is inspectable but held, no capability grant or fork',()=>{
 const f=fixture({resources:['workspace-summary']}),w=f.make(),r=w.inspect(f.input);
 assert.equal(r.canInstall,false);assert.equal(r.canFork,false);assert.deepEqual(r.resources,['workspace-summary']);
 assert.throws(()=>w.install(f.approve(r,{resources:['workspace-summary']})),/zero-resource/);
 const again=w.inspect(f.input);assert.throws(()=>w.stageFork(f.approve(again,f.forkOpts)),/resource access held/);assert.equal(f.mock.writes.length,0);
});
test('literal remix requires two approvals; signed bundle retains original source, lineage and license, never publishes or installs',()=>{
 const f=fixture(),w=f.make(),r=w.inspect(f.input),child=w.stageFork(f.approve(r,f.forkOpts));
 assert.equal(f.signCalls(),0);assert.equal(f.mock.writes.length,0);assert.equal(child.preview[0].text,'Updated literal');
 assert.equal(child.attribution,'Original author');assert.equal(child.parent,f.release().artifact);
 // Mutating a returned draft cannot modify the exact reviewed child retained behind the trusted boundary.
 child.draft.bytes.source='tampered';child.preview[0].text='tampered';
 const result=w.approveFork(f.approve(child));assert.equal(result.published,false);assert.equal(f.signCalls(),1);
 const b=inspectBundle(result.bundle),chain=JSON.parse(result.bundle).chain;
 assert.equal(b.author,f.viewer.author);assert.equal(b.lineage.length,2);assert.equal(b.lineage[0].publication,f.release().artifact);
 assert.equal(b.attribution,'Original author');assert.equal(b.licenseText,'Fixture license');
 assert.deepEqual(chain[0],JSON.parse(f.release().bundle).chain[0]);assert.equal(inspectPackage(chain[1].package).widget.blocks[0].text,'Updated literal');
 assert.equal(f.mock.writes.length,0);assert.throws(()=>w.approveFork(f.approve(child)),/fresh exact/);
});
test('child signing rechecks selected release, authenticated viewer and trusted signer; no sign on denied flow',()=>{
 let f=fixture(),w=f.make(),r=w.inspect(f.input),child=w.stageFork(f.approve(r,f.forkOpts));
 assert.throws(()=>w.approveFork(f.approve(child,{viewer:f.other.id})),/fresh exact/);assert.equal(f.signCalls(),0);
 f=fixture();w=f.make();r=w.inspect(f.input);child=w.stageFork(f.approve(r,f.forkOpts));f.revoke();
 assert.throws(()=>w.approveFork(f.approve(child)),/unavailable/);assert.equal(f.signCalls(),0);
 f=fixture();w=f.make();r=w.inspect(f.input);child=w.stageFork(f.approve(r,f.forkOpts));f.setSigner(f.other);
 assert.throws(()=>w.approveFork(f.approve(child)),/trusted viewer/);
 f=fixture();w=f.make();r=w.inspect(f.input);child=w.stageFork(f.approve(r,f.forkOpts));
 assert.throws(()=>w.approveFork(f.approve(child,{licenseReviewed:false})),/license and zero-resource/);assert.equal(f.signCalls(),0);
});
test('cancel/new inspection invalidates pending; an unchanged fork explicitly reviewed as a child',()=>{
 const f=fixture(),w=f.make(),first=w.inspect(f.input);w.cancel();assert.throws(()=>w.install(f.approve(first)),/fresh exact/);
 const next=w.inspect(f.input),replacement=w.inspect(f.input);assert.notEqual(replacement.ticket,next.ticket);assert.throws(()=>w.install(f.approve(next)),/fresh exact/);
 const parent=w.inspect(f.input),child=w.stageFork(f.approve(parent,{...f.forkOpts,edits:[]}));
 assert.equal(child.preview[0].text,'Original literal');assert.equal(w.approveFork(f.approve(child)).published,false);
});
test('actual private AppStore install, render, reopen and unchanged original across fork',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'paradise-artifact-fixture-'));
 try{
  const f=fixture(),store=new AppStore(root),w=f.make(store),r=w.inspect(f.input);
  assert.deepEqual(store.list(),[]);const installed=w.install(f.approve(r));assert.equal(installed,r.packageDigest);
  const reopened=new AppStore(root);assert.equal(reopened.list()[0].id,'tiny-widget');assert.equal(reopened.render('tiny-widget',new Map()).blocks[0].text,'Original literal');
  const p=w.inspect(f.input),child=w.stageFork(f.approve(p,f.forkOpts)),newBundle=w.approveFork(f.approve(child));
  assert.equal(newBundle.published,false);assert.equal(reopened.list().length,1);assert.equal(reopened.render('tiny-widget',new Map()).blocks[0].text,'Original literal');
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});
test('actual publication-state release opens by exact ID, installs and returns a signed fork without a new graph release',()=>{
 const f=fixture(),known=new Set([f.author.id,f.viewer.id,f.other.id]),graph=createPublicationState({hasIdentity:x=>known.has(x)});
 const apply=(actor,kind,payload)=>graph.apply(signEnvelope(actor.privateKey,kind,payload));
 const repo=apply(f.author,'repo.create',{name:'Original',description:'A tool'}).repo;
 const draft=apply(f.author,'repo.draft',{repo,bundle:f.release().bundle,description:'Ready',reviewer:f.other.id,visibility:'public',share:true});
 const review=apply(f.other,'repo.review',{repo,draft:draft.id,approvalDigest:draft.approvalDigest,approve:true});
 const released=apply(f.author,'publish.release',{repo,draft:draft.id,review:review.id,approvalDigest:draft.approvalDigest,visibility:'public',share:true});
 const w=createArtifactWorkflow({store:f.mock,getRelease:(id,v)=>known.has(v)?graph.release(id,v):null,resolveSigner:v=>v===f.viewer.id?f.viewer:null});
 const r=w.inspect({releaseId:released.id,viewer:f.viewer.id});assert.equal(w.install(f.approve(r)),r.packageDigest);
 const parent=w.inspect({releaseId:released.id,viewer:f.viewer.id}),child=w.stageFork(f.approve(parent,f.forkOpts)),fork=w.approveFork(f.approve(child));
 assert.equal(fork.published,false);assert.equal(graph.publicProject(repo).releases.length,1);
 const childRepo=apply(f.viewer,'repo.create',{name:'My fork',description:'A separate workspace'}).repo;
 const childDraft=apply(f.viewer,'repo.draft',{repo:childRepo,bundle:fork.bundle,description:'Updated',reviewer:f.other.id,visibility:'public',share:true});
 assert.equal(graph.publicProject(childRepo),null);assert.equal(graph.preparePublish(childRepo,childDraft.id,f.viewer.id).lineage.length,2);
});
