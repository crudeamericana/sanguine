import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {mkdtemp,realpath,mkdir,writeFile,readFile,rm,stat,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,basename} from 'node:path';
import {canonical,signEnvelope,recordId} from './core.mjs';
import {makeCreationCapsule,makeCreationChainCapsule} from './creation-capsule.mjs';
import {makeBoardProof,makeBoardRemix,makeSignedBoardRemix,makeSignedBoardPublication,addedBoardOrigins,ADDED_HISTORY_FORMAT,signedArrangementHistory,MAX_PRIOR_ARRANGEMENTS,COMPACT_HISTORY_FORMAT,inspectBoardProof,boardProofReview,MAX_BOARD_PROOF} from './board-transfer.mjs';
import {createPortableLayout,remixPortableLayout} from '../app-framework/portable-layout.mjs';
import {createPortableBoard} from '../app-framework/portable-board.mjs';
import {makePackage,inspectPackage} from '../app-framework/protocol.mjs';
import {inspectCreation} from './creation-artifact.mjs';
import {createWorkspaceHost} from '../phase3-host/host.mjs';
import {createNativeLocalService} from './native-local-bridge.mjs';
import {AppStore} from '../app-framework/store.mjs';
const enc=v=>canonical(v)+'\n';
const key=()=>generateKeyPairSync('ed25519').privateKey;
const widget=n=>makePackage({id:'board-proof-'+n,version:'1.0.0',title:'Signed tool '+n,license:'CC0-1.0',blocks:[{type:'text',text:'Synthetic literal '+n}]});
function signed(n,k=key(),parent=null){
 const fields={title:'Creator layout '+n,description:'Synthetic fixture '+n,author:'Claim '+n,license:'CC0-1.0',rightsConfirmed:true,layout:{theme:'dark',swapped:false,expanded:false},widget:widget(n)};
 const portable=parent?remixPortableLayout(parent.portable.bytes,fields):createPortableLayout(fields);
 const artifact=Buffer.from(portable.bytes),proof=signEnvelope(k,'publish.creation',{postType:'publish',descriptor:inspectCreation({title:fields.title,description:fields.description,filename:n+'.json',kind:'layout',previous:parent?.cap.creationId??null,version:'1.0.0',license:'CC0-1.0',rightsConfirmed:true,bytes:artifact})});
 const lineage=parent?[{proof:parent.proof,artifact:parent.artifact},...parent.lineage]:[];
 const cap=lineage.length?makeCreationChainCapsule(proof,artifact,lineage):makeCreationCapsule(proof,artifact);
 return {portable,proof,artifact,lineage,cap};
}
const id=n=>n.toString(16).padStart(32,'0');
function board(caps){
 return createPortableBoard({format:'paradise.layout.v3',title:'Multi-author board',description:'Inert fixture',author:'Arrangement claim',license:'CC0-1.0',rightsConfirmed:true,provenance:{kind:'unsigned-local-claim',parents:[]},widgets:caps.map((c,i)=>({id:id(i+1),size:'compact',rect:{x:80+i*200,y:80,w:180,h:120},digest:c.widgetDigest,widget:c.portable.recipe.widget}))});
}
const origins=caps=>caps.map((c,i)=>({slotId:id(i+1),capsule:c.bytes}));
test('per-placement board proof preserves two independent branches sharing an exact signed ancestor; deduplicates without changing original v1/v2 proof bytes',()=>{
 const a=signed('a'),b=signed('b',key(),a),c=signed('c',key(),a),caps=[a.cap,b.cap,c.cap],v=board(caps),out=makeBoardProof(v.bytes,origins(caps)),read=inspectBoardProof(out.bytes);
 assert.equal(read.digest,out.digest);assert.equal(read.proofCount,3);assert.equal(read.placements.length,3);
 assert.deepEqual(read.placements.map(x=>x.capsuleDigest),caps.map(x=>x.digest));
 assert.deepEqual(read.placements.map(x=>x.publisherKeyFingerprint),caps.map(x=>x.publisher));
 assert.match(boardProofReview(read),/Arrangement itself is not signed/);assert.match(boardProofReview(read),/Synthetic literal c/);
 assert.deepEqual(makeBoardProof(v.bytes,[...origins(caps)].reverse()).bytes,out.bytes);
 const raw=JSON.parse(out.bytes),invalid=fn=>{const x=structuredClone(raw);fn(x);assert.throws(()=>inspectBoardProof(enc(x)))};
 invalid(x=>x.placements.pop());invalid(x=>x.placements[1]=x.placements[0]);invalid(x=>x.placements.reverse());
 invalid(x=>x.placements[0].creationId='0'.repeat(64));invalid(x=>x.placements[0].creationId=x.placements[1].creationId);
 invalid(x=>x.nodes.pop());invalid(x=>x.nodes[1]=x.nodes[0]);invalid(x=>x.nodes.reverse());
 invalid(x=>x.nodes[0].artifactBase64=Buffer.from('forged').toString('base64'));invalid(x=>x.nodes[0].proof.signature='0'.repeat(128));
 invalid(x=>{const other=signed('unrelated');x.nodes.push({...JSON.parse(other.cap.bytes),creationId:other.cap.creationId});x.nodes.sort((a,b)=>a.creationId.localeCompare(b.creationId))});
 invalid(x=>{const other=signed('unrelated');const {proof,artifactBase64}=JSON.parse(other.cap.bytes);x.nodes.push({proof,artifactBase64,creationId:other.cap.creationId});x.nodes.sort((a,b)=>a.creationId.localeCompare(b.creationId))});
 invalid(x=>{const r=JSON.parse(x.board);r.widgets[0].digest=r.widgets[1].digest;x.board=canonical(r)});
 invalid(x=>{const r=JSON.parse(x.board);r.provenance.parents=[{digest:'a'.repeat(64),author:'Invented'}];x.board=canonical(r)});
 assert.throws(()=>inspectBoardProof(Buffer.concat([out.bytes,Buffer.from(' ')])),/canonical/);
 assert.throws(()=>inspectBoardProof(Buffer.alloc(MAX_BOARD_PROOF+1)),/cap/);
 assert.throws(()=>makeBoardProof(v.bytes,origins(caps.slice(1))));
 const same=signed('a'),ambiguous=[a.cap,same.cap];assert.throws(()=>makeBoardProof(board(ambiguous).bytes,origins(ambiguous)),/ambiguous/);
});

