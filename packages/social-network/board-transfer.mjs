// Inert all-signed board transfer. The layout/arrangement has an unsigned local
// claim, NOT a signed board publication. Each placed widget is attributed by
// independently verified original literal Publish proofs.
import {canonical,recordId,verifyEnvelope,MAX_RECORD_BYTES} from './core.mjs';
import {validateCreationDescriptor} from './creation-artifact.mjs';
import {inspectPortableBoard} from '../app-framework/portable-board.mjs';
import {sha256,inspectPackage} from '../app-framework/protocol.mjs';
import {inspectCreationCapsule,makeCreationCapsule,makeCreationChainCapsule,capsuleNodes,MAX_CAPSULE_ARTIFACT,MAX_ANCESTORS} from './creation-capsule.mjs';
export const BOARD_PROOF_FORMAT='paradise.board-proof.v1',MAX_BOARD_PROOF=MAX_RECORD_BYTES,MAX_BOARD_NODES=16;
export const BOARD_REMIX_FORMAT='paradise.board-remix.v1',SIGNED_BOARD_FORMAT='paradise.signed-board.v1',SIGNED_REMIX_FORMAT='paradise.signed-board-remix.v1',COMPACT_HISTORY_FORMAT='paradise.signed-board-history.v2',ADDED_HISTORY_FORMAT='paradise.signed-board-history.v3',MAX_PRIOR_ARRANGEMENTS=4;
const check=(ok,m='invalid verified board proof')=>{if(!ok)throw Error(m)};
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const H=/^[a-f0-9]{64}$/,S=/^[a-f0-9]{32}$/;
const decoder=new TextDecoder('utf8',{fatal:true,ignoreBOM:true});
const enc=v=>canonical(v)+'\n';
function boardRecipe(raw){
 check(typeof raw==='string'&&Buffer.byteLength(raw)<=32*1024,'board recipe cap');
 const b=inspectPortableBoard(raw);check(b.recipe.format==='paradise.layout.v3','explicit spatial board geometry required');
 check(!b.recipe.provenance?.parents.length,'unsigned inherited board ancestry cannot be verified');
 return b;
}
function node(proof,artifact){return {creationId:recordId(proof),proof,artifactBase64:artifact.toString('base64')}}
function decodeNode(n){
 check(exact(n,['creationId','proof','artifactBase64'])&&typeof n.creationId==='string'&&H.test(n.creationId)&&typeof n.artifactBase64==='string'&&n.artifactBase64.length<=Math.ceil(MAX_CAPSULE_ARTIFACT/3)*4,'closed board proof node');
 const artifact=Buffer.from(n.artifactBase64,'base64');check(artifact.length>0&&artifact.toString('base64')===n.artifactBase64&&recordId(n.proof)===n.creationId,'exact signed node required');return {proof:n.proof,artifact};
}
// Reconstruct the original canonical v1/v2 capsule for a particular root,
// including every signed previous edge. Never treat unrelated nodes as proof.
function resolveRoot(root,nodes,used){
 const chain=[],seen=new Set();let id=root;
 while(id!==null){
  check(typeof id==='string'&&H.test(id)&&nodes.has(id)&&!seen.has(id)&&chain.length<=MAX_ANCESTORS,'unknown, cyclic or excessive board ancestry');
  seen.add(id);used.add(id);const n=nodes.get(id);chain.push(n);id=n.proof.payload?.descriptor?.previous;
 }
 const [first,...rest]=chain;
 return rest.length?makeCreationChainCapsule(first.proof,first.artifact,rest):makeCreationCapsule(first.proof,first.artifact);
}
function verify(value){
 check(exact(value,['format','board','placements','nodes'])&&value.format===BOARD_PROOF_FORMAT&&Array.isArray(value.placements)&&Array.isArray(value.nodes)&&value.nodes.length>0&&value.nodes.length<=MAX_BOARD_NODES,'closed board proof schema');
 const board=boardRecipe(value.board);check(value.placements.length===board.recipe.widgets.length,'every board placement requires a proof');
 const nodes=new Map();let last='';
 for(const n of value.nodes){const decoded=decodeNode(n);check(n.creationId>last,'duplicate or unsorted proof node');nodes.set(n.creationId,decoded);last=n.creationId}
 const used=new Set(),placements=[],cache=new Map();
 last='';
 for(const x of value.placements){
  check(exact(x,['slotId','widgetDigest','creationId'])&&typeof x.slotId==='string'&&S.test(x.slotId)&&x.slotId>last&&typeof x.widgetDigest==='string'&&H.test(x.widgetDigest)&&typeof x.creationId==='string'&&H.test(x.creationId),'closed unique placement proof');
  const w=board.recipe.widgets.find(w=>w.id===x.slotId);check(w&&w.digest===x.widgetDigest,'unknown or changed placement');
  let cap=cache.get(x.creationId);if(!cap){cap=resolveRoot(x.creationId,nodes,used);cache.set(x.creationId,cap)}
  check(cap.widgetDigest===w.digest&&cap.descriptor.license==='CC0-1.0'&&canonical(cap.portable.recipe.widget)===canonical(w.widget),'signed origin differs from exact placed widget');
  placements.push({...x,title:cap.descriptor.title,publisherKeyFingerprint:cap.publisher,artifactDigest:cap.descriptor.digest,capsuleDigest:cap.digest,ancestors:cap.ancestry??[]});
  last=x.slotId;
 }
 check(used.size===nodes.size,'unrelated proof node');
 const allOrigins=new Map();
 for(const cap of cache.values()){
  for(const item of [{creationId:cap.creationId,widgetDigest:cap.widgetDigest},...(cap.ancestry??[])]){
   if(!allOrigins.has(item.widgetDigest))allOrigins.set(item.widgetDigest,new Set());
   allOrigins.get(item.widgetDigest).add(item.creationId);
  }
 }
 check(placements.every(p=>allOrigins.get(p.widgetDigest)?.size===1),'ambiguous signed widget origin');
 const bytes=Buffer.from(enc(value));check(bytes.length<=MAX_BOARD_PROOF,'board proof cap');
 return {bytes,digest:sha256(bytes),board,placements,proofCount:nodes.size,rootCapsules:[...cache.values()].sort((a,b)=>a.creationId.localeCompare(b.creationId))};
}
export function makeBoardProof(boardBytes,origins){
 const board=boardRecipe(boardBytes);check(Array.isArray(origins)&&origins.length===board.recipe.widgets.length,'one verified origin per placement required');
 const nodes=new Map(),placements=[];
 for(const x of origins){
  check(exact(x,['slotId','capsule'])&&typeof x.slotId==='string'&&S.test(x.slotId),'closed board origin');
  const cap=inspectCreationCapsule(x.capsule);placements.push({slotId:x.slotId,widgetDigest:cap.widgetDigest,creationId:cap.creationId});
  for(const n of capsuleNodes(cap)){const r=node(n.proof,n.artifact),old=nodes.get(r.creationId);check(!old||enc(old)===enc(r),'conflicting signed node');nodes.set(r.creationId,r);check(nodes.size<=MAX_BOARD_NODES,'board node cap')}
 }
 return verify({format:BOARD_PROOF_FORMAT,board:board.bytes,placements:placements.sort((a,b)=>a.slotId.localeCompare(b.slotId)),nodes:[...nodes.values()].sort((a,b)=>a.creationId.localeCompare(b.creationId))});
}
// A bounded, independently verified arrangement claim, not a board signature.
function changedArrangement(source,child,allowAdded=false){
 check(!child.source&&!child.publication,'nested child arrangement is not supported');
 const src=new Map(source.placements.map(p=>[p.slotId,p])),historical=new Set();for(let p=source;p;p=p.source)for(const x of p.placements)historical.add(x.slotId);
 for(const p of child.placements){
  const old=src.get(p.slotId);
  if(!old){check(allowAdded&&!historical.has(p.slotId),'unknown or removed source slot; new origin required');continue}
  check(old.widgetDigest===p.widgetDigest&&old.creationId===p.creationId&&old.capsuleDigest===p.capsuleDigest,'remix placement must preserve exact source slot and signed origin');
 }
 const before=source.board.recipe.widgets,after=child.board.recipe.widgets;
 check(after.length<before.length||after.some(w=>{const old=before.find(x=>x.id===w.id);return !old||old.size!==w.size||canonical(old.rect)!==canonical(w.rect)}),'arrangement unchanged');
}
function remix(source,child){
 check(!source.source&&!source.publication,'only one exact unsigned arrangement source is supported');changedArrangement(source,child);
 const bytes=Buffer.from(enc({format:BOARD_REMIX_FORMAT,source:source.bytes.toString(),child:child.bytes.toString()}));
 check(bytes.length<=MAX_BOARD_PROOF,'board remix proof cap');
 return {...child,bytes,digest:sha256(bytes),source,child,rootCapsules:[...new Map([...source.rootCapsules,...child.rootCapsules].map(c=>[c.digest,c])).values()]};
}
export function makeBoardRemix(sourceBytes,childBytes){return remix(inspectBoardProof(sourceBytes),inspectBoardProof(childBytes))}
// One signed prior arrangement with an independently reconstructed child.
// Source transfer is encoded as its canonical object, avoiding nested base64.
function signedRemix(source,child){
 check(source.publication&&!source.transfer.signedSource,'one signed arrangement ancestor is supported');
 changedArrangement(source,child);
 const bytes=Buffer.from(enc({format:SIGNED_REMIX_FORMAT,sourceProof:source.publication,sourceTransfer:JSON.parse(source.transfer.bytes),board:child.board.bytes}));
 check(bytes.length<=MAX_BOARD_PROOF,'signed arrangement history cap');
 return {...child,bytes,digest:sha256(bytes),source,signedSource:source,child,rootCapsules:[...new Map([...source.rootCapsules,...child.rootCapsules].map(c=>[c.digest,c])).values()]};
}
// Flat history: retain one original literal-proof set and each exact signed
// publisher envelope plus its arrangement recipe. Legacy v1 bytes are
// reconstructed deterministically; never accept a recursive untrusted source.
export function signedArrangementHistory(source){
 const rows=[],ids=new Set(),artifacts=new Set();let current=source;
 while(current?.publication){
  check(rows.length<=MAX_PRIOR_ARRANGEMENTS&&!ids.has(current.creationId)&&!artifacts.has(current.descriptor.digest),'cyclic or excessive signed arrangement history');
  ids.add(current.creationId);artifacts.add(current.descriptor.digest);rows.unshift(current);current=current.transfer.signedSource;
 }
 return rows;
}
export function isBoardRemixSource(source){return !!source?.publication&&signedArrangementHistory(source).length<=MAX_PRIOR_ARRANGEMENTS}
function compactRemix(source,child){
 check(isBoardRemixSource(source)&&source.transfer.signedSource,'bounded multi-generation signed arrangement source required');
 changedArrangement(source,child);
 const [base,...prior]=signedArrangementHistory(source);
 const original=base.transfer.source??base.transfer;
 const value={format:COMPACT_HISTORY_FORMAT,base:{proof:base.publication,root:JSON.parse(original.bytes),childBoard:base.transfer.source?base.board.bytes:null},history:prior.map(p=>({format:JSON.parse(p.transfer.bytes).format,proof:p.publication,board:p.board.bytes})),board:child.board.bytes};
 const bytes=Buffer.from(enc(value));check(bytes.length<=MAX_BOARD_PROOF,'compact signed arrangement history cap');
 return {...child,bytes,digest:sha256(bytes),source,signedSource:source,child,compactHistory:true,rootCapsules:[...new Map([...source.rootCapsules,...child.rootCapsules].map(c=>[c.digest,c])).values()]};
}
export function addedBoardOrigins(source,child){
 const known=new Set(source.placements.map(p=>p.slotId));
 return child.placements.filter(p=>!known.has(p.slotId)).map(p=>({slotId:p.slotId,widgetDigest:p.widgetDigest,creationId:p.creationId,capsuleDigest:p.capsuleDigest}));
}
function unionNodes(capsules){
 const nodes=new Map(),origins=new Map();
 for(const cap of capsules){
  for(const item of [{creationId:cap.creationId,widgetDigest:cap.widgetDigest},...(cap.ancestry??[])]){
   const old=origins.get(item.widgetDigest);check(!old||old===item.creationId,'ambiguous signed origin across arrangement history');origins.set(item.widgetDigest,item.creationId);
  }
  for(const n of capsuleNodes(cap)){const r=node(n.proof,n.artifact),old=nodes.get(r.creationId);check(!old||enc(old)===enc(r),'conflicting exact historical node');nodes.set(r.creationId,r);check(nodes.size<=MAX_BOARD_NODES,'historical proof node cap')}
 }
 return nodes;
}
function extendedRemix(source,child){
 check(isBoardRemixSource(source),'bounded signed arrangement source required');
 changedArrangement(source,child,true);
 const [base,...prior]=signedArrangementHistory(source),original=base.transfer.source??base.transfer,added=addedBoardOrigins(source,child);
 check(added.length>0||source.transfer.extendedHistory,'added-slot history requires an explicit new origin');
 const rootCapsules=[...new Map([...source.rootCapsules,...child.rootCapsules].map(c=>[c.digest,c])).values()],union=unionNodes(rootCapsules),baseNodes=unionNodes(original.rootCapsules);
 const history=prior.map(p=>({format:JSON.parse(p.transfer.bytes).format,proof:p.publication,board:p.board.bytes,...(p.transfer.extendedHistory?{added:p.transfer.addedOrigins}:{})}));
 const value={format:ADDED_HISTORY_FORMAT,base:{proof:base.publication,root:JSON.parse(original.bytes),childBoard:base.transfer.source?base.board.bytes:null},history,board:child.board.bytes,added,nodes:[...union.values()].filter(n=>!baseNodes.has(n.creationId)).sort((a,b)=>a.creationId.localeCompare(b.creationId))};
 const bytes=Buffer.from(enc(value));check(bytes.length<=MAX_BOARD_PROOF,'added-slot history cap');
 return {...child,bytes,digest:sha256(bytes),source,signedSource:source,child,compactHistory:true,extendedHistory:true,addedOrigins:added,historyProofCount:union.size,rootCapsules};
}
export function makeSignedBoardRemix(sourceBytes,childBytes,approvedAdded){
 const source=inspectBoardProof(sourceBytes),child=inspectBoardProof(childBytes),added=addedBoardOrigins(source,child);
 check(added.length===0?approvedAdded===undefined||Array.isArray(approvedAdded)&&approvedAdded.length===0:canonical(approvedAdded??null)===canonical(added),'explicit exact source slot origin selection required for added slot');
 if(added.length||source.transfer?.extendedHistory)return extendedRemix(source,child);
 return source.transfer?.signedSource?compactRemix(source,child):signedRemix(source,child);
}
function reconstructChild(source,boardBytes){
 const b=boardRecipe(boardBytes);
 const origins=b.recipe.widgets.map(w=>{const p=source.placements.find(x=>x.slotId===w.id),cap=source.rootCapsules.find(c=>c.digest===p?.capsuleDigest);check(p&&cap&&p.widgetDigest===w.digest,'unknown or changed signed source slot');return {slotId:w.id,capsule:cap.bytes}});
 return makeBoardProof(b.bytes,origins);
}
// Signed arrangement publisher is independent of the original tool creators.
const artifactChunks=b=>b.toString('base64').match(/.{1,16384}/g);
export function boardPublicationCapacity(proof,artifact){return Buffer.from(enc({format:SIGNED_BOARD_FORMAT,proof,artifactChunks:artifactChunks(artifact)}))}
export function boardDescriptorPreview(v){return {kind:v.signedSource?'signed-board-remix':'verified-board',widgetCount:v.placements.length,proofCount:v.proofCount,arrangementDigest:v.board.digest,sourceDigest:v.source?.digest??null,...(v.signedSource?{sourceCreationId:v.signedSource.creationId}:{})}}
function verifiedPublication(proof,transfer){
 const e=verifyEnvelope(proof);
 check(e.kind==='publish.creation'&&exact(e.payload,['postType','descriptor'])&&e.payload.postType==='publish'&&e.payload.descriptor.kind==='board','signed board publication required');
 const descriptor=validateCreationDescriptor(e.payload.descriptor);
 check(descriptor.digest===transfer.digest&&descriptor.size===transfer.bytes.length&&descriptor.title===transfer.board.recipe.title&&descriptor.description===transfer.board.recipe.description&&descriptor.previous===(transfer.signedSource?.creationId??null)&&canonical(descriptor.preview)===canonical(boardDescriptorPreview(transfer)),'signed arrangement descriptor mismatch');
 const bytes=boardPublicationCapacity(e,transfer.bytes);
 check(bytes.length<=MAX_BOARD_PROOF,'signed board capsule cap');
 const result={...transfer,bytes,digest:sha256(bytes),transfer,publication:e,descriptor,creationId:recordId(e),publisher:e.actor};signedArrangementHistory(result);return result;
}
export function makeSignedBoardPublication(proof,artifact){return verifiedPublication(proof,unsignedBoardTransfer(artifact))}
function reconstructExtendedChild(source,boardBytes,added,nodes){
 const b=boardRecipe(boardBytes);check(Array.isArray(added)&&added.length<=4,'bounded added slot origins required');
 const known=new Map(source.placements.map(p=>[p.slotId,p])),newSlots=b.recipe.widgets.filter(w=>!known.has(w.id));
 check(newSlots.length===added.length,'every added slot requires exactly one origin');
 let last='';for(const p of added){check(exact(p,['slotId','widgetDigest','creationId','capsuleDigest'])&&typeof p.slotId==='string'&&S.test(p.slotId)&&p.slotId>last&&H.test(p.widgetDigest)&&H.test(p.creationId)&&H.test(p.capsuleDigest)&&newSlots.some(w=>w.id===p.slotId&&w.digest===p.widgetDigest),'exact sorted added slot origin required');last=p.slotId}
 const origins=b.recipe.widgets.map(w=>{
  const old=known.get(w.id);
  if(old){const cap=source.rootCapsules.find(c=>c.digest===old.capsuleDigest);check(cap&&old.widgetDigest===w.digest,'changed inherited slot');return {slotId:w.id,capsule:cap.bytes}}
  const p=added.find(x=>x.slotId===w.id),cap=resolveRoot(p.creationId,nodes,new Set());check(cap.digest===p.capsuleDigest&&cap.widgetDigest===w.digest,'added creator proof differs');return {slotId:w.id,capsule:cap.bytes};
 });
 const child=makeBoardProof(b.bytes,origins);check(canonical(addedBoardOrigins(source,child))===canonical(added),'added slot proof mismatch');return child;
}
function inspectExtended(v){
 check(exact(v,['format','base','history','board','added','nodes'])&&exact(v.base,['proof','root','childBoard'])&&v.base.root?.format===BOARD_PROOF_FORMAT&&Array.isArray(v.history)&&v.history.length<MAX_PRIOR_ARRANGEMENTS&&Array.isArray(v.nodes)&&v.nodes.length<=MAX_BOARD_NODES,'closed bounded added-slot history');
 const root=verify(v.base.root),nodes=new Map(v.base.root.nodes.map(n=>[n.creationId,decodeNode(n)]));let last='';
 for(const n of v.nodes){const decoded=decodeNode(n);check(n.creationId>last&&!nodes.has(n.creationId)&&nodes.size<MAX_BOARD_NODES,'duplicate or excessive historical node');last=n.creationId;nodes.set(n.creationId,decoded)}
 const baseTransfer=v.base.childBoard===null?root:remix(root,reconstructChild(root,v.base.childBoard));
 let source=verifiedPublication(v.base.proof,baseTransfer);
 for(let i=0;i<v.history.length;i++){
  const stage=v.history[i],extended=stage?.format===ADDED_HISTORY_FORMAT;
  check(exact(stage,['format','proof','board',...(extended?['added']:[])])&&(extended||(!source.transfer.extendedHistory&&stage.format===(i===0?SIGNED_REMIX_FORMAT:COMPACT_HISTORY_FORMAT))),'ordered reconstructible extended history required');
  const child=extended?reconstructExtendedChild(source,stage.board,stage.added,nodes):reconstructChild(source,stage.board);
  source=verifiedPublication(stage.proof,extended?extendedRemix(source,child):i===0?signedRemix(source,child):compactRemix(source,child));
 }
 return extendedRemix(source,reconstructExtendedChild(source,v.board,v.added,nodes));
}
function inspectCompact(v){
 check(exact(v,['format','base','history','board'])&&exact(v.base,['proof','root','childBoard'])&&v.base.root?.format===BOARD_PROOF_FORMAT&&Array.isArray(v.history)&&v.history.length>=1&&v.history.length<MAX_PRIOR_ARRANGEMENTS,'closed bounded flat signed history required');
 const root=verify(v.base.root),baseTransfer=v.base.childBoard===null?root:remix(root,reconstructChild(root,v.base.childBoard));
 let source=verifiedPublication(v.base.proof,baseTransfer);
 for(let i=0;i<v.history.length;i++){const stage=v.history[i];check(exact(stage,['format','proof','board'])&&stage.format===(i===0?SIGNED_REMIX_FORMAT:COMPACT_HISTORY_FORMAT),'ordered reconstructible signed history required');const child=reconstructChild(source,stage.board);source=verifiedPublication(stage.proof,i===0?signedRemix(source,child):compactRemix(source,child))}
 return compactRemix(source,reconstructChild(source,v.board));
}
export function unsignedBoardTransfer(input){
 const b=Buffer.from(input);check(b.length>0&&b.length<=MAX_BOARD_PROOF,'board proof cap');
 const format=JSON.parse(decoder.decode(b))?.format;
 check(format===BOARD_PROOF_FORMAT||format===BOARD_REMIX_FORMAT||format===SIGNED_REMIX_FORMAT||format===COMPACT_HISTORY_FORMAT||format===ADDED_HISTORY_FORMAT,'unsigned verified board transfer required');
 return inspectBoardProof(b);
}
export function inspectBoardProof(input){
 check(typeof input==='string'||Buffer.isBuffer(input)||input instanceof Uint8Array,'board proof bytes required');
 const b=Buffer.from(input);check(b.length>0&&b.length<=MAX_BOARD_PROOF,'board proof cap');
 const v=JSON.parse(decoder.decode(b));let verified;
 if(v?.format===SIGNED_BOARD_FORMAT){
  check(exact(v,['format','proof','artifactChunks'])&&Array.isArray(v.artifactChunks)&&v.artifactChunks.length>=1&&v.artifactChunks.length<=6&&v.artifactChunks.every(x=>typeof x==='string'&&x.length>0&&x.length<=16384),'closed signed board publication schema');const b64=v.artifactChunks.join(''),artifact=Buffer.from(b64,'base64');check(artifact.toString('base64')===b64,'exact board artifact encoding required');verified=makeSignedBoardPublication(v.proof,artifact);
 }else if(v?.format===ADDED_HISTORY_FORMAT){verified=inspectExtended(v);
 }else if(v?.format===COMPACT_HISTORY_FORMAT){verified=inspectCompact(v);
 }else if(v?.format===SIGNED_REMIX_FORMAT){
  check(exact(v,['format','sourceProof','sourceTransfer','board'])&&[BOARD_PROOF_FORMAT,BOARD_REMIX_FORMAT].includes(v.sourceTransfer?.format),'closed one-generation signed arrangement history required');
  const source=makeSignedBoardPublication(v.sourceProof,Buffer.from(enc(v.sourceTransfer)));verified=signedRemix(source,reconstructChild(source,v.board));
 }else if(v?.format===BOARD_REMIX_FORMAT){
  check(exact(v,['format','source','child'])&&typeof v.source==='string'&&typeof v.child==='string','closed arrangement remix schema');
  // Parse only ordinary v1 proofs here: no recursive untrusted nesting.
  const plain=raw=>{const val=JSON.parse(raw),p=verify(val);check(p.bytes.toString()===raw,'canonical exact arrangement source required');return p};
  verified=remix(plain(v.source),plain(v.child));
 }else verified=verify(v);check(verified.bytes.equals(b),'canonical exact board proof required');return verified;
}
function arrangementSummary(v){
 const fields=v.placements.map(p=>{const w=v.board.recipe.widgets.find(w=>w.id===p.slotId);return p.slotId+' · '+p.title+' · '+p.creationId+' · '+p.widgetDigest+' · '+w.size+' · '+JSON.stringify(w.rect)});
 return v.board.recipe.title+'\nDescription: '+v.board.recipe.description+'\nUnsigned author claim: '+v.board.recipe.author+'\nCC0 · exact board SHA-256 '+v.board.digest+'\n'+fields.join('\n');
}
function compactReview(v){
 const prior=signedArrangementHistory(v.signedSource),base=prior[0].transfer,original=base.source??base;
 const initial=new Set(original.rootCapsules.map(c=>c.digest)),extra=v.rootCapsules.filter(c=>!initial.has(c.digest));
 const addedReview=v.extendedHistory?'\n\nADDED SLOT ORIGINS (exact original proofs)\n'+extra.map(c=>'Creation '+c.creationId+' · publisher key '+c.publisher+' · capsule '+c.digest+' · artifact '+c.descriptor.digest+' · widget '+c.widgetDigest+' · CC0\nExact literal: '+inspectPackage(c.portable.recipe.widget).manifest.title+'\n'+inspectPackage(c.portable.recipe.widget).widget.blocks.map(b=>b.text).join('\n')+'\n'+(c.ancestry??[]).map(a=>'Ancestor '+a.creationId+' · key '+a.publisherKeyFingerprint+' · artifact '+a.artifactDigest+' · widget '+a.widgetDigest+' · '+a.license).join('\n')).join('\n\n'):'';
 return 'Private multi-generation remix · '+prior.length+' prior signed arrangements; current child unsigned. Original tool creator proofs are verified once, unchanged.\nExact immediate signed source: '+v.signedSource.digest+'\nExact child transfer SHA-256: '+v.digest+'\n\nNEW ARRANGEMENT\n'+arrangementSummary(v)+'\n\nSIGNED ARRANGEMENT HISTORY (oldest first)\n'+prior.map((p,i)=>'Generation '+(i+1)+' · publisher key '+p.publisher+'\nCreation ID '+p.creationId+'\nSigned artifact SHA-256 '+p.descriptor.digest+'\nSigned capsule SHA-256 '+p.digest+'\n'+arrangementSummary(p)).join('\n\n')+'\n\nORIGINAL CREATOR PROOFS AND ORIGINAL ARRANGEMENT\n'+boardProofReview(original)+addedReview;
}
export function boardProofReview(v){
 if(v.publication)return 'Signed board publication · arrangement publisher key: '+v.publisher+'\nSigned creation ID: '+v.creationId+'\nSigned exact artifact SHA-256: '+v.descriptor.digest+'\nSigned board capsule SHA-256: '+v.digest+'\nThe publisher signs the arrangement and attribution, not the original tools or their authorship.\n\n'+boardProofReview(v.transfer);
 if(v.compactHistory)return compactReview(v);
 if(v.signedSource)return 'Private remix of signed arrangement · prior publisher key: '+v.signedSource.publisher+'\nExact prior creation ID: '+v.signedSource.creationId+'\nExact prior signed capsule: '+v.signedSource.digest+'\nExact child transfer SHA-256: '+v.digest+'\nChild arrangement remains unsigned until a separate publication approval.\n\nNEW ARRANGEMENT\n'+boardProofReview(v.child)+'\n\nPRIOR SIGNED ARRANGEMENT\n'+boardProofReview(v.signedSource);
 if(v.source)return 'Private arrangement remix · unsigned source and unsigned child. Original creator proofs remain signed.\nExact source transfer SHA-256: '+v.source.digest+'\nExact remix transfer SHA-256: '+v.digest+'\nRemoved slots: '+v.source.placements.filter(p=>!v.placements.some(q=>q.slotId===p.slotId)).map(p=>p.slotId).join(', ')+'\n\nNEW ARRANGEMENT\n'+boardProofReview(v.child)+'\n\nORIGINAL ARRANGEMENT\n'+boardProofReview(v.source);
 const lines=v.placements.map(p=>{const w=v.board.recipe.widgets.find(w=>w.id===p.slotId),widget=inspectPackage(w.widget);return p.title+' · slot '+p.slotId+'\nWidget: '+p.widgetDigest+'\nOriginal signed creation: '+p.creationId+'\nPublisher key: '+p.publisherKeyFingerprint+'\nArtifact: '+p.artifactDigest+'\nExact source capsule: '+p.capsuleDigest+'\nCC0 · '+p.ancestors.length+' ancestors\n'+'Placement: '+w.size+(w.rect?' · '+JSON.stringify(w.rect):'')+'\nExact literal: '+widget.manifest.title+'\n'+widget.widget.blocks.map(b=>b.text).join('\n')+'\n'+p.ancestors.map(a=>'Ancestor '+a.creationId+' · key '+a.publisherKeyFingerprint+' · artifact '+a.artifactDigest+' · widget '+a.widgetDigest+' · '+a.license).join('\n')});
 return 'Verified board: '+v.board.recipe.title+'\nDescription: '+v.board.recipe.description+'\nUnsigned arrangement attribution claim: '+v.board.recipe.author+'\n'+v.placements.length+' slots · '+v.proofCount+' unique signed proofs · CC0\nEvery placement verifies against the exact original signed literal bytes. Arrangement itself is not signed; a key is not verified personhood. Verification alone does not authorize placement, installation, publication, execution, network or seeding.\n\n'+lines.join('\n\n')+'\n\nExact board SHA-256: '+v.board.digest+'\nExact transfer SHA-256: '+v.digest+'\nBytes: '+v.bytes.length;
}
