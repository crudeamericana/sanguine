import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,realpath} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {openVault} from './vault.mjs';
import {openPrivateState} from './private-state.mjs';
import {AppStore} from '../app-framework/store.mjs';
import {createLocalSocialHost} from './local-social-host.mjs';
const pass=()=>Buffer.from('synthetic-only test passphrase, not a real account');
async function fixture(root,create=true,now=Date.now){
 const vault=await openVault({root:path.join(root,'vault'),passphrase:pass(),create});
 const key=vault.stateKey();let privateState;
 try{privateState=await openPrivateState({root:path.join(root,'state'),key})}finally{key.fill(0)}
 const appStore=new AppStore(path.join(root,'widgets'));
 const host=createLocalSocialHost({vault,privateState,appStore,now});
 return {host,vault,privateState,appStore,async close(){await host.close();await privateState.close();await vault.close()}};
}
async function root(){const r=await realpath(await mkdtemp(path.join(tmpdir(),'paradise-host-test-')));await Promise.all(['vault','state','widgets'].map(n=>mkdir(path.join(r,n),{mode:0o700})));return r}
async function apply(host,action){const p=await host.perform({command:'prepare',action});assert.ok(p.ok,p.text);const c=await host.perform({command:'confirm',token:p.token,digest:p.digest,approved:true});assert.ok(c.ok,c.text);return c.data}
test('real vault and encrypted local graph restart; explicit actor, exact consent, own literal widget',async()=>{
 const dir=await root();let f;
 try{
  f=await fixture(dir);
  assert.deepEqual((await f.host.perform({command:'status'})).data.identities,[]);
  assert.equal((await f.host.perform({command:'post',text:'no approval'})).ok,false);
  const registered=await apply(f.host,{command:'register',type:'paradise-human'}),actor=registered.selected;
  assert.match(actor,/^[a-f0-9]{64}$/);
  assert.equal(registered.identities.length,1);
  assert.equal((await f.host.perform({command:'prepare',action:{command:'post',actor,text:'impersonation'}})).ok,false);
  const prepared=await f.host.perform({command:'prepare',action:{command:'post',text:'My local literal note'}});
  assert.equal(prepared.ok,true);assert.equal((await f.host.perform({command:'confirm',token:prepared.token,digest:'0'.repeat(64),approved:true})).ok,false);
  assert.equal((await f.host.perform({command:'confirm',token:prepared.token,digest:prepared.digest,approved:true})).ok,false);
  await apply(f.host,{command:'post',text:'My local literal note'});
  const repo=await apply(f.host,{command:'repo-create',title:'My own project',text:'Private working description, not a publication'});
  assert.equal(typeof repo.id,'string');
  await apply(f.host,{command:'room-create',title:'My local room'});
  const widget=await apply(f.host,{command:'create-local-widget',title:'My widget',text:'<script>literal</script>',id:'my-local-widget',version:'1.0.0'});
  assert.equal(widget.published,false);assert.equal(f.appStore.render('my-local-widget',new Map()).blocks[0].text,'<script>literal</script>');
  assert.deepEqual((await f.host.perform({command:'feed'})).data.items.map(x=>x.text),['My local literal note']);
  await f.close();f=null;
  f=await fixture(dir,false);
  assert.equal((await f.host.perform({command:'status'})).data.selected,null);
  assert.equal((await f.host.perform({command:'feed'})).ok,false);
  assert.equal((await f.host.perform({command:'select',actor,approved:false})).ok,false);
  assert.equal((await f.host.perform({command:'select',actor,approved:true})).ok,true);
  assert.equal((await f.host.perform({command:'feed'})).data.items[0].text,'My local literal note');
  assert.equal((await f.host.perform({command:'repositories'})).data[0].name,'My own project');
  assert.equal((await f.host.perform({command:'rooms'})).data.rooms[0].title,'My local room');
  assert.equal((await f.host.perform({command:'local-widgets'})).data[0].id,'my-local-widget');
 }finally{await f?.close();await rm(dir,{recursive:true,force:true})}
});
test('same-vault reviewer not independent; stale/canceled approvals, unscoped actions fail closed',async()=>{
 const dir=await root();let f,t=100000;
 try{
  f=await fixture(dir,true,()=>t);
  const a=(await apply(f.host,{command:'register',type:'external-human'})).selected;
  const shell=await apply(f.host,{command:'draft',title:'Unofficial work',text:'Work in progress'});
  const b=(await apply(f.host,{command:'register',type:'external-human'})).selected;
  assert.notEqual(a,b);
  assert.equal((await f.host.perform({command:'repository',repo:shell.id})).data,null);
  assert.equal((await f.host.perform({command:'select',actor:a,approved:true})).ok,true);
  assert.equal((await f.host.perform({command:'prepare',action:{command:'repo-draft',repo:shell.id,bundle:'invalid test bytes',description:'draft',reviewer:b,visibility:'public',share:true}})).ok,false);
  const p=await f.host.perform({command:'prepare',action:{command:'post',text:'consent to this only'}});
  t+=120001;
  assert.equal((await f.host.perform({command:'confirm',token:p.token,digest:p.digest,approved:true})).ok,false);
  const q=await f.host.perform({command:'prepare',action:{command:'post',text:'cancel then retry'}});
  await f.host.perform({command:'cancel'});assert.equal((await f.host.perform({command:'confirm',token:q.token,digest:q.digest,approved:true})).ok,false);
  assert.equal((await f.host.perform({command:'prepare',action:{command:'raw-sign',kind:'identity.attest'}})).ok,false);
  assert.equal((await f.host.perform({command:'prepare',action:{command:'register',type:'external-agent'}})).ok,false);
  assert.equal((await f.host.perform({command:'feed'})).data.items.length,0);
  assert.equal((await f.host.perform({command:'select',actor:'0'.repeat(64),approved:true})).ok,false);
  assert.equal((await f.host.perform({command:'status'})).data.selected,a);
 }finally{await f?.close();await rm(dir,{recursive:true,force:true})}
});