test('actual host: exact board review, all-signed export, tampered/missing/ambiguous origin and stale/replay fail closed, independent recipient preview is read-only',async t=>{
 const d=await realpath(await mkdtemp(join(tmpdir(),'verified-board-'))),root=join(d,'host'),work=join(d,'workspace'),store=join(d,'store');
 const h=await createWorkspaceHost(root,{workspaceRoot:work,appStoreRoot:store}),r=await createWorkspaceHost(join(d,'recipient'),{workspaceRoot:join(d,'recipient-work'),appStoreRoot:join(d,'recipient-store')});
 t.after(async()=>{await h.close();await r.close();await rm(d,{recursive:true,force:true})});
 const call=(kind,extra={})=>h.perform({kind,approved:true,...extra}),apply=(kind,p)=>call(kind,{reviewTicket:p.reviewTicket,reviewDigest:p.reviewDigest,licenseReviewed:true});
 const a=signed('alpha'),b=signed('beta',key(),a),c=signed('gamma'),keep=async(cap)=>{
  const path=join(d,cap.digest+'.json');await writeFile(path,cap.bytes,{mode:0o600});
  return apply('canvas-keep',await call('canvas-stage-signed-creation',{path}));
 };
 for(const x of [a,b,c]){await keep(x.cap);await apply('canvas-board-apply',await call('canvas-board-review',{action:'add',appId:inspectPackage(x.portable.recipe.widget).manifest.id}))}
 const status=()=>call('canvas-board-status'),args={ids:(await status()).boardItems.map(x=>x.id),title:'Real board',description:'Synthetic multi-author',author:'Arrangement',rightsConfirmed:true};
 await assert.rejects(call('canvas-board-export-review',args),/Signed recipient ancestry/);
 const prep=()=>call('canvas-board-proof-export-review',args);
 let p=await prep();assert.match(p.text,/3 slots · 3 unique signed proofs/);assert.match(p.text,new RegExp(a.cap.publisher));
 await call('canvas-board-cancel');await assert.rejects(apply('canvas-board-apply',p),/fresh board review/);
 p=await prep();const file=join(root,'signed-creation-'+b.cap.digest+'.json');await writeFile(file,'forged',{mode:0o600});await assert.rejects(apply('canvas-board-apply',p),/provenance unavailable/);await writeFile(file,b.cap.bytes,{mode:0o600});
 p=await prep();const boardBefore=(await status()).boardRevision;
 await apply('canvas-board-apply',await call('canvas-board-review',{action:'resize',id:args.ids[0]}));assert.notEqual((await status()).boardRevision,boardBefore);await assert.rejects(apply('canvas-board-apply',p));
 p=await prep();const out=await apply('canvas-board-apply',p);assert.match(out.exportPath,/verified-board-/);assert.equal(out.canvasExport,undefined);assert.equal((await stat(out.exportPath)).mode&0o777,0o600);await assert.rejects(apply('canvas-board-apply',p));
 const proof=inspectBoardProof(await readFile(out.exportPath));assert.equal(proof.proofCount,3);assert.equal(proof.board.recipe.format,'paradise.layout.v3');assert.deepEqual(proof.board.recipe.widgets.map(w=>w.rect),(await status()).boardItems.map(w=>w.rect));assert.deepEqual(new Set(proof.placements.map(x=>x.capsuleDigest)),new Set([a.cap.digest,b.cap.digest,c.cap.digest]));
 const receive=()=>r.perform({kind:'publication-board-proof-preview',path:out.exportPath,approved:true});
 const preview=await receive();assert.match(preview.text,/Preview only/);assert.match(preview.text,new RegExp(c.cap.publisher));assert.match(preview.text,new RegExp(proof.digest));
 assert.equal((await r.perform({kind:'publication-library',approved:true})).library.length,0);assert.equal((await r.perform({kind:'canvas-board-status',approved:true})).boardItems.length,0);assert.ok(!(await readdir(join(d,'recipient'))).some(x=>x.startsWith('signed-creation-')));
 await assert.rejects(r.perform({kind:'canvas-board-import-review',path:out.exportPath,approved:true}));
 await rm(file);await assert.rejects(prep(),/provenance unavailable/);await writeFile(file,b.cap.bytes,{mode:0o600});
 // A different valid creator signs identical exact widget: no automatic attribution choice.
 const different=signed('alpha');await keep(different.cap);await assert.rejects(prep(),/Ambiguous signed widget origin/);
});

