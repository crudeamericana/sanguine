import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {actorId,signEnvelope} from './core.mjs';
import {createPublicationState} from './publication.mjs';
import {makePackage,inspectPackage,canonical,sha256} from '../app-framework/protocol.mjs';
import {exportPublication} from '../community-index/publication.mjs';
import {createArtifactDescriptor} from './artifact-descriptor.mjs';
function key(){const {privateKey,publicKey}=generateKeyPairSync('ed25519'),author=publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('hex');return {author,privateKey,id:actorId(author)}}
function fixture(visibility='public',resources=[]){
 const author=key(),reviewer=key(),visitor=key(),graph=createPublicationState({hasIdentity:x=>[author.id,reviewer.id,visitor.id].includes(x)});
 const blocks=[{type:'text',text:'<script>literal only</script>'},...resources.map(resource=>({type:'value',label:'Resource held',resource}))];
 const pkg=inspectPackage(makePackage({id:'tiny-widget',version:'1.0.0',title:'Tiny Widget',license:'MIT',blocks,resources}));
 const signed=exportPublication(pkg.bytes,{author:author.author,privateKey:author.privateKey,approval:{digest:pkg.digest,resources},licenseText:'Fixture license',attribution:'Original author',licenseReviewed:true});
 const bundle=canonical({format:'paradise.community.bundle.v1',chain:[signed]})+'\n';
 const apply=(k,kind,payload)=>graph.apply(signEnvelope(k.privateKey,kind,payload));
 const repo=apply(author,'repo.create',{name:'Tiny',description:'A tool'}).repo;
 const share=visibility==='public',draft=apply(author,'repo.draft',{repo,bundle,description:'Ready',reviewer:reviewer.id,visibility,share});
 const review=apply(reviewer,'repo.review',{repo,draft:draft.id,approvalDigest:draft.approvalDigest,approve:true});
 const release=apply(author,'publish.release',{repo,draft:draft.id,review:review.id,approvalDigest:draft.approvalDigest,visibility,share});
 let revoked=false,patch=x=>x;
 const d=createArtifactDescriptor({getRelease:(id,v)=>revoked?null:patch(graph.release(id,v))});
 const input={releaseId:release.id,viewer:visitor.id};
 const approve=(descr,extra={})=>({...input,digest:descr.digest,approved:true,licenseReviewed:true,...extra});
 return {d,input,approve,author,reviewer,visitor,release,bundle,graph,patch:f=>patch=f,revoke:()=>revoked=true};
}
test('public descriptor and approved exact portable bytes are separate from seeding/install/execution',()=>{
 const f=fixture(),d=f.d.describe(f.input);
 assert.equal(d.preview[0].text,'<script>literal only</script>');assert.equal(d.seed.requiresSeparateApproval,true);assert.equal(d.executable,false);assert.equal(d.licenseText,'Fixture license');assert.equal(d.review.kind,'scoped-graph-review');assert.equal(Object.hasOwn(d,'bundle'),false);
 const got=f.d.download(f.approve(d));assert.equal(got.bytes.toString(),f.bundle);assert.equal(sha256(got.bytes),d.digest);assert.equal(got.retained,false);assert.equal(got.installed,false);assert.equal(got.executed,false);
 got.bytes.fill(0);assert.equal(f.d.download(f.approve(d)).bytes.toString(),f.bundle);
});
test('private visibility uses graph resolver and defense in depth, seed held',()=>{
 const f=fixture('private');assert.throws(()=>f.d.describe(f.input),/unavailable/);
 const own={...f.input,viewer:f.author.id};const d=f.d.describe(own);assert.equal(d.seed.eligible,false);
 assert.equal(f.d.download(f.approve(d,{viewer:f.author.id})).bytes.toString(),f.bundle);
 f.patch(()=>f.graph.release(f.release.id,f.author.id));assert.throws(()=>f.d.describe(f.input),/unavailable/);
});
test('resource preview contains only held placeholders, no invocation or secret values',()=>{
 const f=fixture('public',['workspace-summary']),d=f.d.describe(f.input);
 assert.deepEqual(d.preview[1],{type:'held',label:'Resource held'});assert.deepEqual(d.resources,['workspace-summary']);
});
test('rechecks current access and exact digest; bad consent and extra seed fields fail',()=>{
 const f=fixture(),d=f.d.describe(f.input);
 assert.throws(()=>f.d.download(f.approve(d,{approved:false})),/consent/);
 assert.throws(()=>f.d.download(f.approve(d,{digest:'f'.repeat(64)})),/changed/);
 assert.throws(()=>f.d.download(f.approve(d,{seed:true})),/request/);
 f.revoke();assert.throws(()=>f.d.download(f.approve(d)),/unavailable/);
});
test('tampered bytes, actor, proof, license and ancestry held',()=>{
 for(const mutate of [r=>({...r,bundle:r.bundle+' '}),r=>({...r,actor:'f'.repeat(64)}),r=>({...r,review:{...r.review,actor:r.actor}}),r=>({...r,evidence:{...r.evidence,license:'GPL'}}),r=>({...r,evidence:{...r.evidence,lineage:[]}})]){
  const f=fixture();f.patch(mutate);assert.throws(()=>f.d.describe(f.input));
 }
});
