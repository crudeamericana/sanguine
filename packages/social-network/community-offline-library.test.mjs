import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,writeFile,readFile,rm,chmod,link,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,basename} from 'node:path';
import {createNativeLocalService} from './native-local-bridge.mjs';
const passphrase='synthetic offline library QA passphrase';
const ok=async(s,x)=>{const r=await s.perform(x);assert.equal(r.ok,true,r.text);return r};
const nope=async(s,x)=>assert.equal((await s.perform(x)).ok,false);
const prepare=(s,action)=>ok(s,{command:'prepare',action});
const approve=(s,r)=>ok(s,{command:'confirm',token:r.token,digest:r.digest,approved:true});
const action=async(s,a)=>approve(s,await prepare(s,a));
const library=async(s,opts={})=>(await ok(s,{command:'creation-library',...opts})).data;
const local=async(s,creationId)=>(await ok(s,{command:'creation-local-state',creationId})).data;

test('native offline library separates visible metadata, exact bytes, saved exports, and own retention',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'offline-community-')));let s=await createNativeLocalService(root);
 t.after(async()=>{await s.close();await rm(root,{recursive:true,force:true})});
 await nope(s,{command:'creation-library'});
 await ok(s,{command:'unlock',passphrase,create:true,approved:true});
 const owner=(await action(s,{command:'register',type:'external-human'})).data.selected;
 assert.deepEqual((await library(s)).items,[]);
 await action(s,{command:'post',text:'not a creation'});
 const p=join(root,'chosen.txt');await writeFile(p,'original fixture only',{mode:0o600});
 const pub={command:'creation-publish',path:p,title:'Offline fixture',description:'Original test only',filename:'fixture.txt',kind:'file',postType:'publish',previous:null,version:'1.0.0',license:'CC0-1.0',rightsConfirmed:true};
 const id=(await action(s,pub)).data.creationId;
 let page=await library(s),state=page.items[0].localState;
 assert.equal(page.items.length,1);assert.equal(page.items[0].creation.id,id);
 assert.deepEqual(state,{creationId:id,digest:page.items[0].creation.digest,available:true,capsuleEligible:false,savedCopy:'none',retainedUntil:null,retentionEligible:true,localOnly:true});
 assert.doesNotMatch(JSON.stringify(page),/original fixture only|creation-exports|exportPath/);
 await nope(s,{command:'creation-library',limit:9});await nope(s,{command:'creation-library',actor:owner});
 await nope(s,{command:'creation-local-export',creationId:id,digest:state.digest});
 const pending=await prepare(s,{command:'creation-download',creationId:id,licenseReviewed:true});await ok(s,{command:'cancel'});
 await nope(s,{command:'confirm',token:pending.token,digest:pending.digest,approved:true});assert.equal((await local(s,id)).savedCopy,'none');
 const saved=(await action(s,{command:'creation-download',creationId:id,licenseReviewed:true})).data;
 assert.equal(saved.seeded,false);assert.equal(saved.executed,false);
 const file=saved.exportPath,contents=await readFile(file);
 assert.equal((await local(s,id)).savedCopy,'verified');assert.equal((await local(s,id)).retainedUntil,null);
 const reveal=(await ok(s,{command:'creation-local-export',creationId:id,digest:state.digest})).data;assert.equal(reveal.exportPath,file);
 await nope(s,{command:'creation-local-export',creationId:id,digest:'0'.repeat(64)});
 // An altered, linked, writable-by-others or symlinked file cannot be revealed.
 await writeFile(file,Buffer.alloc(contents.length,65));await nope(s,{command:'creation-local-export',creationId:id,digest:state.digest});
 await writeFile(file,contents);await chmod(file,0o644);await nope(s,{command:'creation-local-export',creationId:id,digest:state.digest});await chmod(file,0o600);
 const hard=join(root,'link');await link(file,hard);await nope(s,{command:'creation-local-export',creationId:id,digest:state.digest});await rm(hard);
 await rm(file);await symlink(p,file);await nope(s,{command:'creation-local-export',creationId:id,digest:state.digest});await rm(file);await writeFile(file,contents,{mode:0o600});
 const expiresAt=Date.now()+600000;
 await action(s,{command:'creation-seed',creationId:id,rightsConfirmed:true,expiresAt});
 assert.equal((await local(s,id)).retainedUntil,expiresAt);assert.equal((await local(s,id)).savedCopy,'verified');
 const other=(await action(s,{command:'register',type:'external-human'})).data.selected;
 assert.notEqual(other,owner);assert.equal((await local(s,id)).retainedUntil,null);assert.equal((await local(s,id)).savedCopy,'verified');
 await action(s,{command:'block',target:owner,enabled:true});assert.equal((await library(s)).items.length,0);await nope(s,{command:'creation-local-state',creationId:id});await nope(s,{command:'creation-local-export',creationId:id,digest:state.digest});
 await action(s,{command:'block',target:owner,enabled:false});
 await ok(s,{command:'select',actor:owner,approved:true});await s.close();s=await createNativeLocalService(root);
 await ok(s,{command:'unlock',passphrase,create:false,approved:true});await ok(s,{command:'select',actor:owner,approved:true});
 assert.equal((await local(s,id)).retainedUntil,expiresAt);
 await action(s,{command:'creation-unseed',creationId:id});assert.equal((await local(s,id)).retainedUntil,null);assert.deepEqual(await readFile(file),contents);
 // Main store bytes missing: signed post and saved copy stay independent.
 await rm(join(root,'creations',state.digest));state=await local(s,id);assert.equal(state.available,false);assert.equal(state.savedCopy,'verified');assert.equal(state.retentionEligible,false);
 await nope(s,{command:'prepare',action:{command:'creation-download',creationId:id,licenseReviewed:true}});
 assert.equal((await library(s)).items[0].localState.available,false);
 await ok(s,{command:'lock'});await nope(s,{command:'creation-library'});await nope(s,{command:'creation-local-export',creationId:id,digest:state.digest});
});

