import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,mkdir,writeFile,readFile,rm,stat,symlink,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,basename} from 'node:path';
import {generateKeyPairSync} from 'node:crypto';
import {createNativeLocalService} from './native-local-bridge.mjs';
import {createWorkspaceHost} from '../phase3-host/host.mjs';
import {createPortableLayout,remixPortableLayout,inspectPortableLayout} from '../app-framework/portable-layout.mjs';
import {makePackage,inspectPackage} from '../app-framework/protocol.mjs';
import {AppStore} from '../app-framework/store.mjs';
import {makeCreationCapsule,makeCreationChainCapsule,inspectCreationCapsule,capsuleReview,MAX_ANCESTORS} from './creation-capsule.mjs';
import {inspectCreation} from './creation-artifact.mjs';
import {canonical,signEnvelope,recordId} from './core.mjs';
const passphrase='synthetic signed capsule QA password';
const ok=async(s,x)=>{const r=await s.perform(x);assert.equal(r.ok,true,r.text);return r};
const nope=async(s,x)=>assert.equal((await s.perform(x)).ok,false);
const prepare=(s,action)=>ok(s,{command:'prepare',action});
const approve=(s,r)=>ok(s,{command:'confirm',token:r.token,digest:r.digest,approved:true});
const action=async(s,a)=>approve(s,await prepare(s,a));
const fixture=()=>createPortableLayout({title:'Independent recipient layout',description:'Only original synthetic content',author:'Unsigned label',license:'CC0-1.0',rightsConfirmed:true,layout:{theme:'light',swapped:false,expanded:false},widget:makePackage({id:'signed-recipient-widget',version:'1.0.0',title:'Signed recipient fixture',license:'CC0-1.0',blocks:[{type:'text',text:'Original literal proof'}]})});
const metadata={title:'Independent recipient layout',description:'Only original synthetic content',filename:'recipient.json',kind:'layout',postType:'publish',previous:null,version:'1.0.0',license:'CC0-1.0',rightsConfirmed:true};
const apply=(h,kind,r)=>h.perform({kind,approved:true,reviewTicket:r.reviewTicket,reviewDigest:r.reviewDigest,licenseReviewed:true});