test('native verified board export and recipient preview do not create a publication handoff or install action',async()=>{
 const src=await readFile(new URL('../../native/macos/phase3-tools.swift',import.meta.url),'utf8');
 assert.match(src,/reviewedBoardRequest\(\["kind":"canvas-board-proof-export-review"/);
 const preview=src.slice(src.indexOf('@objc private func previewVerifiedBoard()'),src.indexOf('@objc private func keepVerifiedBoard()'));
 assert.match(preview,/request\(\["kind":"publication-board-proof-preview","path":url.path\]\)/);
 assert.doesNotMatch(preview,/canvas-board-apply|canvas-keep|publish|install\(/);
});

test('recipient retention is provenance-first, restart-safe, exact separate empty-board placement; stale/tampered/cancel/replay and populated overwrite held',async t=>{
 const d=await realpath(await mkdtemp(join(tmpdir(),'retained-board-'))),root=join(d,'host'),work=join(d,'workspace'),appStoreRoot=join(d,'store'),a=signed('retain-alpha'),b=signed('retain-beta',key(),a),v=makeBoardProof(board([a.cap,b.cap]).bytes,origins([a.cap,b.cap])),selected=join(d,'received.json');
 await writeFile(selected,v.bytes,{mode:0o600});
 let h=await createWorkspaceHost(root,{workspaceRoot:work,appStoreRoot});t.after(async()=>{await h.close();await rm(d,{recursive:true,force:true})});
 const call=(kind,extra={})=>h.perform({kind,approved:true,...extra}),apply=p=>call('canvas-board-apply',{reviewTicket:p.reviewTicket,reviewDigest:p.reviewDigest,licenseReviewed:true});
 const retain=()=>call('canvas-board-proof-retain-review',{path:selected}),place=()=>call('canvas-board-proof-place-review',{digest:v.digest}),list=async()=>(await call('publication-retained-boards')).retainedBoards;
 const status=()=>call('canvas-board-status'),file=join(root,'retained-board-'+v.digest+'.json'),capPath=c=>join(root,'signed-creation-'+c.digest+'.json');
 await assert.rejects(place());let p=await retain();await call('canvas-board-cancel');await assert.rejects(apply(p),/fresh board review/);assert.deepEqual(await list(),[]);
 p=await retain();await writeFile(selected,'changed',{mode:0o600});await assert.rejects(apply(p));await writeFile(selected,v.bytes,{mode:0o600});
 // Interrupted earlier retention may leave authentic original proof bytes only.
 // Startup verifies them, then a FRESH explicit review completes retention.
 await h.close();await writeFile(capPath(a.cap),a.cap.bytes,{mode:0o600});h=await createWorkspaceHost(root,{workspaceRoot:work,appStoreRoot});
 assert.deepEqual(await list(),[]);assert.deepEqual((await call('publication-library')).library,[]);
 p=await retain();const kept=await apply(p);assert.equal(kept.retainedBoardDigest,v.digest);assert.equal(kept.retainedBoardPath,file);
 await assert.rejects(apply(p));assert.deepEqual(await readFile(file),v.bytes);assert.equal((await stat(file)).mode&0o777,0o600);
 for(const c of [a.cap,b.cap])assert.deepEqual(await readFile(capPath(c)),c.bytes);
 assert.equal((await status()).boardItems.length,0);assert.deepEqual((await call('publication-library')).library,[]);
 await h.close();h=await createWorkspaceHost(root,{workspaceRoot:work,appStoreRoot});assert.deepEqual(await list(),[{digest:v.digest,title:v.board.recipe.title,slots:2}]);
 // Retention is immutable/idempotent and still never places.
 await apply(await retain());assert.equal((await status()).boardItems.length,0);
 const index=join(root,'signed-origin-index.json');assert.equal((await stat(index)).mode&0o777,0o600);
 p=await place();await call('canvas-board-cancel');await assert.rejects(apply(p),/fresh board review/);
 p=await place();await writeFile(file,'changed',{mode:0o600});await assert.rejects(apply(p));await writeFile(file,v.bytes,{mode:0o600});
 p=await place();await writeFile(capPath(b.cap),'changed',{mode:0o600});await assert.rejects(apply(p),/provenance unavailable/);await writeFile(capPath(b.cap),b.cap.bytes,{mode:0o600});
 const store=new AppStore(appStoreRoot),unrelated=inspectPackage(widget('unrelated-store'));p=await place();store.install(unrelated.bytes,{digest:unrelated.digest,resources:[]});await assert.rejects(apply(p),/installed tools changed/);
 assert.equal((await status()).boardItems.length,0);assert.equal((await call('publication-library')).library.length,1);
 p=await place();assert.match(p.text,/Install absent inert tools: board-proof-retain-alpha, board-proof-retain-beta/);const placed=await apply(p);
 assert.deepEqual(placed.boardItems.map(w=>({id:w.id,digest:w.digest,rect:w.rect})),v.board.recipe.widgets.map(w=>({id:w.id,digest:w.digest,rect:w.rect})));
 assert.equal((await call('publication-library')).library.length,3);await assert.rejects(apply(p));
 const before=await readFile(join(work,'canvas-board.txt'));await assert.rejects(place(),/no board overwrite/);
 // Keeping another board is safe even with a populated board and library.
 const c=signed('retain-gamma'),other=makeBoardProof(board([c.cap]).bytes,origins([c.cap])),otherPath=join(d,'other.json');await writeFile(otherPath,other.bytes,{mode:0o600});
 await apply(await call('canvas-board-proof-retain-review',{path:otherPath}));assert.deepEqual(await readFile(join(work,'canvas-board.txt')),before);assert.equal((await call('publication-library')).library.length,3);
 assert.equal((await list()).length,2);await assert.rejects(call('canvas-board-proof-place-review',{digest:other.digest}),/no board overwrite/);
 // No unsigned downgrade, even after reopening exact board and store.
 await h.close();h=await createWorkspaceHost(root,{workspaceRoot:work,appStoreRoot});assert.deepEqual(await readFile(join(work,'canvas-board.txt')),before);
 const args={ids:(await status()).boardItems.map(w=>w.id),title:'Re-export',description:'Exact retained board',author:'Local',rightsConfirmed:true};
 await assert.rejects(call('canvas-board-export-review',args),/Signed recipient ancestry/);
 const exported=await apply(await call('canvas-board-proof-export-review',args));assert.equal(inspectBoardProof(await readFile(exported.exportPath)).proofCount,2);
});

test('locked missing-tool install plan never activates a different/disabled installed version and rejects stale plans atomically',async t=>{
 const d=await realpath(await mkdtemp(join(tmpdir(),'missing-store-')));t.after(()=>rm(d,{recursive:true,force:true}));
 const s=new AppStore(d),a=inspectPackage(widget('unique')),b=inspectPackage(widget('second')),item=p=>({bytes:p.bytes,approval:{digest:p.digest,resources:[]}});
 let plan=s.planMissingBatch([item(a),item(a),item(b)]);assert.deepEqual(plan.missing,[a.manifest.id,b.manifest.id]);
 s.install(a.bytes,item(a).approval);assert.throws(()=>s.installMissingBatch([item(a),item(b)],plan.revision),/changed/);assert.equal(s.list().length,1);
 plan=s.planMissingBatch([item(a),item(b)]);assert.deepEqual(plan.reused,[a.manifest.id]);s.installMissingBatch([item(a),item(b)],plan.revision);assert.equal(s.list().length,2);
 s.disable(a.manifest.id);const before=await readFile(join(d,'state.json'));assert.throws(()=>s.planMissingBatch([item(a)]),/conflicts/);assert.deepEqual(await readFile(join(d,'state.json')),before);
 const v=inspectPackage(makePackage({id:b.manifest.id,version:'2.0.0',title:'Different version',license:'CC0-1.0',blocks:[{type:'text',text:'New version'}]}));assert.throws(()=>s.planMissingBatch([item(v)]),/conflicts/);assert.deepEqual(await readFile(join(d,'state.json')),before);
});

test('native verified board Keep and Place are distinct explicit reviews, no publication handoff',async()=>{
 const src=await readFile(new URL('../../native/macos/phase3-tools.swift',import.meta.url),'utf8'),keep=src.slice(src.indexOf('@objc private func keepVerifiedBoard()'),src.indexOf('@objc private func reviewRetainedBoard()')),place=src.slice(src.indexOf('@objc private func reviewRetainedBoard()'),src.indexOf('@objc private func stageSignedRemix()'));
 assert.match(keep,/reviewedBoardRequest\(\["kind":"canvas-board-proof-retain-review"/);assert.doesNotMatch(keep,/canvas-board-proof-place-review|offerCanvasExport/);
 assert.match(place,/request\(\["kind":"publication-retained-boards"\]\)/);assert.match(place,/reviewedBoardRequest\(\["kind":"canvas-board-proof-place-review"/);assert.doesNotMatch(place,/offerCanvasExport/);assert.match(place,/self\.loadBoard\{ready in/);assert.match(place,/makeFirstResponder\(self\.spatialBoard\)/);
});

test('attributed arrangement remix preserves exact original proof and selected slot geometry, rejects no-op, changed slot and tampering',()=>{
 const a=signed('remix-a'),b=signed('remix-b',key(),a),parent=makeBoardProof(board([a.cap,b.cap]).bytes,origins([a.cap,b.cap]));
 const recipe=structuredClone(parent.board.recipe);recipe.widgets.pop();recipe.widgets[0].rect={x:100,y:100,w:200,h:140};
 const child=makeBoardProof(createPortableBoard(recipe).bytes,[{slotId:id(1),capsule:a.cap.bytes}]);
 const v=makeBoardRemix(parent.bytes,child.bytes),read=inspectBoardProof(v.bytes);
 assert.deepEqual(read.source.bytes,parent.bytes);assert.deepEqual(read.child.bytes,child.bytes);assert.equal(read.rootCapsules.length,2);
 assert.match(boardProofReview(read),/unsigned source and unsigned child/);assert.match(boardProofReview(read),new RegExp(parent.digest));
 assert.throws(()=>makeBoardRemix(parent.bytes,parent.bytes),/unchanged/);
 assert.throws(()=>makeBoardRemix(v.bytes,child.bytes),/one exact/);
 recipe.widgets[0].id=id(3);const unknown=makeBoardProof(createPortableBoard(recipe).bytes,[{slotId:id(3),capsule:a.cap.bytes}]);
 assert.throws(()=>makeBoardRemix(parent.bytes,unknown.bytes),/source slot/);
 const x=JSON.parse(v.bytes);x.source=x.child;assert.throws(()=>inspectBoardProof(enc(x)),/unchanged/);
 x.source=v.bytes.toString();assert.throws(()=>inspectBoardProof(enc(x)));
});
test('host independently retains and places exact attributed arrangement with original source proof; stale and canceled reviews held',async t=>{
 const d=await realpath(await mkdtemp(join(tmpdir(),'board-remix-'))),root=join(d,'sender'),work=join(d,'work'),store=join(d,'store');
 const a=signed('arrange-a'),b=signed('arrange-b',key(),a),parent=makeBoardProof(board([a.cap,b.cap]).bytes,origins([a.cap,b.cap])),selected=join(d,'source.json');
 await writeFile(selected,parent.bytes,{mode:0o600});
 const h=await createWorkspaceHost(root,{workspaceRoot:work,appStoreRoot:store}),r=await createWorkspaceHost(join(d,'recipient'),{workspaceRoot:join(d,'recipient-work'),appStoreRoot:join(d,'recipient-store')});
 t.after(async()=>{await h.close();await r.close();await rm(d,{recursive:true,force:true})});
 const call=(kind,extra={})=>h.perform({kind,approved:true,...extra}),apply=p=>call('canvas-board-apply',{reviewTicket:p.reviewTicket,reviewDigest:p.reviewDigest,licenseReviewed:true});
 await apply(await call('canvas-board-proof-retain-review',{path:selected}));await apply(await call('canvas-board-proof-place-review',{digest:parent.digest}));
 const status=()=>call('canvas-board-status'),args=async()=>({sourceDigest:parent.digest,expectedRevision:(await status()).boardRevision,ids:[id(1)],title:'Child arrangement',description:'Private subset',author:'Unsigned arrangement claim',rightsConfirmed:true});
 const prep=async()=>call('canvas-board-proof-remix-review',await args());
 await apply(await call('canvas-board-review',{action:'geometry',id:id(1),rect:{x:100,y:100,w:200,h:140},expectedRevision:(await status()).boardRevision}));
 let p=await prep();assert.match(p.text,/ORIGINAL ARRANGEMENT/);await call('canvas-board-cancel');await assert.rejects(apply(p));
 p=await prep();const original=join(root,'retained-board-'+parent.digest+'.json');await writeFile(original,'changed',{mode:0o600});await assert.rejects(apply(p));await writeFile(original,parent.bytes,{mode:0o600});
 const stale=await args();await apply(await call('canvas-board-review',{action:'remove',id:id(2)}));await assert.rejects(call('canvas-board-proof-remix-review',stale),/revision changed/);
 const before=await status();const out=await apply(await prep());assert.equal(out.canvasExport,undefined);assert.equal((await status()).boardRevision,before.boardRevision);
 const v=inspectBoardProof(await readFile(out.exportPath));assert.deepEqual(v.source.bytes,parent.bytes);assert.equal(v.placements.length,1);
 const receive=(kind,extra={})=>r.perform({kind,approved:true,...extra}),approve=p=>receive('canvas-board-apply',{reviewTicket:p.reviewTicket,reviewDigest:p.reviewDigest,licenseReviewed:true});
 assert.match((await receive('publication-board-proof-preview',{path:out.exportPath})).text,/unsigned source and unsigned child/);
 await approve(await receive('canvas-board-proof-retain-review',{path:out.exportPath}));
 assert.equal((await receive('canvas-board-status')).boardItems.length,0);
 for(const c of [a.cap,b.cap])assert.deepEqual(await readFile(join(d,'recipient','signed-creation-'+c.digest+'.json')),c.bytes);
 const placed=await approve(await receive('canvas-board-proof-place-review',{digest:v.digest}));assert.equal(placed.boardItems.length,1);assert.deepEqual(placed.boardItems[0].rect,{x:100,y:100,w:200,h:140});
});

test('signed board publication binds arrangement publisher distinct from per-widget keys; exact artifact/capsule tamper held',()=>{
 const a=signed('publish-a'),b=signed('publish-b'),v=makeBoardProof(board([a.cap,b.cap]).bytes,origins([a.cap,b.cap])),k=key();
 const descriptor=inspectCreation({kind:'board',bytes:v.bytes,title:v.board.recipe.title,description:v.board.recipe.description,filename:'board.json',license:'CC0-1.0',rightsConfirmed:true});
 const proof=signEnvelope(k,'publish.creation',{postType:'publish',descriptor}),cap=makeSignedBoardPublication(proof,v.bytes),read=inspectBoardProof(cap.bytes);
 assert.equal(read.publisher,proof.actor);assert.ok(read.placements.every(p=>p.publisherKeyFingerprint!==read.publisher));assert.deepEqual(read.transfer.bytes,v.bytes);
 assert.match(boardProofReview(read),/arrangement publisher key/);
 const bad=JSON.parse(cap.bytes);bad.proof.signature='0'.repeat(128);assert.throws(()=>inspectBoardProof(enc(bad)));
 assert.throws(()=>makeSignedBoardPublication(proof,cap.bytes),/unsigned verified/);
 assert.throws(()=>inspectCreation({...descriptor,bytes:v.bytes,kind:'file',rightsConfirmed:true}),/no generic file downgrade/);
 assert.throws(()=>inspectCreation({...descriptor,bytes:v.bytes,title:'Forged',rightsConfirmed:true}),/exact reviewed board title/);
});
test('actual local Community selected-key board publish, re-review, independent recipient signed proof retention and exact placement',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'signed-board-publish-'))),social=join(root,'local-social'),appStore=join(root,'app-store'),canvas=join(root,'phase3-tools');
 for(const p of [social,appStore,canvas])await mkdir(p,{mode:0o700});
 const s=await createNativeLocalService(social,appStore),r=await createWorkspaceHost(join(root,'recipient'),{workspaceRoot:join(root,'recipient-work'),appStoreRoot:join(root,'recipient-store')});
 t.after(async()=>{await s.close();await r.close();await rm(root,{recursive:true,force:true})});
 const ok=async x=>{const z=await s.perform(x);assert.equal(z.ok,true,z.text);return z},no=async x=>assert.equal((await s.perform(x)).ok,false),prep=action=>ok({command:'prepare',action}),commit=p=>ok({command:'confirm',token:p.token,digest:p.digest,approved:true}),reject=p=>no({command:'confirm',token:p.token,digest:p.digest,approved:true});
 const a=signed('actual-board-a'),b=signed('actual-board-b',key(),a),parent=makeBoardProof(board([a.cap,b.cap]).bytes,origins([a.cap,b.cap])),recipe=structuredClone(parent.board.recipe);recipe.widgets[0].rect.x=100;
 const v=makeBoardRemix(parent.bytes,makeBoardProof(createPortableBoard(recipe).bytes,origins([a.cap,b.cap])).bytes),selected=join(root,'board.json');
 await writeFile(selected,v.bytes,{mode:0o600});
 await ok({command:'unlock',passphrase:'Synthetic signed board publication identity',create:true,approved:true});
 const registration=await commit(await prep({command:'register',type:'external-human'})),publisher=registration.data.selected;
 const action={command:'creation-publish',path:selected,title:v.board.recipe.title,description:v.board.recipe.description,filename:basename(selected),version:'1.0.0',kind:'board',postType:'publish',previous:null,license:'CC0-1.0',rightsConfirmed:true};
 const selectedBoard=(await ok({command:'board-publication-selection',path:selected})).data;assert.equal(selectedBoard.digest,v.digest);assert.equal(selectedBoard.selectedActor,publisher);action.selectedBoardDigest=selectedBoard.digest;await no({command:'prepare',action:{...action,selectedBoardDigest:'0'.repeat(64)}});await no({command:'prepare',action:{...action,kind:'file'}});await no({command:'prepare',action:{...action,rightsConfirmed:false}});
 let p=await prep(action);assert.equal(p.data.verifiedAncestry.arrangementPublisher,publisher);assert.match(p.data.verifiedAncestry.exactProofReview,/ORIGINAL ARRANGEMENT/);
 assert.equal((await ok({command:'feed'})).data.items.length,0);await ok({command:'cancel'});await reject(p);
 p=await prep(action);await writeFile(selected,'changed',{mode:0o600});await reject(p);await writeFile(selected,v.bytes,{mode:0o600});
 p=await prep(action);const result=await commit(p);await reject(p);const cid=result.data.creationId;
 await no({command:'prepare',action});const card=(await ok({command:'community-creation',creationId:cid})).data;assert.equal(card.available,true);assert.equal(card.actor,publisher);assert.equal(card.preview.publisher,publisher);assert.equal(card.kind,'board');
 assert.equal((await ok({command:'feed'})).data.items.length,1);await no({command:'prepare',action:{command:'creation-download',creationId:cid,licenseReviewed:true}});
 const saved=await commit(await prep({command:'creation-capsule-export',creationId:cid,licenseReviewed:true})),cap=inspectBoardProof(await readFile(saved.data.exportPath));
 assert.equal(cap.creationId,cid);assert.equal(cap.publisher,publisher);assert.deepEqual(cap.transfer.bytes,v.bytes);
 const receive=(kind,extra={})=>r.perform({kind,approved:true,...extra}),approve=p=>receive('canvas-board-apply',{reviewTicket:p.reviewTicket,reviewDigest:p.reviewDigest,licenseReviewed:true});
 assert.match((await receive('publication-board-proof-preview',{path:saved.data.exportPath})).text,new RegExp(publisher));
 await approve(await receive('canvas-board-proof-retain-review',{path:saved.data.exportPath}));assert.equal((await receive('canvas-board-status')).boardItems.length,0);
 const placed=await approve(await receive('canvas-board-proof-place-review',{digest:cap.digest}));assert.equal(placed.boardItems.length,2);assert.equal(placed.boardItems[0].rect.x,100);
 assert.deepEqual(await readFile(join(root,'recipient','retained-board-'+cap.digest+'.json')),cap.bytes);
 for(const c of [a.cap,b.cap])assert.deepEqual(await readFile(join(root,'recipient','signed-creation-'+c.digest+'.json')),c.bytes);
});

test('signed arrangement child reconstructs exact prior signed capsule, preserves removed roots and rejects unchanged history or wrong slot',()=>{
 const a=signed('history-a'),b=signed('history-b',key(),a),v=makeBoardProof(board([a.cap,b.cap]).bytes,origins([a.cap,b.cap]));
 const descriptor=inspectCreation({kind:'board',bytes:v.bytes,title:v.board.recipe.title,description:v.board.recipe.description,filename:'parent.json',license:'CC0-1.0',rightsConfirmed:true});
 const parent=makeSignedBoardPublication(signEnvelope(key(),'publish.creation',{postType:'publish',descriptor}),v.bytes),recipe=structuredClone(v.board.recipe);recipe.widgets.pop();recipe.widgets[0].rect.x=100;
 const child=makeBoardProof(createPortableBoard(recipe).bytes,[{slotId:id(1),capsule:a.cap.bytes}]),remix=makeSignedBoardRemix(parent.bytes,child.bytes),read=inspectBoardProof(remix.bytes);
 assert.deepEqual(read.signedSource.bytes,parent.bytes);assert.deepEqual(read.child.bytes,child.bytes);assert.equal(read.rootCapsules.length,2);assert.match(boardProofReview(read),new RegExp(parent.publisher));
 const desc=inspectCreation({kind:'board',bytes:remix.bytes,title:recipe.title,description:recipe.description,filename:'child.json',previous:parent.creationId,license:'CC0-1.0',rightsConfirmed:true});
 const signedChild=makeSignedBoardPublication(signEnvelope(key(),'publish.creation',{postType:'publish',descriptor:desc}),remix.bytes);assert.deepEqual(inspectBoardProof(signedChild.bytes).signedSource.bytes,parent.bytes);
 assert.throws(()=>makeSignedBoardRemix(signedChild.bytes,child.bytes),/arrangement unchanged/);
 const x=JSON.parse(remix.bytes);x.sourceProof.signature='0'.repeat(128);assert.throws(()=>inspectBoardProof(enc(x)));
 recipe.widgets[0].id=id(3);const wrong=makeBoardProof(createPortableBoard(recipe).bytes,[{slotId:id(3),capsule:a.cap.bytes}]);assert.throws(()=>makeSignedBoardRemix(parent.bytes,wrong.bytes),/source slot/);
});
test('signed board source admission is private, actor-scoped and durable; independently reviewed local child publishes and new recipient keeps exact history',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'signed-board-history-'))),social=join(root,'local-social'),store=join(root,'app-store'),phase=join(root,'phase3-tools'),work=join(root,'workspace');
 for(const p of [social,store,phase,work])await mkdir(p,{mode:0o700});
 const a=signed('lineage-a'),b=signed('lineage-b',key(),a),v=makeBoardProof(board([a.cap,b.cap]).bytes,origins([a.cap,b.cap]));
 const descriptor=inspectCreation({kind:'board',bytes:v.bytes,title:v.board.recipe.title,description:v.board.recipe.description,filename:'source.json',license:'CC0-1.0',rightsConfirmed:true});
 const prior=makeSignedBoardPublication(signEnvelope(key(),'publish.creation',{postType:'publish',descriptor}),v.bytes),source=join(root,'source.json');await writeFile(source,prior.bytes,{mode:0o600});
 const h=await createWorkspaceHost(phase,{workspaceRoot:work,appStoreRoot:store}),r=await createWorkspaceHost(join(root,'recipient'),{workspaceRoot:join(root,'recipient-work'),appStoreRoot:join(root,'recipient-store')});let s=await createNativeLocalService(social,store);
 t.after(async()=>{await s.close();await h.close();await r.close();await rm(root,{recursive:true,force:true})});
 const call=(kind,extra={})=>h.perform({kind,approved:true,...extra}),apply=p=>call('canvas-board-apply',{reviewTicket:p.reviewTicket,reviewDigest:p.reviewDigest,licenseReviewed:true});
 await apply(await call('canvas-board-proof-retain-review',{path:source}));await apply(await call('canvas-board-proof-place-review',{digest:prior.digest}));
 const status=()=>call('canvas-board-status');await apply(await call('canvas-board-review',{action:'geometry',id:id(1),rect:{x:100,y:80,w:180,h:120},expectedRevision:(await status()).boardRevision}));
 const args={ids:[id(1)],title:'Private signed arrangement child',description:'Exact source and changed layout',author:'Recipient arrangement',rightsConfirmed:true};
 await assert.rejects(call('canvas-board-proof-export-review',args),/unsigned arrangement downgrade held/);
 const p=await call('canvas-board-proof-remix-review',{...args,sourceDigest:prior.digest,expectedRevision:(await status()).boardRevision}),out=await apply(p),child=inspectBoardProof(await readFile(out.exportPath));
 assert.deepEqual(child.signedSource.bytes,prior.bytes);assert.equal(child.placements.length,1);assert.equal(out.canvasExport,undefined);
 const ok=async x=>{const z=await s.perform(x);assert.equal(z.ok,true,z.text);return z},no=async x=>assert.equal((await s.perform(x)).ok,false),prep=action=>ok({command:'prepare',action}),commit=p=>ok({command:'confirm',token:p.token,digest:p.digest,approved:true}),reject=p=>no({command:'confirm',token:p.token,digest:p.digest,approved:true});
 const passphrase='Synthetic signed board history QA';await ok({command:'unlock',passphrase,create:true,approved:true});const reg=await commit(await prep({command:'register',type:'external-human'})),actor=reg.data.selected;
 const action={command:'creation-publish',path:out.exportPath,title:child.board.recipe.title,description:child.board.recipe.description,filename:basename(out.exportPath),version:'1.0.0',kind:'board',postType:'publish',previous:prior.creationId,license:'CC0-1.0',rightsConfirmed:true,selectedBoardDigest:child.digest};
 await no({command:'prepare',action});const admit={command:'creation-board-admit',path:out.exportPath,selectedBoardDigest:child.digest,licenseReviewed:true};
 let q=await prep(admit);assert.equal(q.data.selectedLocalActor,actor);assert.equal(q.data.priorArrangementPublisher,prior.publisher);await ok({command:'cancel'});await reject(q);
 q=await prep(admit);await writeFile(out.exportPath,'tampered',{mode:0o600});await reject(q);await writeFile(out.exportPath,child.bytes,{mode:0o600});
 await commit(await prep(admit));assert.equal((await ok({command:'feed'})).data.items.length,0);await no({command:'prepare',action:admit});
 // Reopen encrypted durable state; admission for one key is not another's.
 await s.close();s=await createNativeLocalService(social,store);await ok({command:'unlock',passphrase,create:false,approved:true});await ok({command:'select',actor,approved:true});
 const selection=(await ok({command:'board-publication-selection',path:out.exportPath})).data;assert.equal(selection.sourceAdmitted,true);assert.equal(selection.sourceCreationId,prior.creationId);
 const other=(await commit(await prep({command:'register',type:'external-human'}))).data.selected;assert.notEqual(other,actor);await no({command:'prepare',action});await ok({command:'select',actor,approved:true});
 const review=await prep(action);assert.equal(review.data.verifiedAncestry.priorArrangementPublisher,prior.publisher);
 const result=await commit(review);await reject(review);const cid=result.data.creationId;assert.equal((await ok({command:'feed'})).data.items.length,1);
 const exported=await commit(await prep({command:'creation-capsule-export',creationId:cid,licenseReviewed:true})),cap=inspectBoardProof(await readFile(exported.data.exportPath));assert.equal(cap.publisher,actor);assert.deepEqual(cap.signedSource.bytes,prior.bytes);
 const receive=(kind,extra={})=>r.perform({kind,approved:true,...extra}),approve=p=>receive('canvas-board-apply',{reviewTicket:p.reviewTicket,reviewDigest:p.reviewDigest,licenseReviewed:true});
 await approve(await receive('canvas-board-proof-retain-review',{path:exported.data.exportPath}));assert.equal((await receive('canvas-board-status')).boardItems.length,0);const placed=await approve(await receive('canvas-board-proof-place-review',{digest:cap.digest}));assert.equal(placed.boardItems.length,1);
 assert.deepEqual(await readFile(join(root,'recipient','retained-board-'+cap.digest+'.json')),cap.bytes);for(const x of [a.cap,b.cap])assert.deepEqual(await readFile(join(root,'recipient','signed-creation-'+x.digest+'.json')),x.bytes);
});