test('separate owner/reviewer vaults: pin registrations, review exact signed local draft, publish deliberately',async()=>{
 const ownerDir=await root(),reviewerDir=await root();let a,b;const now=()=>1700000000000;
 try{
  a=await fixture(ownerDir,true,now);b=await fixture(reviewerDir,true,now);
  const owner=(await apply(a.host,{command:'register',type:'paradise-human'})).selected;
  const reviewer=(await apply(b.host,{command:'register',type:'external-human'})).selected;
  const regA=(await apply(a.host,{command:'registration-export'})).registration;
  const regB=(await apply(b.host,{command:'registration-export'})).registration;
  assert.equal((await a.host.perform({command:'prepare',action:{command:'registration-import',registration:regB,expectedActor:owner}})).ok,false);
  await apply(a.host,{command:'registration-import',registration:regB,expectedActor:reviewer});
  await apply(b.host,{command:'registration-import',registration:regA,expectedActor:owner});
  const repo=(await apply(a.host,{command:'repo-create',title:'A local artifact',text:'Independent review required'})).id;
  const draft=(await apply(a.host,{command:'repo-draft-local',repo,reviewer,id:'reviewed-local-widget',version:'1.0.0',title:'Local widget',text:'My literal creation',description:'Reviewed contribution',license:'MIT',licenseText:'Synthetic fixture license notice',attribution:'Fixture owner',visibility:'public',share:true,licenseReviewed:true})).id;
  const {request}=await apply(a.host,{command:'review-request-export',repo,draft,reviewer,expiresAt:now()+60000});
  assert.equal((await a.host.perform({command:'review-request-inspect',request})).ok,false);
  const checked=await b.host.perform({command:'review-request-inspect',request});assert.ok(checked.ok,checked.text);
  const approvalDigest=checked.data.composer.approvalDigest??checked.data.approvalDigest;
  assert.match(approvalDigest,/^[a-f0-9]{64}$/);
  assert.equal((await b.host.perform({command:'prepare',action:{command:'review-request-approve',request,approvedDigest:'0'.repeat(64)}})).ok,false);
  const {response}=await apply(b.host,{command:'review-request-approve',request,approvedDigest:approvalDigest});
  assert.equal((await a.host.perform({command:'feed'})).data.items.length,0);
  const review=(await apply(a.host,{command:'review-response-import',request,response})).id;
  assert.equal((await a.host.perform({command:'prepare',action:{command:'review-response-import',request,response}})).ok,false);
  const release=await apply(a.host,{command:'publish',repo,draft,review,approvalDigest,visibility:'public',share:true});
  assert.ok(release.releaseId);
  const items=(await a.host.perform({command:'feed'})).data.items;
  assert.equal(items.length,1);assert.equal(items[0].type,'publish');assert.equal(items[0].release.title,'Local widget');
  const earned=(await a.host.perform({command:'recognition'})).data;
  assert.ok(earned.earned.includes('first-publish'));
  const choices={...earned.catalog.defaults,banner:'release-star',badge:'maker',petColor:'rose',accessory:'bow',animation:'celebrate',reducedMotion:true,publicProfile:false};
  const invalid={...choices,badge:'keeper'};const denied=await a.host.perform({command:'prepare',action:{command:'cosmetics-select',choices:invalid}});assert.ok(denied.ok);assert.equal((await a.host.perform({command:'confirm',token:denied.token,digest:denied.digest,approved:true})).ok,false);
  await apply(a.host,{command:'cosmetics-select',choices});
  const design={title:'Evidence from signed release',signature:'<LOCAL>',accent:'#8C1D2C',background:'#151215',layout:'classic',strokes:[],reducedMotion:true};
  await apply(a.host,{command:'living-profile-save',previous:null,visibility:'public',license:'CC-BY-4.0',origin:null,design});
  let own=(await a.host.perform({command:'living-profile'})).data;assert.equal(own.cosmetics.assets.banner.pattern,'stars');assert.equal(own.cosmetics.assets.animation.kind,'still');assert.equal(own.achievements[0].kind,'first-publish');
  const viewer=(await apply(a.host,{command:'register',type:'external-human'})).selected;
  const other=()=>a.host.perform({command:'living-profile',actor:owner});
  let view=(await other()).data;assert.equal(view.cosmetics,null);assert.deepEqual(view.achievements,[]);
  await a.host.perform({command:'select',actor:owner,approved:true});
  await apply(a.host,{command:'cosmetics-select',choices:{...choices,publicProfile:true}});
  await apply(a.host,{command:'recognition-display',enabled:true});
  await a.host.perform({command:'select',actor:viewer,approved:true});
  view=(await other()).data;assert.equal(view.cosmetics.assets.badge.shape,'star');assert.equal(view.cosmetics.selected,undefined);assert.equal(view.cosmetics.available,undefined);assert.equal(view.achievements[0].scope,'local-synthetic');assert.equal(view.achievements[0].eventId,undefined);
  await a.host.perform({command:'select',actor:owner,approved:true});await apply(a.host,{command:'recognition-display',enabled:false});await apply(a.host,{command:'cosmetics-select',choices});
  await a.host.perform({command:'select',actor:viewer,approved:true});view=(await other()).data;assert.equal(view.cosmetics,null);assert.deepEqual(view.achievements,[]);
  assert.equal((await b.host.perform({command:'feed'})).data.items.length,0); // no public replication or private request leakage
 }finally{await a?.close();await b?.close();await rm(ownerDir,{recursive:true,force:true});await rm(reviewerDir,{recursive:true,force:true})}
});

