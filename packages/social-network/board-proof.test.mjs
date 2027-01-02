import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {mkdtemp,realpath,writeFile,readFile,rm,stat,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {canonical,signEnvelope,recordId} from './core.mjs';
import {makeCreationCapsule,makeCreationChainCapsule} from './creation-capsule.mjs';
import {makeBoardProof,inspectBoardProof,boardProofReview,MAX_BOARD_PROOF} from './board-transfer.mjs';
import {createPortableLayout,remixPortableLayout} from '../app-framework/portable-layout.mjs';
import {createPortableBoard} from '../app-framework/portable-board.mjs';
import {makePackage,inspectPackage} from '../app-framework/protocol.mjs';
import {inspectCreation} from './creation-artifact.mjs';
import {createWorkspaceHost} from '../phase3-host/host.mjs';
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
 const preview=src.slice(src.indexOf('@objc private func previewVerifiedBoard()'),src.indexOf('@objc private func stageSignedRemix()'));
 assert.match(preview,/request\(\["kind":"publication-board-proof-preview","path":url.path\]\)/);
 assert.doesNotMatch(preview,/canvas-board-apply|canvas-keep|publish|install\(/);
});