test('creation library pagination binds exact actor, query, and mode and does not expose private export reads over scoped protocol',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'offline-community-pages-'))),s=await createNativeLocalService(root);
 t.after(async()=>{await s.close();await rm(root,{recursive:true,force:true})});
 await ok(s,{command:'unlock',passphrase,create:true,approved:true});
 const owner=(await action(s,{command:'register',type:'external-human'})).data.selected;
 for(let i=0;i<3;i++){
  const p=join(root,'item-'+i);await writeFile(p,'fixture '+i,{mode:0o600});
  await action(s,{command:'creation-publish',path:p,title:'Creation '+i,description:'Synthetic fixture',filename:'item-'+i+'.txt',kind:'file',postType:'publish',previous:null,version:'1.0.0',license:'CC0-1.0',rightsConfirmed:true});
 }
 await action(s,{command:'post',text:'Creation post not an artifact'});
 const page=await library(s,{limit:1}),cursor=page.nextCursor;
 assert.equal(page.items.length,1);assert.ok(cursor);
 assert.notEqual((await library(s,{limit:1,cursor})).items[0].id,page.items[0].id);
 await nope(s,{command:'creation-library',query:'different',limit:1,cursor});
 await nope(s,{command:'feed',mode:'all',limit:1,cursor});
 await nope(s,{command:'feed',mode:'creations'});
 const actor2=(await action(s,{command:'register',type:'external-human'})).data.selected;assert.notEqual(actor2,owner);
 await nope(s,{command:'creation-library',limit:1,cursor});
 assert.deepEqual((await s.perform({kind:'protocol-hello',versions:[1]})).protocol.capabilities,['community.read']);
 for(const [i,method] of ['creation.library','creation.local-state','creation.local-export'].entries()){
  const reply=await s.perform({format:'paradise.local.v1',version:1,id:i+1,method,params:{}});
  assert.equal(reply.ok,false);assert.equal(reply.error.code,'scope-denied');
 }
});

test('native actions verify identity-scoped exact status before enabling file and retention controls',async()=>{
 const src=await readFile(new URL('../../native/macos/social-local.swift',import.meta.url),'utf8');
 assert.match(src,/mode=="creations" \? \["command":"creation-library","query":query,"limit":8\]/);
 assert.match(src,/guard self\.unlocked,self\.selectedActor==owner,self\.communityCreation\?\["id"\] as\? String==id,self\.communityCreation\?\["digest"\] as\? String==digest/);
 assert.match(src,/let bytesReady=hosted && kind != "reviewed-tool" \? exact && state\?\.available==true/);
 assert.match(src,/communitySeedButton\?\.isEnabled=hasCreation && exact && state\?\.retentionEligible==true && state\?\.retained==false/);
 assert.match(src,/communityUnseedButton\?\.isEnabled=hasCreation && exact && state\?\.retained==true/);
 assert.match(src,/call\(\["command":"creation-local-export","creationId":state\.id,"digest":state\.digest\]\)/);
 assert.match(src,/self\.status\.stringValue=completionStatus \?\? "Exact local availability checked\. No changes were made\."/);
 assert.match(src,/clearCanvasPublication\(\);pass\.stringValue="";communityLocalState=nil/);
 assert.match(src,/requestCommunityFeed\(cursor:communityPageCursor,restoreActor:selectedActor,restoreScroll:origin,focusPostId:post\)/);
});