test('flat compact arrangement history reconstructs all prior signatures and legacy bytes, deduplicates original proofs and refuses bounded depth, reordered/tampered history, removed-slot reappearance',()=>{
 const a=signed('compact-a'),b=signed('compact-b',key(),a),root=makeBoardProof(board([a.cap,b.cap]).bytes,origins([a.cap,b.cap])),legacyRecipe=structuredClone(root.board.recipe);legacyRecipe.widgets[0].rect.x=100;
 const legacyChild=makeBoardProof(createPortableBoard(legacyRecipe).bytes,origins([a.cap,b.cap])),legacy=makeBoardRemix(root.bytes,legacyChild.bytes);
 function publish(v){const d=inspectCreation({kind:'board',bytes:v.bytes,title:v.board.recipe.title,description:v.board.recipe.description,filename:'board.json',previous:v.signedSource?.creationId??null,license:'CC0-1.0',rightsConfirmed:true});return makeSignedBoardPublication(signEnvelope(key(),'publish.creation',{postType:'publish',descriptor:d}),v.bytes)}
 const original=publish(legacy),published=[original];let previous=original;
 for(let n=1;n<=MAX_PRIOR_ARRANGEMENTS;n++){
  const recipe=structuredClone(previous.board.recipe);recipe.widgets[0].rect.x+=10;if(n===2)recipe.widgets.pop();
  const exactChild=makeBoardProof(createPortableBoard(recipe).bytes,recipe.widgets.map(w=>({slotId:w.id,capsule:[a.cap,b.cap].find(c=>c.widgetDigest===w.digest).bytes})));
  const next=makeSignedBoardRemix(previous.bytes,exactChild.bytes);const cap=publish(next),restored=inspectBoardProof(cap.bytes),history=signedArrangementHistory(restored);
  assert.equal(history.length,n+1);assert.deepEqual(history.map(x=>x.bytes),[...published,cap].map(x=>x.bytes));assert.equal(restored.rootCapsules.length,2);
  if(n>=2){const raw=JSON.parse(next.bytes);assert.equal(raw.format,COMPACT_HISTORY_FORMAT);assert.equal(raw.base.root.nodes.length,2);assert.equal(raw.history.length,n-1);assert.match(boardProofReview(restored),/SIGNED ARRANGEMENT HISTORY/);assert.match(boardProofReview(restored),new RegExp(original.publisher));
   const invalid=fn=>{const x=structuredClone(raw);fn(x);assert.throws(()=>inspectBoardProof(enc(x)))};
   invalid(x=>x.history[0].proof.signature='0'.repeat(128));invalid(x=>x.history[0].board=x.board);invalid(x=>x.history.push(x.history[0]));invalid(x=>x.base.childBoard=null);
   if(n>=3)invalid(x=>x.history.reverse());
  }
  published.push(cap);previous=cap;
 }
 const finalRecipe=structuredClone(previous.board.recipe);finalRecipe.widgets[0].rect.x+=10;
 assert.throws(()=>makeSignedBoardRemix(previous.bytes,makeBoardProof(createPortableBoard(finalRecipe).bytes,[{slotId:id(1),capsule:a.cap.bytes}]).bytes),/bounded/);
 const earlier=published[2],reappear=structuredClone(root.board.recipe);reappear.widgets[0].rect.x+=15;assert.throws(()=>makeSignedBoardRemix(earlier.bytes,makeBoardProof(createPortableBoard(reappear).bytes,origins([a.cap,b.cap])).bytes),/source slot/);
});

