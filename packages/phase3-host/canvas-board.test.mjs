import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createWorkspaceHost} from './host.mjs';
import {encodeBoard,decodeBoard} from './canvas-board.mjs';
import {createPortableLayout} from '../app-framework/portable-layout.mjs';
import {canonical,makePackage} from '../app-framework/protocol.mjs';
const call=(h,kind,rest={})=>h.perform({kind,approved:true,...rest});
const accept=(h,kind,r)=>call(h,kind,{reviewTicket:r.reviewTicket,reviewDigest:r.reviewDigest,licenseReviewed:true});
async function fixture(t){const d=await mkdtemp(join(tmpdir(),'paradise-board-')),root=join(d,'tools'),workspace=join(d,'workspace');await mkdir(workspace,{mode:0o700});let h=await createWorkspaceHost(root,{workspaceRoot:workspace});const cleanups=[];t.after(async()=>{for(const close of cleanups)await close();await h.close();await rm(d,{recursive:true,force:true})});return {d,root,workspace,cleanups,get h(){return h},async reopen(){await h.close();h=await createWorkspaceHost(root,{workspaceRoot:workspace})}}}
test('actual board keeps four immutable independent snapshots; move resize remove undo and restart',async t=>{
 const f=await fixture(t),p=join(f.workspace,'canvas-board.txt');
 for(let i=0;i<4;i++){const r=await call(f.h,'canvas-stage',{id:'widget-'+i,version:'1.0.0',title:'Tool '+i,text:'Text '+i});await accept(f.h,'canvas-keep',r)}
 assert.rejects(readFile(p),{code:'ENOENT'});
 for(let i=0;i<4;i++){const r=await call(f.h,'canvas-board-review',{action:'add',appId:'widget-'+i});await accept(f.h,'canvas-board-apply',r)}
 const before=await readFile(p,'utf8'),rows=decodeBoard(before);assert.equal(rows.length,4);assert.equal(new Set(rows.map(r=>r.id)).size,4);
 await assert.rejects(call(f.h,'canvas-board-review',{action:'add',appId:'widget-0'}));
 let r=await call(f.h,'canvas-board-review',{action:'up',id:rows[1].id});await accept(f.h,'canvas-board-apply',r);
 r=await call(f.h,'canvas-board-review',{action:'resize',id:rows[1].id});await accept(f.h,'canvas-board-apply',r);
 const moved=decodeBoard(await readFile(p,'utf8'));assert.equal(moved[0].id,rows[1].id);assert.equal(moved[0].size,'expanded');
 r=await call(f.h,'canvas-board-review',{action:'remove',id:rows[0].id});await accept(f.h,'canvas-board-apply',r);await f.reopen();
 r=await call(f.h,'canvas-board-review',{action:'restore'});await accept(f.h,'canvas-board-apply',r);assert.deepEqual(decodeBoard(await readFile(p,'utf8')),moved);
 await assert.rejects(accept(f.h,'canvas-board-apply',r));
});
test('board strict framing and stale review reject without modifying bytes',async t=>{
 const row={id:'1'.repeat(32),digest:'2'.repeat(64),size:'compact',text:'hello'};
 assert.throws(()=>encodeBoard([row,row]));assert.throws(()=>encodeBoard([{...row,text:'a\x1eb'}]));assert.throws(()=>decodeBoard(encodeBoard([row])+'x'));
 const f=await fixture(t),p=join(f.workspace,'canvas-board.txt');let r=await call(f.h,'canvas-stage',{id:'widget-a',version:'1.0.0',title:'Tool',text:'Text'});await accept(f.h,'canvas-keep',r);
 r=await call(f.h,'canvas-board-review',{action:'add',appId:'widget-a'});await writeFile(p,encodeBoard([row]),{mode:0o600});await assert.rejects(accept(f.h,'canvas-board-apply',r),/changed/);assert.equal(await readFile(p,'utf8'),encodeBoard([row]));await rm(p);await symlink(join(f.d,'other'),p);await assert.rejects(call(f.h,'canvas-board-status'));
});
test('reviewed handoff consumes exact bytes once, edits retain provenance and no automatic placement',async t=>{
 const f=await fixture(t),social=join(f.d,'local-social'),exports=join(social,'creation-exports');await mkdir(social,{mode:0o700});await mkdir(exports,{mode:0o700});
 const widget=makePackage({id:'source-tool',version:'1.0.0',title:'Source',license:'CC0-1.0',blocks:[{type:'text',text:'original'}]});
 const p=createPortableLayout({title:'Design',description:'Source design',author:'Maker',license:'CC0-1.0',rightsConfirmed:true,layout:{theme:'dark',swapped:false,expanded:false},widget});
 const path=join(exports,'0123456789abcdef-layout.json'),handoff=join(social,'approved-remix.json'),issuedAt=Date.now(),record={format:'paradise.canvas-remix-handoff.v1',path,digest:p.digest,parent:'1'.repeat(64),actor:'2'.repeat(64),issuedAt,expiresAt:issuedAt+120000};await writeFile(path,p.bytes,{mode:0o600});await writeFile(handoff,canonical(record)+'\n',{mode:0o600});
 let r=await call(f.h,'canvas-stage-remix');assert.match(r.text,/From Community/);await assert.rejects(readFile(handoff),{code:'ENOENT'});await assert.rejects(readFile(join(f.workspace,'selected-widget.txt')),{code:'ENOENT'});
 r=await call(f.h,'canvas-edit-remix',{id:'remix-tool',version:'1.0.0',title:'Remix',text:'changed',license:'CC0-1.0'});assert.match(r.text,/changed/);
 r=await call(f.h,'canvas-export-review',{title:'Remix',description:'Derived',author:'Remixer',license:'CC0-1.0',rightsConfirmed:true,layout:{theme:'dark',swapped:false,expanded:false},includeCandidate:true});const saved=await accept(f.h,'canvas-export',r);const recipe=JSON.parse(await readFile(saved.exportPath,'utf8'));assert.equal(recipe.provenance.parents[0].digest,p.digest);assert.match(recipe.widget.artifact,/changed/);await assert.rejects(readFile(join(f.workspace,'selected-widget.txt')),{code:'ENOENT'});
 await writeFile(handoff,canonical({...record,digest:'0'.repeat(64)})+'\n',{mode:0o600});await assert.rejects(call(f.h,'canvas-stage-remix'),/changed/);assert.equal(await readFile(path,'utf8'),p.bytes);
});
test('selected portable board export and reviewed import preserve exact immutable tool recipes',async t=>{
 const f=await fixture(t),g=await fixture(t);
 for(let i=0;i<3;i++){const r=await call(f.h,'canvas-stage',{id:'portable-'+i,version:'1.0.0',title:'Title '+i,text:'Content '+i,license:i===2?'UNLICENSED':'CC0-1.0'});await accept(f.h,'canvas-keep',r);const review=await call(f.h,'canvas-board-review',{action:'add',appId:'portable-'+i});await accept(f.h,'canvas-board-apply',review)}
 const rows=decodeBoard(await readFile(join(f.workspace,'canvas-board.txt'),'utf8'));
 const args={title:'Shared',description:'Selected tools',author:'Local author',rightsConfirmed:true};
 await assert.rejects(call(f.h,'canvas-board-export-review',{...args,ids:rows.map(x=>x.id)}));
 let r=await call(f.h,'canvas-board-export-review',{...args,ids:rows.slice(0,2).map(x=>x.id)});
 const {exportPath}=await accept(f.h,'canvas-board-apply',r);const bytes=await readFile(exportPath,'utf8');assert.doesNotMatch(bytes,/Content 2/);
 r=await call(g.h,'canvas-board-import-review',{path:exportPath});await assert.rejects(readFile(join(g.workspace,'canvas-board.txt')),{code:'ENOENT'});await accept(g.h,'canvas-board-apply',r);
 assert.deepEqual(decodeBoard(await readFile(join(g.workspace,'canvas-board.txt'),'utf8')),rows.slice(0,2));
 assert.equal((await call(g.h,'publication-list')).items.length,2);
 r=await call(g.h,'canvas-board-review',{action:'legacy'});await accept(g.h,'canvas-board-apply',r);await assert.rejects(readFile(join(g.workspace,'canvas-board.txt')),{code:'ENOENT'});
 r=await call(g.h,'canvas-board-review',{action:'restore'});await accept(g.h,'canvas-board-apply',r);assert.deepEqual(decodeBoard(await readFile(join(g.workspace,'canvas-board.txt'),'utf8')),rows.slice(0,2));
});
test('batch import refuses conflicting installed version atomically',async t=>{
 const f=await fixture(t),g=await fixture(t);
 for(let i=0;i<2;i++){const r=await call(f.h,'canvas-stage',{id:'batch-'+i,version:'1.0.0',title:'Title',text:'source '+i,license:'CC0-1.0'});await accept(f.h,'canvas-keep',r);await accept(f.h,'canvas-board-apply',await call(f.h,'canvas-board-review',{action:'add',appId:'batch-'+i}))}
 const rows=decodeBoard(await readFile(join(f.workspace,'canvas-board.txt'),'utf8')),r=await call(f.h,'canvas-board-export-review',{title:'Share',description:'Two tools',author:'Owner',rightsConfirmed:true,ids:rows.map(x=>x.id)}),{exportPath}=await accept(f.h,'canvas-board-apply',r);
 await accept(g.h,'canvas-keep',await call(g.h,'canvas-stage',{id:'batch-1',version:'1.0.0',title:'Title',text:'conflict',license:'CC0-1.0'}));
 const imported=await call(g.h,'canvas-board-import-review',{path:exportPath});await assert.rejects(accept(g.h,'canvas-board-apply',imported),/immutable version conflict/);
 assert.deepEqual((await call(g.h,'publication-list')).items.map(x=>x.id),['batch-1']);await assert.rejects(readFile(join(g.workspace,'canvas-board.txt')),{code:'ENOENT'});
});
test('actual signed Community producer to separate Canvas host produces exact private attributed draft',async t=>{
 const f=await fixture(t),root=join(f.d,'local-social');await mkdir(root,{mode:0o700});
 const {createNativeLocalService}=await import('../social-network/native-local-bridge.mjs');const social=await createNativeLocalService(root);
 f.cleanups.push(()=>social.close());
 const ok=async x=>{const r=await social.perform(x);assert.equal(r.ok,true,r.text);return r};
 const action=async action=>{const r=await ok({command:'prepare',action});return ok({command:'confirm',token:r.token,digest:r.digest,approved:true})};
 await ok({command:'unlock',create:true,passphrase:'synthetic independent test passphrase',approved:true});await action({command:'register',type:'external-human'});
 const widget=makePackage({id:'actual-source',version:'1.0.0',title:'Source',license:'CC0-1.0',blocks:[{type:'text',text:'original exact'}]});
 const p=createPortableLayout({title:'Shared',description:'Local fixture',author:'Maker',license:'CC0-1.0',rightsConfirmed:true,layout:{theme:'dark',swapped:false,expanded:false},widget});
 const input=join(f.d,'source.json');await writeFile(input,p.bytes,{mode:0o600});
 const release=(await action({command:'creation-publish',path:input,title:'Source',description:'Original',filename:'layout.json',kind:'layout',postType:'publish',previous:null,version:'1.0.0',license:'CC0-1.0',rightsConfirmed:true})).data.creationId;
 const pending=(await action({command:'creation-remix',creationId:release,licenseReviewed:true})).data;assert.equal(pending.handoff.ready,true);assert.equal(pending.installed,false);
 let r=await call(f.h,'canvas-stage-remix');assert.match(r.text,new RegExp(release));assert.equal(r.draftText,'original exact');
 r=await call(f.h,'canvas-edit-remix',{id:'new-child',version:'1.0.0',title:'New',text:'child literal',license:'CC0-1.0'});assert.match(r.text,/child literal/);
 const exp=await call(f.h,'canvas-export-review',{title:'Child',description:'Changed',author:'Remixer',license:'CC0-1.0',rightsConfirmed:true,layout:{theme:'dark',swapped:false,expanded:false},includeCandidate:true});
 const {exportPath}=await accept(f.h,'canvas-export',exp);const recipe=JSON.parse(await readFile(exportPath,'utf8'));assert.equal(recipe.provenance.parents[0].digest,p.digest);
 assert.equal((await ok({command:'feed'})).data.items.length,1);await assert.rejects(readFile(join(f.workspace,'selected-widget.txt')),{code:'ENOENT'});
});
test('spatial v3 reviewed drag geometry binds exact previous state, persists, exports selected geometry and rolls back to legacy v2',async t=>{
 const f=await fixture(t),g=await fixture(t),path=join(f.workspace,'canvas-board.txt');
 for(let i=0;i<2;i++){let r=await call(f.h,'canvas-stage',{id:'spatial-'+i,version:'1.0.0',title:'Tool '+i,text:'Original '+i,license:'CC0-1.0'});await accept(f.h,'canvas-keep',r);await accept(f.h,'canvas-board-apply',await call(f.h,'canvas-board-review',{action:'add',appId:'spatial-'+i}))}
 const v2=await readFile(path,'utf8'),initial=await call(f.h,'canvas-board-status'),id=initial.boardItems[0].id;assert.match(v2,/board-v2/);
 const rect={x:200,y:300,w:400,h:450};const q={action:'geometry',id,rect,expectedRevision:initial.boardRevision};
 await assert.rejects(call(f.h,'canvas-board-review',{...q,rect:{x:900,y:0,w:200,h:100}}));
 await assert.rejects(call(f.h,'canvas-board-review',{...q,expectedRevision:'0'.repeat(64)}));
 let r=await call(f.h,'canvas-board-review',q);assert.equal(await readFile(path,'utf8'),v2);await call(f.h,'canvas-board-cancel');await assert.rejects(accept(f.h,'canvas-board-apply',r));
 r=await call(f.h,'canvas-board-review',q);await accept(f.h,'canvas-board-apply',r);const v3=await readFile(path,'utf8');assert.match(v3,/board-v3/);assert.deepEqual(decodeBoard(v3)[0].rect,rect);
 await f.reopen();assert.deepEqual((await call(f.h,'canvas-board-status')).boardItems[0].rect,rect);await assert.rejects(call(f.h,'canvas-board-review',q));
 r=await call(f.h,'canvas-board-export-review',{title:'Selected',description:'Only first',author:'Creator',rightsConfirmed:true,ids:[id]});const {exportPath}=await accept(f.h,'canvas-board-apply',r);
 const recipe=JSON.parse(await readFile(exportPath,'utf8'));assert.equal(recipe.format,'paradise.layout.v3');assert.equal(recipe.widgets.length,1);assert.deepEqual(recipe.widgets[0].rect,rect);assert.doesNotMatch(JSON.stringify(recipe),/Original 1/);
 r=await call(g.h,'canvas-board-import-review',{path:exportPath});await accept(g.h,'canvas-board-apply',r);assert.deepEqual((await call(g.h,'canvas-board-status')).boardItems[0].rect,rect);
 r=await call(f.h,'canvas-board-review',{action:'restore'});await accept(f.h,'canvas-board-apply',r);assert.equal(await readFile(path,'utf8'),v2);
});
test('portable spatial draft from exact signed source stages, edits and exports an attributed v3 child without placement',async t=>{
 const f=await fixture(t),social=join(f.d,'local-social'),exports=join(social,'creation-exports');await mkdir(social,{mode:0o700});await mkdir(exports,{mode:0o700});
 const {createPortableBoard}=await import('../app-framework/portable-board.mjs'),{inspectPackage}=await import('../app-framework/protocol.mjs');
 const widget=makePackage({id:'board-origin',version:'1.0.0',title:'Origin',license:'CC0-1.0',blocks:[{type:'text',text:'source'}]});
 const p=createPortableBoard({format:'paradise.layout.v2',title:'Origin design',description:'One tool',author:'Creator',license:'CC0-1.0',rightsConfirmed:true,widgets:[{id:'1'.repeat(32),size:'compact',digest:inspectPackage(widget).digest,widget}]});
 const path=join(exports,'0123456789abcdef-board.json'),issuedAt=Date.now(),handoff=join(social,'approved-remix.json');await writeFile(path,p.bytes,{mode:0o600});await writeFile(handoff,canonical({format:'paradise.canvas-remix-handoff.v1',path,digest:p.digest,parent:'1'.repeat(64),actor:'2'.repeat(64),issuedAt,expiresAt:issuedAt+120000})+'\n',{mode:0o600});
 let r=await call(f.h,'canvas-stage-remix');assert.equal(r.boardDraft,true);const id=r.boardItems[0].id;
 r=await call(f.h,'canvas-board-remix-geometry',{id,rect:{x:100,y:200,w:300,h:400},expectedRevision:r.boardRevision});assert.deepEqual(r.boardItems[0].rect,{x:100,y:200,w:300,h:400});await assert.rejects(readFile(join(f.workspace,'canvas-board.txt')),{code:'ENOENT'});
 r=await call(f.h,'canvas-board-remix-export-review',{ids:[id],title:'Child board',description:'New position',author:'Remixer',rightsConfirmed:true});const {exportPath}=await accept(f.h,'canvas-board-apply',r);const child=JSON.parse(await readFile(exportPath,'utf8'));assert.equal(child.format,'paradise.layout.v3');assert.equal(child.provenance.parents[0].digest,p.digest);assert.deepEqual(child.widgets[0].rect,{x:100,y:200,w:300,h:400});await assert.rejects(readFile(join(f.workspace,'canvas-board.txt')),{code:'ENOENT'});
});
test('actual signed Community board publication → interactive details → attributed spatial Remix → new signed release',async t=>{
 const f=await fixture(t),root=join(f.d,'local-social');await mkdir(root,{mode:0o700});
 const {createNativeLocalService}=await import('../social-network/native-local-bridge.mjs'),{createPortableBoard}=await import('../app-framework/portable-board.mjs'),{inspectPackage}=await import('../app-framework/protocol.mjs');
 const social=await createNativeLocalService(root);f.cleanups.push(()=>social.close());
 const ok=async x=>{const r=await social.perform(x);assert.equal(r.ok,true,r.text);return r};
 const action=async a=>{const r=await ok({command:'prepare',action:a});return ok({command:'confirm',token:r.token,digest:r.digest,approved:true})};
 await ok({command:'unlock',create:true,passphrase:'synthetic signed board integration passphrase',approved:true});await action({command:'register',type:'external-human'});
 const widget=makePackage({id:'signed-board',version:'1.0.0',title:'Board widget',license:'CC0-1.0',blocks:[{type:'text',text:'inert original'}]});
 const p=createPortableBoard({format:'paradise.layout.v2',title:'Origin',description:'Original board',author:'Owner',license:'CC0-1.0',rightsConfirmed:true,widgets:[{id:'1'.repeat(32),size:'compact',digest:inspectPackage(widget).digest,widget}]});
 const input=join(f.d,'source.json');await writeFile(input,p.bytes,{mode:0o600});
 const publish=(path,previous=null,version='1.0.0')=>({command:'creation-publish',path,title:'Board',description:'Creation',filename:'board.json',kind:'layout',postType:'publish',previous,version,license:'CC0-1.0',rightsConfirmed:true});
 const original=(await action(publish(input))).data.creationId;
 const preview=(await ok({command:'community-creation',creationId:original})).data.preview;assert.equal(preview.kind,'board-layout');assert.equal(preview.widgets[0].text,'inert original');
 const shared=(await action({command:'creation-remix',creationId:original,licenseReviewed:true})).data;assert.equal(shared.handoff.ready,true);assert.equal(shared.installed,false);
 let r=await call(f.h,'canvas-stage-remix');assert.equal(r.boardDraft,true);
 const rect={x:240,y:100,w:350,h:200};r=await call(f.h,'canvas-board-remix-geometry',{id:r.boardItems[0].id,rect,expectedRevision:r.boardRevision});
 const review=await call(f.h,'canvas-board-remix-export-review',{ids:[r.boardItems[0].id],title:'Remixed',description:'New geometry',author:'Remixer',rightsConfirmed:true}),{exportPath}=await accept(f.h,'canvas-board-apply',review);
 assert.equal((await ok({command:'feed'})).data.items.length,1);await assert.rejects(readFile(join(f.workspace,'canvas-board.txt')),{code:'ENOENT'});
 const child=(await action(publish(exportPath,original,'2.0.0'))).data.creationId;
 const detail=(await ok({command:'community-creation',creationId:child})).data;assert.equal(detail.previous,original);assert.deepEqual(detail.preview.widgets[0].rect,rect);
 assert.equal((await ok({command:'feed'})).data.items.length,2);
 const forged=JSON.parse(await readFile(exportPath,'utf8'));forged.provenance.parents[0].digest='0'.repeat(64);const fake=join(f.d,'fake.json');await writeFile(fake,canonical(forged),{mode:0o600});assert.equal((await social.perform({command:'prepare',action:publish(fake,original,'3.0.0')})).ok,false);
});
