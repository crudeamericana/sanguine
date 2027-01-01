import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,mkdir,writeFile,readFile,rm,link,symlink,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,basename} from 'node:path';
import {createWorkspaceHost} from '../phase3-host/host.mjs';
import {createNativeLocalService} from './native-local-bridge.mjs';
import {inspectPortableLayout} from '../app-framework/portable-layout.mjs';
import {inspectPortableBoard} from '../app-framework/portable-board.mjs';
const passphrase='synthetic direct publication QA passphrase';
const call=(h,kind,more={})=>h.perform({kind,approved:true,...more});
const apply=(h,kind,r)=>call(h,kind,{reviewTicket:r.reviewTicket,reviewDigest:r.reviewDigest,licenseReviewed:true});
const ok=async(s,x)=>{const r=await s.perform(x);assert.equal(r.ok,true,r.text);return r};
const no=async(s,x)=>assert.equal((await s.perform(x)).ok,false);
const prep=(s,action)=>ok(s,{command:'prepare',action});
const commit=(s,r)=>ok(s,{command:'confirm',token:r.token,digest:r.digest,approved:true});
const rejectCommit=(s,r)=>no(s,{command:'confirm',token:r.token,digest:r.digest,approved:true});
const opts={title:'Original QA layout',description:'Original fixture only',author:'QA creator',license:'CC0-1.0',rightsConfirmed:true,layout:{theme:'dark',swapped:false,expanded:false},includeCandidate:true};
const action=(r,extra={})=>({command:'creation-publish',path:r.path,title:r.title,description:r.description,filename:basename(r.path),kind:'layout',postType:'publish',version:'1.0.0',previous:r.previous,license:'CC0-1.0',rightsConfirmed:true,canvasExport:r,...extra});
async function setup(t){
 const root=await realpath(await mkdtemp(join(tmpdir(),'direct-canvas-')));
 const cw=join(root,'phase3-tools'),workspace=join(root,'workspace'),social=join(root,'local-social'),appStore=join(root,'app-store');
 for(const p of [cw,workspace,social,appStore])await mkdir(p,{mode:0o700});
 const h=await createWorkspaceHost(cw,{workspaceRoot:workspace,appStoreRoot:appStore});const s=await createNativeLocalService(social,appStore);
 t.after(async()=>{await s.close();await h.close();await rm(root,{recursive:true,force:true})});
 await ok(s,{command:'unlock',passphrase,create:true,approved:true});
 const register=await commit(s,await prep(s,{command:'register',type:'external-human'}));const actor=register.data.selected;
 await writeFile(join(workspace,'private-notes.txt'),'SECRET PRIVATE FIXTURE',{mode:0o600});
 return {root,cw,workspace,social,appStore,h,s,actor};
}
async function exportLayout(f){
 let r=await call(f.h,'canvas-stage',{id:'direct-fixture',version:'1.0.0',title:'Literal QA',text:'Harmless original literal',license:'CC0-1.0'});
 r=await call(f.h,'canvas-export-review',opts);
 assert.doesNotMatch(r.text,/SECRET PRIVATE FIXTURE/);
 const result=await apply(f.h,'canvas-export',r);
 const receipt=result.canvasExport;
 assert.equal(receipt.reviewDigest,r.reviewDigest);assert.equal(receipt.path,result.exportPath);
 assert.equal(receipt.sourceRevision,null);const bytes=await readFile(receipt.path);
 assert.equal(receipt.size,bytes.length);assert.equal(receipt.digest,inspectPortableLayout(bytes).digest);
 assert.equal(receipt.previous,null);assert.doesNotMatch(bytes.toString(),/SECRET PRIVATE FIXTURE/);
 await assert.rejects(apply(f.h,'canvas-export',r));return receipt;
}
test('exact reviewed host export receipt survives local publication handoff with no automatic post',async t=>{
 const f=await setup(t),r=await exportLayout(f),a=action(r);
 assert.equal((await ok(f.s,{command:'feed'})).data.items.length,0);
 const p=await prep(f.s,a);assert.equal(p.data.canvasExportReview.reviewDigest,r.reviewDigest);assert.equal(p.data.descriptor.digest,r.digest);
 assert.equal((await ok(f.s,{command:'feed'})).data.items.length,0);
 await ok(f.s,{command:'cancel'});await rejectCommit(f.s,p);
 const p2=await prep(f.s,a),result=await commit(f.s,p2);await rejectCommit(f.s,p2);
 const id=result.data.creationId;const v=(await ok(f.s,{command:'community-creation',creationId:id})).data;
 assert.equal(v.descriptor.digest,r.digest);assert.equal(v.preview.text,'Harmless original literal');
 assert.equal((await ok(f.s,{command:'feed'})).data.items.length,1);
 // Signed original source survives actual remix, edit and host export.
 const remix=await commit(f.s,await prep(f.s,{command:'creation-remix',creationId:id,licenseReviewed:true}));assert.equal(remix.data.handoff.ready,true);
 let d=await call(f.h,'canvas-stage-remix');assert.match(d.text,new RegExp(id));d=await call(f.h,'canvas-edit-remix',{id:'direct-remix',version:'1.0.0',title:'Edited QA',text:'Edited harmless literal',license:'CC0-1.0'});
 const child=await call(f.h,'canvas-export-review',{...opts,title:'Remix QA layout',description:'Edited fixture only'}),receipt=(await apply(f.h,'canvas-export',child)).canvasExport;
 assert.equal(receipt.previous,id);assert.equal(inspectPortableLayout(await readFile(receipt.path)).recipe.provenance.parents[0].digest,r.digest);
 await no(f.s,{command:'prepare',action:action(receipt,{previous:null})});
 const signedChild=await commit(f.s,await prep(f.s,action(receipt,{version:'2.0.0'})));assert.equal((await ok(f.s,{command:'community-creation',creationId:signedChild.data.creationId})).data.previous,id);
});
test('direct receipt rejects stale/replaced/linked/outside/unreviewed files and lock/identity/cancel',async t=>{
 const f=await setup(t),r=await exportLayout(f),a=action(r),bytes=await readFile(r.path);
 const invalid=[{...r,digest:'0'.repeat(64)},{...r,size:r.size+1},{...r,title:'False title'},{...r,sourceRevision:'1'.repeat(64)},{...r,unexpected:true},null];
 for(const receipt of invalid)await no(f.s,{command:'prepare',action:{...a,canvasExport:receipt}});
 await no(f.s,{command:'prepare',action:{...a,rightsConfirmed:false}});await no(f.s,{command:'prepare',action:{...a,kind:'file'}});
 const outside=join(f.root,basename(r.path));await writeFile(outside,bytes,{mode:0o600});await no(f.s,{command:'prepare',action:action({...r,path:outside})});
 const p=await prep(f.s,a);await writeFile(r.path,Buffer.concat([bytes,Buffer.from('x')]),{mode:0o600});await rejectCommit(f.s,p);await writeFile(r.path,bytes,{mode:0o600});
 const hard=join(f.cw,'hardlink');await link(r.path,hard);await no(f.s,{command:'prepare',action:a});await rm(hard);
 await rm(r.path);await symlink(outside,r.path);await no(f.s,{command:'prepare',action:a});await rm(r.path);await writeFile(r.path,bytes,{mode:0o600});
 await chmod(r.path,0o644);await no(f.s,{command:'prepare',action:a});await chmod(r.path,0o600);
 const p2=await prep(f.s,a);await ok(f.s,{command:'lock'});await rejectCommit(f.s,p2);
 await ok(f.s,{command:'unlock',passphrase,create:false,approved:true});await ok(f.s,{command:'select',actor:f.actor,approved:true});
 const p3=await prep(f.s,a);await ok(f.s,{command:'select',actor:f.actor,approved:true});await rejectCommit(f.s,p3);
 assert.equal((await ok(f.s,{command:'feed'})).data.items.length,0);
});
test('reviewed spatial export binds exact revision and publishes only saved immutable board bytes',async t=>{
 const f=await setup(t);let r=await call(f.h,'canvas-stage',{id:'board-direct',version:'1.0.0',title:'Board QA',text:'Literal fixture',license:'CC0-1.0'});
 await apply(f.h,'canvas-keep',r);r=await call(f.h,'canvas-board-review',{action:'add',appId:'board-direct'});let board=await apply(f.h,'canvas-board-apply',r);
 const req={ids:[board.boardItems[0].id],title:'Selected board QA',description:'Original selected fixture',author:'QA',rightsConfirmed:true};
 const stale=await call(f.h,'canvas-board-export-review',req);const rev=board.boardRevision;
 r=await call(f.h,'canvas-board-review',{action:'resize',id:board.boardItems[0].id});board=await apply(f.h,'canvas-board-apply',r);
 assert.notEqual(board.boardRevision,rev);await assert.rejects(apply(f.h,'canvas-board-apply',stale));
 r=await call(f.h,'canvas-board-export-review',req);const receipt=(await apply(f.h,'canvas-board-apply',r)).canvasExport;
 assert.equal(receipt.sourceRevision,board.boardRevision);assert.equal(receipt.reviewDigest,r.reviewDigest);const bytes=await readFile(receipt.path);assert.equal(receipt.digest,inspectPortableBoard(bytes).digest);
 const p=await prep(f.s,action(receipt));assert.equal(p.data.canvasExportReview.sourceRevision,receipt.sourceRevision);
 const signed=await commit(f.s,p);assert.equal((await ok(f.s,{command:'community-creation',creationId:signed.data.creationId})).data.preview.widgetCount,1);
});