test('actual local compact third-publisher history admitted privately and published separately, retains both prior signatures in independent recipient',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'compact-board-host-'))),social=join(root,'local-social'),store=join(root,'app-store'),phase=join(root,'phase3-tools'),work=join(root,'workspace');
 for(const p of [social,store,phase,work])await mkdir(p,{mode:0o700});
 const a=signed('flat-host-a'),b=signed('flat-host-b',key(),a),base=makeBoardProof(board([a.cap,b.cap]).bytes,origins([a.cap,b.cap]));
 const publish=v=>makeSignedBoardPublication(signEnvelope(key(),'publish.creation',{postType:'publish',descriptor:inspectCreation({kind:'board',bytes:v.bytes,title:v.board.recipe.title,description:v.board.recipe.description,filename:'prior.json',previous:v.signedSource?.creationId??null,license:'CC0-1.0',rightsConfirmed:true})}),v.bytes);
 const first=publish(base),recipe=structuredClone(base.board.recipe);recipe.widgets[0].rect.x=100;const second=publish(makeSignedBoardRemix(first.bytes,makeBoardProof(createPortableBoard(recipe).bytes,origins([a.cap,b.cap])).bytes));
 const selected=join(root,'received.json');await writeFile(selected,second.bytes,{mode:0o600});
 const h=await createWorkspaceHost(phase,{workspaceRoot:work,appStoreRoot:store}),r=await createWorkspaceHost(join(root,'recipient'),{workspaceRoot:join(root,'recipient-work'),appStoreRoot:join(root,'recipient-store')}),s=await createNativeLocalService(social,store);
 t.after(async()=>{await s.close();await h.close();await r.close();await rm(root,{recursive:true,force:true})});
 const call=(kind,extra={})=>h.perform({kind,approved:true,...extra}),apply=p=>call('canvas-board-apply',{reviewTicket:p.reviewTicket,reviewDigest:p.reviewDigest,licenseReviewed:true});
 await apply(await call('canvas-board-proof-retain-review',{path:selected}));await apply(await call('canvas-board-proof-place-review',{digest:second.digest}));
 const status=()=>call('canvas-board-status');await apply(await call('canvas-board-review',{action:'geometry',id:id(1),rect:{x:125,y:80,w:180,h:120},expectedRevision:(await status()).boardRevision}));
 const args={ids:[id(1),id(2)],title:'Third arrangement',description:'Both signed ancestors',author:'Third claim',rightsConfirmed:true};
 await assert.rejects(call('canvas-board-proof-export-review',args),/unsigned arrangement downgrade held/);
 const out=await apply(await call('canvas-board-proof-remix-review',{...args,sourceDigest:second.digest,expectedRevision:(await status()).boardRevision})),child=inspectBoardProof(await readFile(out.exportPath));
 assert.equal(child.compactHistory,true);assert.deepEqual(child.source.bytes,second.bytes);assert.deepEqual(child.source.source.bytes,first.bytes);
 const ok=async x=>{const z=await s.perform(x);assert.equal(z.ok,true,z.text);return z},no=async x=>assert.equal((await s.perform(x)).ok,false),prep=action=>ok({command:'prepare',action}),commit=p=>ok({command:'confirm',token:p.token,digest:p.digest,approved:true});
 await ok({command:'unlock',passphrase:'Synthetic compact board third publisher',create:true,approved:true});const actor=(await commit(await prep({command:'register',type:'external-human'}))).data.selected;
 const action={command:'creation-publish',path:out.exportPath,title:child.board.recipe.title,description:child.board.recipe.description,filename:basename(out.exportPath),version:'1.0.0',kind:'board',postType:'publish',previous:second.creationId,license:'CC0-1.0',rightsConfirmed:true,selectedBoardDigest:child.digest};
 await no({command:'prepare',action});await commit(await prep({command:'creation-board-admit',path:out.exportPath,selectedBoardDigest:child.digest,licenseReviewed:true}));assert.equal((await ok({command:'feed'})).data.items.length,0);
 const review=await prep(action);assert.match(review.data.verifiedAncestry.exactProofReview,new RegExp(first.publisher));assert.match(review.data.verifiedAncestry.exactProofReview,new RegExp(second.publisher));
 const result=await commit(review),saved=await commit(await prep({command:'creation-capsule-export',creationId:result.data.creationId,licenseReviewed:true})),third=inspectBoardProof(await readFile(saved.data.exportPath));
 assert.equal(third.publisher,actor);assert.deepEqual(signedArrangementHistory(third).slice(0,2).map(p=>p.bytes),[first.bytes,second.bytes]);assert.equal((await ok({command:'feed'})).data.items.length,1);
 const receive=(kind,extra={})=>r.perform({kind,approved:true,...extra}),approve=p=>receive('canvas-board-apply',{reviewTicket:p.reviewTicket,reviewDigest:p.reviewDigest,licenseReviewed:true});
 await approve(await receive('canvas-board-proof-retain-review',{path:saved.data.exportPath}));assert.equal((await receive('canvas-board-status')).boardItems.length,0);
 const placed=await approve(await receive('canvas-board-proof-place-review',{digest:third.digest}));assert.equal(placed.boardItems[0].rect.x,125);assert.deepEqual(await readFile(join(root,'recipient','retained-board-'+third.digest+'.json')),third.bytes);
 for(const x of [a.cap,b.cap])assert.deepEqual(await readFile(join(root,'recipient','signed-creation-'+x.digest+'.json')),x.bytes);
});