test('signed capsule strictly binds original public key, descriptor, bytes and complete first-generation provenance',()=>{
 const v=fixture(),{privateKey}=generateKeyPairSync('ed25519'),descriptor=inspectCreation({...metadata,bytes:Buffer.from(v.bytes)});
 const proof=signEnvelope(privateKey,'publish.creation',{postType:'publish',descriptor}),c=makeCreationCapsule(proof,Buffer.from(v.bytes)),w=inspectCreationCapsule(c.bytes);
 assert.equal(w.creationId,c.creationId);assert.equal(w.publisher,proof.actor);assert.equal(w.descriptor.digest,v.digest);assert.equal(w.widgetDigest,inspectPackage(v.recipe.widget).digest);
 assert.equal(capsuleReview(c).verifiedPersonhood,false);
 const bad=JSON.parse(c.bytes);bad.proof.signature='0'.repeat(128);assert.throws(()=>inspectCreationCapsule(canonical(bad)+'\n'),/signature/);
 const substituted=JSON.parse(c.bytes);substituted.artifactBase64=Buffer.from(v.bytes.replace('Original literal proof','Forged literal proof')).toString('base64');assert.throws(()=>inspectCreationCapsule(canonical(substituted)+'\n'),/mismatch/);
 assert.throws(()=>inspectCreationCapsule(c.bytes.toString()+' '),/canonical/);
 const wrong=JSON.parse(c.bytes);wrong.path='/private/anything';assert.throws(()=>inspectCreationCapsule(canonical(wrong)+'\n'),/schema/);
 const badBase=JSON.parse(c.bytes);badBase.artifactBase64+='\n';assert.throws(()=>inspectCreationCapsule(canonical(badBase)+'\n'),/encoding/);
 const child=remixPortableLayout(v.bytes,{title:'Child layout',description:'Remixed',author:'Child',license:'CC0-1.0',rightsConfirmed:true,layout:v.recipe.layout,widget:v.recipe.widget});
 const childDescriptor=inspectCreation({...metadata,bytes:child.bytes,previous:'a'.repeat(64)});
 assert.throws(()=>makeCreationCapsule(signEnvelope(privateKey,'publish.creation',{postType:'publish',descriptor:childDescriptor}),Buffer.from(child.bytes)),/original/);
 // Even a locally signed descriptor claiming null previous cannot erase recipe lineage.
 const falseParent=inspectCreation({...metadata,bytes:child.bytes,previous:null});
 assert.throws(()=>makeCreationCapsule(signEnvelope(privateKey,'publish.creation',{postType:'publish',descriptor:falseParent}),Buffer.from(child.bytes)),/provenance/);
});
test('two unrelated private roots: exact reviewed export, inert recipient stage, separate signed keep and proof, no social identity or placement imported',async t=>{
 const dir=await realpath(await mkdtemp(join(tmpdir(),'signed-creation-qa-'))),sender=join(dir,'sender'),recipient=join(dir,'recipient');
 await mkdir(sender,{mode:0o700});await mkdir(recipient,{mode:0o700});await mkdir(join(recipient,'social'),{mode:0o700});
 const s=await createNativeLocalService(sender),r=await createNativeLocalService(join(recipient,'social')),work=join(recipient,'workspace'),store=join(recipient,'app-store');
 const h=await createWorkspaceHost(join(recipient,'canvas'),{workspaceRoot:work,appStoreRoot:store});
 t.after(async()=>{await s.close();await r.close();await h.close();await rm(dir,{recursive:true,force:true})});
 await ok(s,{command:'unlock',passphrase,create:true,approved:true});const owner=(await action(s,{command:'register',type:'external-human'})).data.selected;
 await ok(r,{command:'unlock',passphrase,create:true,approved:true});const other=(await action(r,{command:'register',type:'external-human'})).data.selected;assert.notEqual(owner,other);
 const v=fixture(),p=join(sender,'selected.json');await writeFile(p,v.bytes,{mode:0o600});
 const id=(await action(s,{command:'creation-publish',path:p,...metadata})).data.creationId;
 assert.equal((await ok(s,{command:'creation-local-state',creationId:id})).data.capsuleEligible,true);
 const pending=await prepare(s,{command:'creation-capsule-export',creationId:id,licenseReviewed:true});assert.equal(pending.data.publisherKeyFingerprint,owner);assert.equal(pending.data.signatureVerified,true);
 await ok(s,{command:'cancel'});await nope(s,{command:'confirm',token:pending.token,digest:pending.digest,approved:true});
 const exported=(await action(s,{command:'creation-capsule-export',creationId:id,licenseReviewed:true})).data;
 assert.equal(exported.seeded,false);assert.equal(exported.executed,false);assert.equal(exported.installed,false);
 assert.equal((await ok(s,{command:'creation-local-state',creationId:id})).data.savedCopy,'none');
 const capsule=await readFile(exported.exportPath),received=join(recipient,'received.paradise.json');await writeFile(received,capsule,{mode:0o600});
 assert.equal(inspectCreationCapsule(capsule).digest,exported.capsuleDigest);
 const stage=()=>h.perform({kind:'canvas-stage-signed-creation',path:received,approved:true});
 let review=await stage();assert.match(review.text,new RegExp(owner));assert.match(review.text,new RegExp(id));assert.match(review.text,/not verified personhood/);
 await assert.rejects(readFile(join(store,'state.json')),{code:'ENOENT'});
 await assert.rejects(apply(h,'canvas-promote',review),/save signed receipt/);
 review=await stage();await assert.rejects(h.perform({kind:'canvas-export-review',approved:true,rightsConfirmed:true,includeCandidate:true}),/verified ancestry/);
 review=await stage();await h.perform({kind:'canvas-cancel',approved:true});await assert.rejects(apply(h,'canvas-keep',review));
 review=await stage();await writeFile(received,'changed after exact review',{mode:0o600});const kept=await apply(h,'canvas-keep',review);assert.equal(kept.placement,'kept');assert.equal(kept.signedSourceId,id);assert.equal(kept.signedReceiptDigest,exported.capsuleDigest);
 assert.deepEqual(await readFile(kept.signedReceiptPath),capsule);assert.equal((await stat(kept.signedReceiptPath)).mode&0o777,0o600);
 await assert.rejects(apply(h,'canvas-keep',review));assert.equal((await h.perform({kind:'publication-list',approved:true})).items[0].id,'signed-recipient-widget');
 assert.equal((await h.perform({kind:'canvas-board-status',approved:true})).boardItems.length,0);await assert.rejects(readFile(join(work,'selected-widget.txt')),{code:'ENOENT'});
 assert.equal((await ok(r,{command:'feed'})).data.items.length,0);assert.equal((await ok(r,{command:'status'})).data.identities.length,1);await nope(r,{command:'community-creation',creationId:id});
 await rm(received);await symlink(exported.exportPath,received);await assert.rejects(stage());
 await rm(received);await writeFile(received,capsule,{mode:0o600});review=await stage();const keptAgain=await apply(h,'canvas-keep',review);assert.equal(keptAgain.signedReceiptPath,kept.signedReceiptPath);
});

 test('native signed recipient entry and approval remain separate from placement and export',async()=>{
 const native=await readFile(new URL('../../native/macos/phase3-tools.swift',import.meta.url),'utf8');
 assert.match(native,/firstSigned.action=#selector\(stageSignedCreation\)/);
 assert.match(native,/\("Preview signed creation file…",#selector\(stageSignedCreation\),true\)/);
 assert.match(native,/stageCanvas\(\["kind":"canvas-stage-signed-creation","path":url.path\],source:"signed"\)/);
 assert.match(native,/if canvasSource=="signed"\{\s*if canvasReviewChoice\("Save exact signed tool and original proof\?",review,primaryTitle:"Save to Tools"\) == .alertFirstButtonReturn\{confirmedTemplateInstall\(place:false\)\}\s*return/);
 assert.match(native,/private func canvasExportForm\(\)->CanvasExportForm\?\{\s*guard canvasSource != "signed" else\{return nil\}/);
});


test('durable signed origin migration, multiple independent signers, restart, exact version and missing/tampered proofs fail closed',async t=>{
 const dir=await realpath(await mkdtemp(join(tmpdir(),'signed-origin-qa-'))),root=join(dir,'host'),workspaceRoot=join(dir,'workspace'),appStoreRoot=join(dir,'store');
 await mkdir(root,{mode:0o700});
 const v=fixture(),pack=inspectPackage(v.recipe.widget),make=()=>makeCreationCapsule(signEnvelope(generateKeyPairSync('ed25519').privateKey,'publish.creation',{postType:'publish',descriptor:inspectCreation({...metadata,bytes:Buffer.from(v.bytes)})}),Buffer.from(v.bytes)),first=make(),second=make();
 const file=c=>join(root,'signed-creation-'+c.digest+'.json'),index=join(root,'signed-origin-index.json');
 // Simulate legacy prior version: valid existing proof and installed exact widget, no index.
 await writeFile(file(first),first.bytes,{mode:0o600});
 const store=new AppStore(appStoreRoot);store.install(pack.bytes,{digest:pack.digest,resources:[]});
 let h=await createWorkspaceHost(root,{workspaceRoot,appStoreRoot});
 t.after(async()=>{await h.close();await rm(dir,{recursive:true,force:true})});
 const call=(kind,extra={})=>h.perform({kind,approved:true,...extra}),library=async()=>(await call('publication-library')).library;
 const sel={id:pack.manifest.id,expectedDigest:pack.digest},origins=()=>call('publication-signed-origin',sel);
 assert.deepEqual((await library())[0].signedProvenance,{status:'verified',count:1});
 assert.equal((await stat(index)).mode&0o777,0o600);
 const savedIndex=JSON.parse(await readFile(index));assert.equal(savedIndex.format,'paradise.signed-origins.v2');
 // Prior deployed v1 index migrates using exact retained receipt, not inferred metadata.
 await h.close();await writeFile(index,canonical({format:'paradise.signed-origins.v1',records:savedIndex.records.map(({ancestors,...r})=>r)})+'\n',{mode:0o600});h=await createWorkspaceHost(root,{workspaceRoot,appStoreRoot});assert.equal(JSON.parse(await readFile(index)).format,'paradise.signed-origins.v2');
 assert.match((await origins()).text,new RegExp(first.publisher));
 const received=join(dir,'received.json');await writeFile(received,second.bytes,{mode:0o600});
 await apply(h,'canvas-keep',await call('canvas-stage-signed-creation',{path:received}));
 assert.deepEqual((await library())[0].signedProvenance,{status:'verified',count:2});
 let detail=await origins();assert.match(detail.text,new RegExp(first.publisher));assert.match(detail.text,new RegExp(second.publisher));assert.match(detail.text,new RegExp(first.digest));assert.match(detail.text,new RegExp(second.digest));
 assert.doesNotMatch(detail.text,/PRIVATE BODY|\/signed-creation-/);
 await h.close();h=await createWorkspaceHost(root,{workspaceRoot,appStoreRoot});
 assert.deepEqual((await library())[0].signedProvenance,{status:'verified',count:2});
 const added=await call('canvas-board-review',{action:'add',appId:pack.manifest.id});const board=await apply(h,'canvas-board-apply',added),ids=board.boardItems.map(x=>x.id);
 const args={ids,title:'Board',description:'Selected tool',author:'Local',rightsConfirmed:true};
 await assert.rejects(call('canvas-board-export-review',args),/Signed recipient ancestry/);
 await rm(file(first));assert.deepEqual((await library())[0].signedProvenance,{status:'held',count:2});
 assert.equal((await origins()).signedOriginStatus,'held');
 await assert.rejects(call('canvas-board-export-review',args),/provenance unavailable/);
 // Missing proof cannot be silently unsigned after restart.
 await h.close();h=await createWorkspaceHost(root,{workspaceRoot,appStoreRoot});
 assert.deepEqual((await library())[0].signedProvenance,{status:'held',count:2});
 await writeFile(file(first),Buffer.from(first.bytes.toString().replace(first.publisher,'a'.repeat(64))),{mode:0o600});
 assert.equal((await origins()).signedOriginStatus,'held');
 await writeFile(file(first),first.bytes,{mode:0o600});
 assert.deepEqual((await library())[0].signedProvenance,{status:'verified',count:2});
 const old=await readFile(index);await writeFile(index,'{}',{mode:0o600});
 assert.equal((await origins()).signedOriginStatus,'held');await assert.rejects(call('canvas-board-export-review',args),/provenance unavailable/);
 await writeFile(index,old,{mode:0o600});
 const changed=inspectPackage(makePackage({id:pack.manifest.id,version:'2.0.0',title:'New original',license:'CC0-1.0',blocks:[{type:'text',text:'Different exact version'}]}));store.install(changed.bytes,{digest:changed.digest,resources:[]});
 assert.equal((await library())[0].signedProvenance,undefined);
 await assert.rejects(origins(),/changed/);
 // Old board digest remains protected even when active library version changed.
 await assert.rejects(call('canvas-board-export-review',args),/Signed recipient ancestry/);
});

test('ordinary board export is still reviewed but newly discovered signed proof revokes a pending unsigned export',async t=>{
 const dir=await realpath(await mkdtemp(join(tmpdir(),'signed-origin-revision-'))),root=join(dir,'host'),workspaceRoot=join(dir,'workspace'),appStoreRoot=join(dir,'store'),v=fixture(),p=inspectPackage(v.recipe.widget),h=await createWorkspaceHost(root,{workspaceRoot,appStoreRoot});
 t.after(async()=>{await h.close();await rm(dir,{recursive:true,force:true})});
 const call=(kind,extra={})=>h.perform({kind,approved:true,...extra});new AppStore(appStoreRoot).install(p.bytes,{digest:p.digest,resources:[]});
 const board=await apply(h,'canvas-board-apply',await call('canvas-board-review',{action:'add',appId:p.manifest.id})),args={ids:board.boardItems.map(x=>x.id),title:'Board',description:'Selected tool',author:'Local',rightsConfirmed:true};
 const ordinary=await apply(h,'canvas-board-apply',await call('canvas-board-export-review',args));assert.ok(ordinary.exportPath);
 const pending=await call('canvas-board-export-review',args),c=makeCreationCapsule(signEnvelope(generateKeyPairSync('ed25519').privateKey,'publish.creation',{postType:'publish',descriptor:inspectCreation({...metadata,bytes:Buffer.from(v.bytes)})}),Buffer.from(v.bytes));
 await writeFile(join(root,'signed-creation-'+c.digest+'.json'),c.bytes,{mode:0o600});
 await assert.rejects(apply(h,'canvas-board-apply',pending),/Signed recipient ancestry/);
 assert.deepEqual((await call('publication-library')).library[0].signedProvenance,{status:'verified',count:1});
 const untrusted=join(dir,'unsigned.json');await writeFile(untrusted,v.bytes,{mode:0o600});await call('canvas-stage-layout',{path:untrusted});
 await assert.rejects(call('canvas-export-review',{rightsConfirmed:true,includeCandidate:true,license:'CC0-1.0'}),/Signed recipient ancestry/);
});

test('native durable provenance uses exact version and independent read-only review; board export guard repeats at confirm',async()=>{
 const src=await readFile(new URL('../../native/macos/phase3-tools.swift',import.meta.url),'utf8'),board=await readFile(new URL('../phase3-host/canvas-board.mjs',import.meta.url),'utf8');
 assert.match(src,/signedProvenance:LibraryProvenance\?/);
 assert.match(src,/request\(\["kind":"publication-signed-origin","id":item.id,"expectedDigest":item.digest\]\)/);
 assert.match(src,/guard r.ok,r.selectedDigest==item.digest,let state=r.signedOriginStatus/);
 assert.match(board,/await guardUnsignedExport\(selected.map\(r=>r.digest\)\)/);
 assert.match(board,/await guardUnsignedExport\(portable.recipe.widgets.map\(w=>w.digest\)\);const exportPath/);
});

test('complete signed v2 linear ancestry binds exact author claims, parent IDs, artifact bytes, rights and all original proofs',()=>{
 const keys=Array.from({length:3},()=>generateKeyPairSync('ed25519').privateKey),original=fixture();
 const node=(v,key,previous=null,version='1.0.0')=>({proof:signEnvelope(key,'publish.creation',{postType:'publish',descriptor:inspectCreation({...metadata,previous,version,bytes:Buffer.from(v.bytes)})}),artifact:Buffer.from(v.bytes)});
 const a=node(original,keys[0]),aID=recordId(a.proof);
 const recipe=(p,i)=>remixPortableLayout(p.bytes,{title:'Derived '+i,description:'Synthetic derivation',author:'Creator '+i,license:'CC0-1.0',rightsConfirmed:true,layout:p.recipe.layout,widget:makePackage({id:'derived-'+i,version:'1.0.0',title:'Derived widget '+i,license:'CC0-1.0',blocks:[{type:'text',text:'Literal child '+i}]})});
 const child=recipe(original,1),b=node(child,keys[1],aID),bID=recordId(b.proof),grand=recipe(child,2),c=node(grand,keys[2],bID);
 const capsule=makeCreationChainCapsule(c.proof,c.artifact,[b,a]),got=inspectCreationCapsule(capsule.bytes);
 assert.deepEqual(got.ancestry.map(x=>x.creationId),[bID,aID]);assert.deepEqual(got.ancestry.map(x=>x.publisherKeyFingerprint),[b.proof.actor,a.proof.actor]);
 assert.deepEqual(got.ancestry.map(x=>x.artifactDigest),[child.digest,original.digest]);assert.equal(capsuleReview(got).ancestorCount,2);
 assert.throws(()=>makeCreationCapsule(c.proof,c.artifact),/original/);
 assert.throws(()=>makeCreationChainCapsule(c.proof,c.artifact,[b]),/incomplete/);
 assert.throws(()=>makeCreationChainCapsule(c.proof,c.artifact,[a,b]),/reordered/);
 assert.throws(()=>makeCreationChainCapsule(c.proof,c.artifact,[b,a,a]),/incomplete|duplicate/);
 assert.throws(()=>makeCreationChainCapsule(c.proof,c.artifact,Array(MAX_ANCESTORS+1).fill(a)),/count/);
 const altered=JSON.parse(capsule.bytes);altered.nodes[1].artifactBase64=Buffer.from('fake source').toString('base64');assert.throws(()=>inspectCreationCapsule(canonical(altered)+'\n'),/mismatch/);
 const sig=JSON.parse(capsule.bytes);sig.nodes[2].proof.signature='0'.repeat(128);assert.throws(()=>inspectCreationCapsule(canonical(sig)+'\n'),/signature/);
 const splice=JSON.parse(capsule.bytes);splice.nodes[1]=splice.nodes[2];assert.throws(()=>inspectCreationCapsule(canonical(splice)+'\n'),/reordered|duplicate/);
 const variant=JSON.parse(grand.bytes);variant.provenance.parents[1].author='Forged author';const fakeBytes=Buffer.from(canonical(variant));
 const fakeProof=signEnvelope(keys[2],'publish.creation',{postType:'publish',descriptor:inspectCreation({...metadata,previous:bID,bytes:fakeBytes})});
 assert.throws(()=>makeCreationChainCapsule(fakeProof,fakeBytes,[b,a]),/conflicting recipe ancestry/);
 const mismatch=node(child,keys[0],aID);assert.throws(()=>makeCreationChainCapsule(mismatch.proof,mismatch.artifact,[a]),/version mismatch/);
});

test('local creators sign complete ancestry, transfer exact chain to unrelated private recipient, never install a derived child without proof',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'signed-remix-chain-'))),sender=join(root,'sender'),recipient=join(root,'recipient');
 await mkdir(sender,{mode:0o700});await mkdir(recipient,{mode:0o700});
 let s=await createNativeLocalService(sender),h=await createWorkspaceHost(join(recipient,'host'),{workspaceRoot:join(recipient,'workspace'),appStoreRoot:join(recipient,'store')});
 t.after(async()=>{await s.close();await h.close();await rm(root,{recursive:true,force:true})});
 await ok(s,{command:'unlock',passphrase,create:true,approved:true});
 const parentActor=(await action(s,{command:'register',type:'external-human'})).data.selected;
 const parent=fixture(),p=join(sender,'original.json');await writeFile(p,parent.bytes,{mode:0o600});
 const parentID=(await action(s,{command:'creation-publish',path:p,...metadata})).data.creationId;
 const childActor=(await action(s,{command:'register',type:'external-human'})).data.selected;assert.notEqual(parentActor,childActor);
 const child=remixPortableLayout(parent.bytes,{title:'Edited layout',description:'Synthetic child',author:'Second creator',license:'CC0-1.0',rightsConfirmed:true,layout:parent.recipe.layout,widget:makePackage({id:'child-test-created',version:'1.0.0',title:'Child tool',license:'CC0-1.0',blocks:[{type:'text',text:'Second creator literal'}]})});
 const cp=join(sender,'child.json');await writeFile(cp,child.bytes,{mode:0o600});
 const args={command:'creation-publish',path:cp,...metadata,previous:parentID};
 await nope(s,{command:'prepare',action:{...args,previous:null}});
 const reviewed=await prepare(s,args);assert.equal(reviewed.data.verifiedAncestry.parent,parentID);assert.equal(reviewed.data.verifiedAncestry.ancestors[0].publisherKeyFingerprint,parentActor);
 await ok(s,{command:'cancel'});await nope(s,{command:'confirm',token:reviewed.token,digest:reviewed.digest,approved:true});
 const id=(await action(s,args)).data.creationId;
 assert.equal((await ok(s,{command:'creation-local-state',creationId:id})).data.capsuleEligible,true);
 const use=await action(s,{command:'creation-use',creationId:id,licenseReviewed:true});assert.equal(use.data.signedTransferRequired,true);assert.equal(use.data.installed,false);
 const transfer=await prepare(s,{command:'creation-capsule-export',creationId:id,licenseReviewed:true});assert.equal(transfer.data.ancestorCount,1);assert.equal(transfer.data.publisherKeyFingerprint,childActor);
 await ok(s,{command:'select',actor:parentActor,approved:true});await nope(s,{command:'confirm',token:transfer.token,digest:transfer.digest,approved:true});
 await ok(s,{command:'select',actor:childActor,approved:true});
 const out=(await action(s,{command:'creation-capsule-export',creationId:id,licenseReviewed:true})).data;assert.equal(out.ancestorCount,1);
 const bytes=await readFile(out.exportPath),cap=inspectCreationCapsule(bytes),received=join(recipient,'received.paradise.json');await writeFile(received,bytes,{mode:0o600});
 assert.equal(cap.digest,out.capsuleDigest);assert.equal(cap.ancestry[0].creationId,parentID);
 const call=(kind,more={})=>h.perform({kind,approved:true,...more}),stage=()=>call('canvas-stage-signed-creation',{path:received});
 const r=await stage();assert.equal(r.signedAncestorCount,1);assert.match(r.text,new RegExp(parentActor));assert.match(r.text,new RegExp(childActor));assert.match(r.text,/Verified signed ancestors/);
 await assert.rejects(apply(h,'canvas-promote',r),/save signed receipt/);
 const saved=await apply(h,'canvas-keep',await stage());assert.equal(saved.signedAncestorCount,1);assert.deepEqual(await readFile(saved.signedReceiptPath),bytes);
 assert.equal((await call('canvas-board-status')).boardItems.length,0);
 await h.close();h=await createWorkspaceHost(join(recipient,'host'),{workspaceRoot:join(recipient,'workspace'),appStoreRoot:join(recipient,'store')});
 const [item]=(await call('publication-library')).library,detail=await call('publication-signed-origin',{id:item.id,expectedDigest:item.digest});assert.match(detail.text,new RegExp(parentActor));assert.match(detail.text,new RegExp(childActor));assert.match(detail.text,/Verified ancestors/);
 const board=await apply(h,'canvas-board-apply',await call('canvas-board-review',{action:'add',appId:item.id}));
 await assert.rejects(call('canvas-board-export-review',{ids:board.boardItems.map(x=>x.id),title:'Unsafe',description:'Test',author:'Local',rightsConfirmed:true}),/Signed recipient ancestry/);
 const originalFile=join(recipient,'raw.json');await writeFile(originalFile,parent.bytes,{mode:0o600});await call('canvas-stage-layout',{path:originalFile});
 await assert.rejects(call('canvas-export-review',{rightsConfirmed:true,includeCandidate:true,license:'CC0-1.0'}),/Signed recipient ancestry/);
 // Missing or tampered ancestor evidence must not become an unsigned export.
 const storeRoot=join(sender,'creations');const candidates=await readdir(storeRoot);const stored=candidates.find(x=>x.includes(parent.digest));
 assert.ok(stored,'parent artifact file present');const parentFile=join(storeRoot,stored),backup=await readFile(parentFile),pending=await prepare(s,{command:'creation-capsule-export',creationId:id,licenseReviewed:true});await writeFile(parentFile,'corrupt',{mode:0o600});await nope(s,{command:'confirm',token:pending.token,digest:pending.digest,approved:true});
 assert.equal((await ok(s,{command:'creation-local-state',creationId:id})).data.capsuleEligible,false);
 await nope(s,{command:'prepare',action:{command:'creation-capsule-export',creationId:id,licenseReviewed:true}});await writeFile(parentFile,backup,{mode:0o600});
});

test('recipient admits exact parent for own key, edits and exports private child, separately publishes, then third recipient verifies complete chain',async t=>{
 const dir=await realpath(await mkdtemp(join(tmpdir(),'recipient-remix-admission-'))),root=join(dir,'recipient'),third=join(dir,'third');
 await mkdir(root,{mode:0o700});await mkdir(third,{mode:0o700});
 const local=join(root,'local-social'),appStoreRoot=join(root,'app-store'),workspaceRoot=join(root,'workspace'),canvasRoot=join(root,'phase3-tools');
 for(const q of [local,appStoreRoot,workspaceRoot,canvasRoot])await mkdir(q,{mode:0o700});
 const v=fixture(),keys=[generateKeyPairSync('ed25519').privateKey,generateKeyPairSync('ed25519').privateKey];
 const makeNode=(v,key,previous)=>({proof:signEnvelope(key,'publish.creation',{postType:'publish',descriptor:inspectCreation({...metadata,previous,bytes:Buffer.from(v.bytes)})}),artifact:Buffer.from(v.bytes)});
 const original=makeNode(v,keys[0],null),parentLayout=remixPortableLayout(v.bytes,{title:'Parent child',description:'Synthetic',author:'Second author',license:'CC0-1.0',rightsConfirmed:true,layout:v.recipe.layout,widget:makePackage({id:'source-child',version:'1.0.0',title:'Source child',license:'CC0-1.0',blocks:[{type:'text',text:'Parent literal'}]})}),parent=makeNode(parentLayout,keys[1],recordId(original.proof)),cap=makeCreationChainCapsule(parent.proof,parent.artifact,[original]),file=join(root,'received.paradise.json');await writeFile(file,cap.bytes,{mode:0o600});
 let h=await createWorkspaceHost(canvasRoot,{workspaceRoot,appStoreRoot}),s=await createNativeLocalService(local,appStoreRoot),r=await createWorkspaceHost(join(third,'host'),{workspaceRoot:join(third,'workspace'),appStoreRoot:join(third,'store')});
 t.after(async()=>{await h.close();await s.close();await r.close();await rm(dir,{recursive:true,force:true})});
 const call=(kind,more={})=>h.perform({kind,approved:true,...more});
 await ok(s,{command:'unlock',passphrase,create:true,approved:true});const actor=(await action(s,{command:'register',type:'external-human'})).data.selected;
 assert.equal((await ok(s,{command:'feed'})).data.items.length,0);const stage=()=>call('canvas-stage-signed-remix',{path:file});
 let draft=await stage();assert.match(draft.text,new RegExp(cap.creationId));await assert.rejects(apply(h,'canvas-keep',draft),/signed remix requires/);
 const opts={title:'Recipient edit',description:'Private synthetic edit',author:'Recipient local author',license:'CC0-1.0',rightsConfirmed:true,layout:v.recipe.layout,includeCandidate:true};
 await stage();await assert.rejects(call('canvas-export-review',opts),/review new signed remix/);
 await stage();draft=await call('canvas-edit-remix',{id:'recipient-child',title:'Recipient edit',version:'1.0.0',text:'Third creator content',license:'CC0-1.0'});
 await assert.rejects(apply(h,'canvas-promote',draft),/signed receipt/);
 await stage();await call('canvas-edit-remix',{id:'recipient-child',title:'Recipient edit',version:'1.0.0',text:'Third creator content',license:'CC0-1.0'});
 await assert.rejects(call('canvas-export-review',{...opts,includeCandidate:false}),/include exact child/);
 const review=await call('canvas-export-review',opts),saved=await apply(h,'canvas-export',review),receipt=saved.canvasExport;
 assert.equal(receipt.previous,cap.creationId);assert.equal(saved.signedSourceId,cap.creationId);assert.equal(saved.signedReceiptDigest,cap.digest);assert.equal(saved.signedReceiptPath,join(canvasRoot,'signed-creation-'+cap.digest+'.json'));assert.equal((await call('publication-library')).library.length,0);assert.equal((await call('canvas-board-status')).boardItems.length,0);
 assert.deepEqual(await readFile(join(canvasRoot,'signed-creation-'+cap.digest+'.json')),cap.bytes);
 // A child already reviewed/exported cannot become an unsigned original by
 // reopening or recreating its exact declaration, including after restart.
 const exported=inspectPortableLayout(await readFile(receipt.path)),childDigest=inspectPackage(exported.recipe.widget).digest;
 assert.equal((await stat(join(canvasRoot,'signed-remix-drafts.json'))).mode&0o777,0o600);
 await h.close();h=await createWorkspaceHost(canvasRoot,{workspaceRoot,appStoreRoot});
 const raw=await call('canvas-stage',{id:'recipient-child',title:'Recipient edit',version:'1.0.0',text:'Third creator content',license:'CC0-1.0'});
 await assert.rejects(apply(h,'canvas-keep',raw),/known signed remix child/);
 await call('canvas-stage',{id:'recipient-child',title:'Recipient edit',version:'1.0.0',text:'Third creator content',license:'CC0-1.0'});
 await assert.rejects(call('canvas-export-review',opts),/Signed remix child/);
 const stripped=createPortableLayout({title:'Recipient edit',description:'Stripped',author:'Recipient',license:'CC0-1.0',rightsConfirmed:true,layout:v.recipe.layout,widget:exported.recipe.widget});
 const strippedPath=join(root,'stripped.json');await writeFile(strippedPath,stripped.bytes,{mode:0o600});
 assert.equal(inspectPackage(stripped.recipe.widget).digest,childDigest);
 await nope(s,{command:'prepare',action:{command:'creation-publish',path:strippedPath,...metadata,previous:null}});

 const publish={command:'creation-publish',path:receipt.path,title:receipt.title,description:receipt.description,filename:basename(receipt.path),version:'1.0.0',kind:'layout',postType:'publish',previous:receipt.previous,license:'CC0-1.0',rightsConfirmed:true,canvasExport:receipt};
 await nope(s,{command:'prepare',action:publish});
 const admit={command:'creation-admit',path:file,licenseReviewed:true};let pending=await prepare(s,admit);assert.equal(pending.data.selectedLocalActor,actor);assert.equal(pending.data.importsIdentity,false);assert.equal(pending.data.importsFeed,false);
 await writeFile(file,'changed after review',{mode:0o600});await nope(s,{command:'confirm',token:pending.token,digest:pending.digest,approved:true});await writeFile(file,cap.bytes,{mode:0o600});
 pending=await prepare(s,admit);await ok(s,{command:'cancel'});await nope(s,{command:'confirm',token:pending.token,digest:pending.digest,approved:true});
 const contextual={...admit,path:saved.signedReceiptPath,canvasExport:receipt};
 await nope(s,{command:'prepare',action:{...contextual,path:file}});
 await nope(s,{command:'prepare',action:{...contextual,canvasExport:{...receipt,previous:'0'.repeat(64)}}});
 pending=await prepare(s,contextual);assert.equal(pending.data.reviewedChildDigest,receipt.digest);
 await writeFile(receipt.path,'changed after review',{mode:0o600});await nope(s,{command:'confirm',token:pending.token,digest:pending.digest,approved:true});await writeFile(receipt.path,exported.bytes,{mode:0o600});
 pending=await prepare(s,contextual);await writeFile(saved.signedReceiptPath,'changed after review',{mode:0o600});await nope(s,{command:'confirm',token:pending.token,digest:pending.digest,approved:true});await writeFile(saved.signedReceiptPath,cap.bytes,{mode:0o600});
 pending=await prepare(s,contextual);await ok(s,{command:'cancel'});await nope(s,{command:'confirm',token:pending.token,digest:pending.digest,approved:true});
 const admitted=await action(s,contextual);assert.equal(admitted.data.admittedOnly,true);assert.equal((await ok(s,{command:'feed'})).data.items.length,0);assert.equal((await ok(s,{command:'status'})).data.identities.length,1);
 await nope(s,{command:'prepare',action:admit});await nope(s,{command:'community-creation',creationId:cap.creationId});
 const other=(await action(s,{command:'register',type:'external-human'})).data.selected;assert.notEqual(other,actor);await nope(s,{command:'prepare',action:publish});
 await ok(s,{command:'select',actor,approved:true});const p=await prepare(s,publish);assert.equal(p.data.verifiedAncestry.admittedParent,true);assert.equal(p.data.verifiedAncestry.ancestorCount,2);assert.equal(p.data.verifiedAncestry.parentCapsuleDigest,cap.digest);
 await ok(s,{command:'select',actor:other,approved:true});await nope(s,{command:'confirm',token:p.token,digest:p.digest,approved:true});
 await ok(s,{command:'select',actor,approved:true});const published=await action(s,publish),id=published.data.creationId;
 assert.equal((await ok(s,{command:'feed'})).data.items.length,1);
 await s.close();s=await createNativeLocalService(local,appStoreRoot);await ok(s,{command:'unlock',passphrase,create:false,approved:true});await ok(s,{command:'select',actor:other,approved:true});
 assert.equal((await ok(s,{command:'creation-local-state',creationId:id})).data.capsuleEligible,true);
 const out=(await action(s,{command:'creation-capsule-export',creationId:id,licenseReviewed:true})).data,bytes=await readFile(out.exportPath),full=inspectCreationCapsule(bytes);
 assert.equal(full.publisher,actor);assert.deepEqual(full.ancestry.map(q=>q.creationId),[cap.creationId,recordId(original.proof)]);assert.equal(out.ancestorCount,2);
 const received=join(third,'child.json');await writeFile(received,bytes,{mode:0o600});const rStage=await r.perform({kind:'canvas-stage-signed-creation',path:received,approved:true});assert.match(rStage.text,new RegExp(actor));assert.match(rStage.text,new RegExp(cap.publisher));
 const kept=await apply(r,'canvas-keep',rStage);assert.deepEqual(await readFile(kept.signedReceiptPath),bytes);assert.equal((await r.perform({kind:'canvas-board-status',approved:true})).boardItems.length,0);
});

test('native admission and recipient signed remix are separate explicit actions',async()=>{
 const social=await readFile(new URL('../../native/macos/social-local.swift',import.meta.url),'utf8'),canvas=await readFile(new URL('../../native/macos/phase3-tools.swift',import.meta.url),'utf8');
 const admit=social.slice(social.indexOf('@objc private func admitSignedParent()'),social.indexOf('@objc private func reviewCanvasPublication()'));
 assert.match(admit,/selectedActor==owner/);assert.match(admit,/mutate\(\["command":"creation-admit","path":url.path,"licenseReviewed":true\]\)/);assert.doesNotMatch(admit,/creation-publish/);
 assert.match(admit,/mutate\(\["command":"creation-admit","path":path,"licenseReviewed":true,"canvasExport":receipt\.wire\]\)/);
 assert.match(canvas,/request\(\["kind":"canvas-stage-signed-remix","path":url.path\]\)/);
 assert.match(canvas,/canvasSource="signed-remix"/);assert.match(canvas,/if canvasSource=="signed-remix"\{guard reviewedLiteral != nil,reviewedLiteral==canvasLiteralForm\(\),exportWidget.state == .on else\{return nil\}\}/);
});