test('native handoff is restricted to the exact current hosted review and shared composer',async()=>{
 const source=async n=>readFile(new URL('../../native/macos/'+n+'.swift',import.meta.url),'utf8');
 const [launcher,canvas,social]=await Promise.all(['launcher','phase3-tools','social-local'].map(source));
 assert.match(launcher,/guard !shuttingDown,!settingsOpen,area == \.workspace,inlinePanel===source,[^]*?source\.bridge\.child\.isRunning,source\.canLeaveHostedRoute,receipt\.valid,[^]*?openSocial\("feed"\)[^]*?panel\.offerCanvasExport\(receipt\)/);
 assert.match(canvas,/guard hosted,result\.ok,let receipt=result\.canvasExport,receipt\.valid,\s*receipt\.reviewDigest==reviewDigest,receipt\.path==result\.exportPath/);
 assert.match(canvas,/if callback\(receipt\)\{canvasExportSelection=nil/);
 assert.match(social,/if active,routeName\(\)=="feed",pendingCanvasExport != nil,pendingCanvasActor==nil\{pendingCanvasActor=selectedActor\}/);
 assert.match(social,/if let bound=pendingCanvasActor,bound != selectedActor\{clearCanvasPublication\(\)\}/);
 assert.match(social,/func lock\(\)\{clearCanvasPublication\(\)/);
 assert.match(social,/if !visible\{\s*clearCanvasPublication\(\);pass\.stringValue=""/);
 const direct=social.slice(social.indexOf('@objc private func reviewCanvasPublication()'),social.indexOf('@objc func openPublishComposer()'));
 assert.match(direct,/owner==pendingCanvasActor,let receipt=pendingCanvasExport,receipt\.valid/);
 assert.match(direct,/clearCanvasPublication\(\);refreshButtons\(\);refreshHostedTabHeight\(\)\s*presentPublishComposer\(URL\(fileURLWithPath:receipt\.path\),canvasExport:receipt,actor:owner\)/);
 assert.doesNotMatch(direct,/NSOpenPanel|mutate\(|call\(/);
 assert.match(social,/guard runHostedModal\(\{a\.runModal\(\)\}\) == \.alertFirstButtonReturn,presentationReady,unlocked,selectedActor==owner/);
 assert.match(social,/guard index==0,url\.path==receipt\.path,prior==\(receipt\.previous \?\? ""\) else\{return\}\s*action\["canvasExport"\]=receipt\.wire/);
});