test('added slots require exact explicit origin selection, deduplicate shared creator nodes, preserve prior signatures and forbid historical slot reuse or unrelated nodes',()=>{
 const a=signed('added-a'),b=signed('added-b',key(),a),c=signed('added-c',key(),a),d=signed('added-d'),base=makeBoardProof(board([a.cap,b.cap]).bytes,origins([a.cap,b.cap]));
 const publish=v=>makeSignedBoardPublication(signEnvelope(key(),'publish.creation',{postType:'publish',descriptor:inspectCreation({kind:'board',bytes:v.bytes,title:v.board.recipe.title,description:v.board.recipe.description,filename:'board.json',previous:v.signedSource?.creationId??null,license:'CC0-1.0',rightsConfirmed:true})}),v.bytes);
 const prior=publish(base),child=makeBoardProof(board([a.cap,b.cap,c.cap]).bytes,origins([a.cap,b.cap,c.cap])),selection=addedBoardOrigins(prior,child);
 assert.equal(selection.length,1);assert.throws(()=>makeSignedBoardRemix(prior.bytes,child.bytes),/origin selection/);
 assert.throws(()=>makeSignedBoardRemix(prior.bytes,child.bytes,[{...selection[0],creationId:d.cap.creationId}]),/origin selection/);
 const v=makeSignedBoardRemix(prior.bytes,child.bytes,selection),read=inspectBoardProof(v.bytes),raw=JSON.parse(v.bytes);assert.equal(raw.format,ADDED_HISTORY_FORMAT);assert.equal(raw.nodes.length,1);assert.equal(read.historyProofCount,3);assert.deepEqual(read.signedSource.bytes,prior.bytes);assert.deepEqual(read.rootCapsules.map(x=>x.digest).sort(),[a.cap.digest,b.cap.digest,c.cap.digest].sort());
 const invalid=fn=>{const x=structuredClone(raw);fn(x);assert.throws(()=>inspectBoardProof(enc(x)))};
 invalid(x=>x.added=[]);invalid(x=>x.added[0].capsuleDigest='0'.repeat(64));invalid(x=>x.nodes.pop());invalid(x=>x.nodes[0].proof.signature='0'.repeat(128));invalid(x=>{const n=JSON.parse(d.cap.bytes);x.nodes.push({creationId:d.cap.creationId,proof:n.proof,artifactBase64:n.artifactBase64});x.nodes.sort((a,b)=>a.creationId.localeCompare(b.creationId))});
 const first=publish(v),recipe=structuredClone(child.board.recipe);recipe.widgets.pop();const removal=makeBoardProof(createPortableBoard(recipe).bytes,origins([a.cap,b.cap])),second=publish(makeSignedBoardRemix(first.bytes,removal.bytes));
 assert.deepEqual(signedArrangementHistory(inspectBoardProof(second.bytes)).map(x=>x.bytes),[prior.bytes,first.bytes,second.bytes]);assert.equal(second.rootCapsules.length,3);
 assert.throws(()=>makeSignedBoardRemix(second.bytes,child.bytes,addedBoardOrigins(second,child)),/removed source slot/);
 // Same exact origin may be explicitly reused in a NEW slot; no second node.
 const reuse=structuredClone(removal.board.recipe);reuse.widgets.push({...reuse.widgets[0],id:id(4),rect:{x:480,y:80,w:180,h:120}});
 const reused=makeBoardProof(createPortableBoard(reuse).bytes,[...origins([a.cap,b.cap]),{slotId:id(4),capsule:a.cap.bytes}]),third=makeSignedBoardRemix(second.bytes,reused.bytes,addedBoardOrigins(second,reused));
 assert.equal(JSON.parse(third.bytes).nodes.length,1);assert.equal(inspectBoardProof(third.bytes).historyProofCount,3);
});
test('actual host requires selected exact added proof before review and local publisher/recipient preserve it with signed source',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'board-added-host-'))),phase=join(root,'phase3-tools'),work=join(root,'workspace'),store=join(root,'app-store'),social=join(root,'local-social');
 for(const p of [phase,work,store,social])await mkdir(p,{mode:0o700});
 const a=signed('added-host-a'),b=signed('added-host-b',key(),a),base=makeBoardProof(board([a.cap]).bytes,origins([a.cap]));
 const prior=makeSignedBoardPublication(signEnvelope(key(),'publish.creation',{postType:'publish',descriptor:inspectCreation({kind:'board',bytes:base.bytes,title:base.board.recipe.title,description:base.board.recipe.description,filename:'source.json',license:'CC0-1.0',rightsConfirmed:true})}),base.bytes),selected=join(root,'source.json'),newFile=join(root,'new.json');await writeFile(selected,prior.bytes,{mode:0o600});await writeFile(newFile,b.cap.bytes,{mode:0o600});
 const h=await createWorkspaceHost(phase,{workspaceRoot:work,appStoreRoot:store}),r=await createWorkspaceHost(join(root,'recipient'),{workspaceRoot:join(root,'recipient-work'),appStoreRoot:join(root,'recipient-store')}),s=await createNativeLocalService(social,store);
 t.after(async()=>{await s.close();await h.close();await r.close();await rm(root,{recursive:true,force:true})});
 const call=(kind,extra={})=>h.perform({kind,approved:true,...extra}),apply=p=>call('canvas-board-apply',{reviewTicket:p.reviewTicket,reviewDigest:p.reviewDigest,licenseReviewed:true});
 await apply(await call('canvas-board-proof-retain-review',{path:selected}));await apply(await call('canvas-board-proof-place-review',{digest:prior.digest}));
 const keep=await call('canvas-stage-signed-creation',{path:newFile});await call('canvas-keep',{reviewTicket:keep.reviewTicket,reviewDigest:keep.reviewDigest,licenseReviewed:true});
 await apply(await call('canvas-board-review',{action:'add',appId:inspectPackage(b.portable.recipe.widget).manifest.id}));
 const status=()=>call('canvas-board-status'),snapshot=await status(),req={ids:snapshot.boardItems.map(w=>w.id),sourceDigest:prior.digest,expectedRevision:snapshot.boardRevision},args={...req,title:'Added origin board',description:'New tool with exact signed origin',author:'Local arrangement',rightsConfirmed:true};
 const choice=await call('canvas-board-proof-remix-origins',req);assert.equal(choice.addedOrigins.length,1);assert.equal(choice.addedOrigins[0].creationId,b.cap.creationId);
 const addedOrigins=choice.addedOrigins.map(({title,publisher,...x})=>x);
 await assert.rejects(call('canvas-board-proof-remix-review',args),/origin selection/);await assert.rejects(call('canvas-board-proof-remix-review',{...args,addedOrigins:[{...addedOrigins[0],capsuleDigest:'0'.repeat(64)}]}),/origin selection/);
 let p=await call('canvas-board-proof-remix-review',{...args,addedOrigins});await call('canvas-board-cancel');await assert.rejects(apply(p));p=await call('canvas-board-proof-remix-review',{...args,addedOrigins});const path=join(phase,'signed-creation-'+b.cap.digest+'.json');await writeFile(path,'forged',{mode:0o600});await assert.rejects(apply(p));await writeFile(path,b.cap.bytes,{mode:0o600});
 p=await call('canvas-board-proof-remix-review',{...args,addedOrigins});const out=await apply(p),child=inspectBoardProof(await readFile(out.exportPath));assert.equal(child.extendedHistory,true);assert.deepEqual(child.source.bytes,prior.bytes);assert.equal(child.historyProofCount,2);
 const ok=async x=>{const z=await s.perform(x);assert.equal(z.ok,true,z.text);return z},prep=action=>ok({command:'prepare',action}),commit=p=>ok({command:'confirm',token:p.token,digest:p.digest,approved:true});
 await ok({command:'unlock',passphrase:'Synthetic added origin publisher QA',create:true,approved:true});const actor=(await commit(await prep({command:'register',type:'external-human'}))).data.selected;
 await commit(await prep({command:'creation-board-admit',path:out.exportPath,selectedBoardDigest:child.digest,licenseReviewed:true}));assert.equal((await ok({command:'feed'})).data.items.length,0);
 const action={command:'creation-publish',path:out.exportPath,title:child.board.recipe.title,description:child.board.recipe.description,filename:basename(out.exportPath),version:'1.0.0',kind:'board',postType:'publish',previous:prior.creationId,license:'CC0-1.0',rightsConfirmed:true,selectedBoardDigest:child.digest},result=await commit(await prep(action));
 const saved=await commit(await prep({command:'creation-capsule-export',creationId:result.data.creationId,licenseReviewed:true})),cap=inspectBoardProof(await readFile(saved.data.exportPath));assert.equal(cap.publisher,actor);assert.deepEqual(cap.signedSource.bytes,prior.bytes);
 const receive=(kind,extra={})=>r.perform({kind,approved:true,...extra}),approve=p=>receive('canvas-board-apply',{reviewTicket:p.reviewTicket,reviewDigest:p.reviewDigest,licenseReviewed:true});
 await approve(await receive('canvas-board-proof-retain-review',{path:saved.data.exportPath}));assert.equal((await receive('canvas-board-status')).boardItems.length,0);
 const placed=await approve(await receive('canvas-board-proof-place-review',{digest:cap.digest}));assert.equal(placed.boardItems.length,2);
 for(const x of [a.cap,b.cap])assert.deepEqual(await readFile(join(root,'recipient','signed-creation-'+x.digest+'.json')),x.bytes);
});