test('living profile exact approval, private/public visibility, licensed remix and retained bytes survive restart',async()=>{
 const dir=await root();let f;const now=()=>1700000000000;
 const design={title:'My world',accent:'#8C1D2C',background:'#151215',signature:'<PARADISE>',layout:'studio',strokes:[{color:'#FFFFFF',width:4,points:[{x:100,y:200},{x:900,y:800}]}],reducedMotion:false};
 const cmd=(previous,visibility,license,origin=null,d=design)=>({command:'living-profile-save',previous,visibility,license,origin,design:d});
 const read=(actor)=>f.host.perform({command:'living-profile',...(actor?{actor}:{})});
 const select=(actor)=>f.host.perform({command:'select',actor,approved:true});
 try{
  f=await fixture(dir,true,now);
  const a=(await apply(f.host,{command:'register',type:'paradise-human'})).selected;
  const b=(await apply(f.host,{command:'register',type:'external-human'})).selected;
  await select(a);
  let p=await f.host.perform({command:'prepare',action:cmd(null,'private','private')});
  assert.ok(p.ok); assert.deepEqual(p.data.design,design);assert.equal((await read()).data,null);
  await f.host.perform({command:'cancel'});assert.equal((await f.host.perform({command:'confirm',token:p.token,digest:p.digest,approved:true})).ok,false);
  const first=await apply(f.host,cmd(null,'private','private'));
  assert.equal((await read()).data.id,first.id);
  assert.equal((await f.host.perform({command:'prepare',action:cmd(null,'public','CC-BY-4.0')})).ok,false);
  assert.equal((await f.host.perform({command:'prepare',action:cmd(first.id,'private','private',null,{...design,script:'evil'} )})).ok,false);
  await select(b);assert.equal((await read(a)).data,null);
  assert.equal((await f.host.perform({command:'prepare',action:cmd(null,'private','CC-BY-4.0',{actor:a,id:first.id})})).ok,false);
  await select(a);
  const published=await apply(f.host,cmd(first.id,'public','CC-BY-4.0'));
  assert.equal((await f.host.perform({command:'feed'})).data.items.length,0);
  await select(b);
  const visible=(await read(a)).data;assert.equal(visible.id,published.id);
  const fork=await apply(f.host,cmd(null,'private','CC-BY-4.0',{actor:a,id:published.id},{...design,title:'My remix'}));
  assert.equal((await read()).data.origin.id,published.id);
  await apply(f.host,{command:'living-profile-seed',actor:a,releaseId:published.id,rightsConfirmed:true,expiresAt:now()+60000});
  assert.equal((await read(a)).data.availability.localRetentions,1);
  await f.close();f=await fixture(dir,false,now);await select(b);
  assert.equal((await read()).data.id,fork.id);assert.equal((await read(a)).data.availability.retainedByViewer,true);
  await apply(f.host,{command:'block',target:a,enabled:true});assert.equal((await read(a)).data,null);
  await apply(f.host,{command:'living-profile-unseed',actor:a,releaseId:published.id});
  await apply(f.host,{command:'block',target:a,enabled:false});assert.equal((await read(a)).data.availability.localRetentions,0);
  await apply(f.host,{command:'living-profile-seed',actor:a,releaseId:published.id,rightsConfirmed:true,expiresAt:now()+60000});
  await select(a);await apply(f.host,cmd(published.id,'private','CC-BY-4.0'));
  await select(b);assert.equal((await read(a)).data,null);
  assert.equal((await f.host.perform({command:'prepare',action:{command:'living-profile-seed',actor:a,releaseId:published.id,rightsConfirmed:true,expiresAt:now()+60000}})).ok,false);
  assert.equal(f.privateState.read().collaboration.retention.length,0);
 }finally{await f?.close();await rm(dir,{recursive:true,force:true})}
});
