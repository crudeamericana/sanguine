// Canvas transaction boundary v1. Only reviewed zero-grant literal packages.
// The display pointer is a single atomic file; installed library and canvas placement
// are intentionally separate. Private journal recovers bookkeeping, not authority.
import {open,realpath,rename,unlink,lstat,readdir,link} from "node:fs/promises";
import {constants} from "node:fs";
import {join,dirname,basename} from "node:path";
import {randomBytes,createHash} from "node:crypto";
import {canonical,inspectPackage,makePackage} from "../app-framework/protocol.mjs";
import {createTemplatePackage} from "../app-framework/design.mjs";
import {createPortableLayout,inspectPortableLayout,remixPortableLayout,canvasExportReceipt} from "../app-framework/portable-layout.mjs";
import {createCanvasBoard} from "./canvas-board.mjs";
import {inspectPortableBoard} from "../app-framework/portable-board.mjs";
import {inspectCreationCapsule,makeCreationCapsule,makeCreationChainCapsule,capsuleNodes,MAX_CAPSULE,MAX_ANCESTORS,MAX_ADMITTED_CAPSULE,REMIX_DRAFT_MARKERS,MAX_REMIX_DRAFT_MARKERS,inspectRemixDraftMarkers} from "../social-network/creation-capsule.mjs";
import {makeBoardProof,makeBoardRemix,makeSignedBoardRemix,makeSignedBoardPublication,isBoardRemixSource,inspectBoardProof,MAX_BOARD_PROOF} from "../social-network/board-transfer.mjs";
const sha=x=>createHash("sha256").update(x).digest("hex"), enc=x=>canonical(x)+"\n";
const fail=m=>{throw Error(m)};
const check=(x,m)=>{if(!x)fail(m)};
const exact=(x,keys)=>x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const literal=p=>{check(p.manifest.toolchain==="data-v1"&&p.resources.length===0&&p.bytes.source===p.bytes.artifact&&p.widget.blocks.every(b=>b.type==="text"),"only zero-grant literal canvas recipes supported");const text=p.manifest.title+"\n"+p.widget.blocks.map(b=>b.text).join("\n");check(Buffer.byteLength(text)<=1024&&text.trim()&&!/[\u0000-\u0008\u000b-\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text),"canvas text exceeds bound or contains unsafe display controls");return text};
function snap(text){return {text,digest:sha(enc({text}))}}
function checkedSnapshot(x){check(exact(x,["text","digest"])&&(x.text===null||typeof x.text==="string"&&Buffer.byteLength(x.text)<=1024&&x.text.trim())&&x.digest===snap(x.text).digest,"invalid canvas snapshot");return x}
async function privateRead(path,max,missing=false){
 let fd;try{fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)}catch(e){if(missing&&e.code==="ENOENT")return null;throw e}
 try{const s=await fd.stat();check(s.isFile()&&s.nlink===1&&(s.mode&0o077)===0&&s.uid===process.getuid?.()&&s.size>0&&s.size<=max&&await realpath(path)===path,"invalid private canvas file");const bytes=Buffer.alloc(s.size);let n=0;while(n<bytes.length){const r=await fd.read(bytes,n,bytes.length-n,n);check(r.bytesRead>0,"canvas file truncated");n+=r.bytesRead}const a=await fd.stat(),at=await lstat(path);check(a.size===s.size&&a.mtimeMs===s.mtimeMs&&a.ctimeMs===s.ctimeMs&&a.dev===s.dev&&a.ino===s.ino&&a.nlink===1&&a.mode===s.mode&&a.uid===s.uid&&at.dev===s.dev&&at.ino===s.ino,"canvas file changed");return new TextDecoder("utf-8",{fatal:true}).decode(bytes)}finally{await fd.close()}
}
async function syncDir(root){const fd=await open(root,constants.O_RDONLY|constants.O_DIRECTORY);try{await fd.sync()}finally{await fd.close()}}
async function atomic(root,path,text,max,expected=undefined){
 const before=await privateRead(path,max,true);check(expected===undefined||before===expected,'canvas changed before placement');
 const tmp=join(root,".canvas-"+randomBytes(16).toString("hex"));
 try{const fd=await open(tmp,"wx",0o600);try{await fd.writeFile(text);await fd.sync()}finally{await fd.close()}check(await privateRead(path,max,true)===before,'canvas changed before atomic write');await rename(tmp,path);await syncDir(root)}finally{await unlink(tmp).catch(e=>{if(e.code!=="ENOENT")throw e})}
}
export function createCanvasEditor({root,workspace,store,readSelected,now=Date.now}){
 const originIndex=join(root,"signed-origin-index.json");const journal=join(root,"canvas-history.json");const projection=workspace&&join(workspace,"selected-widget.txt");const arrangement=workspace&&join(workspace,"shared-arrangement.txt");
 let pending=null,candidate=null;
 // The append-only receipt index is separate from the AppStore schema. Missing
 // proof never converts a previously indexed signed widget to an unsigned one.
 const hex=/^[a-f0-9]{64}$/, receiptName=/^signed-creation-([a-f0-9]{64})\.json$/;
 const INDEX_CAP=512*1024;
 const baseRecord=r=>({capsuleDigest:r.capsuleDigest,widgetDigest:r.widgetDigest,creationId:r.creationId,publisherKeyFingerprint:r.publisherKeyFingerprint});
 const indexRecord=c=>({capsuleDigest:c.digest,widgetDigest:c.widgetDigest,creationId:c.creationId,publisherKeyFingerprint:c.publisher,ancestors:c.ancestry??[]});
 const containsWidget=(r,digest)=>r.widgetDigest===digest||r.ancestors?.some(a=>a.widgetDigest===digest);
 const validAncestor=a=>exact(a,["creationId","publisherKeyFingerprint","artifactDigest","widgetDigest","license"])&&[a.creationId,a.publisherKeyFingerprint,a.artifactDigest,a.widgetDigest].every(x=>typeof x==="string"&&hex.test(x))&&a.license==="CC0-1.0";
 async function scanOrigins(write=false){
  const raw=await privateRead(originIndex,INDEX_CAP,true),records=new Map();
  if(raw!==null){
   const v=JSON.parse(raw);
   check(exact(v,["format","records"])&&["paradise.signed-origins.v1","paradise.signed-origins.v2"].includes(v.format)&&Array.isArray(v.records)&&v.records.length<=128&&raw===enc(v),"invalid signed origin index");
   let previous="";
   const legacy=v.format==="paradise.signed-origins.v1";
   for(const r of v.records){
    check(exact(r,["capsuleDigest","widgetDigest","creationId","publisherKeyFingerprint",...(legacy?[]:["ancestors"])])&&Object.values(baseRecord(r)).every(x=>typeof x==="string"&&hex.test(x))&&r.capsuleDigest>previous,"invalid signed origin record");
    if(!legacy)check(Array.isArray(r.ancestors)&&r.ancestors.length<=MAX_ANCESTORS&&r.ancestors.every(validAncestor)&&new Set([r.creationId,...r.ancestors.map(a=>a.creationId)]).size===r.ancestors.length+1,"invalid indexed ancestry");
    records.set(r.capsuleDigest,r);previous=r.capsuleDigest
   }
  }
  const names=(await readdir(root)).filter(n=>receiptName.test(n)).sort();
  check(names.length<=128,"signed origin receipt quota");
  const verified=new Set();let unsafe=false,bytes=0;
  for(const n of names){
   try{
    const id=receiptName.exec(n)[1],raw=await privateRead(join(root,n),MAX_CAPSULE);
    bytes+=Buffer.byteLength(raw);check(bytes<=8*1024*1024,"signed proof quota");
    const c=inspectCreationCapsule(raw),r=indexRecord(c);check(c.digest===id,"signed proof filename mismatch");
    if(records.has(id)){const old=records.get(id);check(enc(old)===enc(Object.hasOwn(old,"ancestors")?r:baseRecord(r)),"signed proof index mismatch")}
    records.set(id,r);
    verified.add(id);
   }catch{unsafe=true}
  }
  check(records.size<=128,"signed origin index quota");
  const values=[...records.values()].sort((a,b)=>a.capsuleDigest.localeCompare(b.capsuleDigest));
  const held=unsafe||values.some(r=>!verified.has(r.capsuleDigest));
  if(write&&!held&&values.length){const next=enc({format:"paradise.signed-origins.v2",records:values});check(Buffer.byteLength(next)<=INDEX_CAP,"signed origin index cap");if(next!==raw)await atomic(root,originIndex,next,INDEX_CAP,raw)}
  return {values,verified,held};
 }
 async function safeOrigins(){try{return await scanOrigins()}catch{return {values:[],verified:new Set(),held:true}}}
 async function initializeProvenance(){try{await scanOrigins(true)}catch{/* retain existing files; exports fail closed */}}
 const draftMarkerPath=join(root,REMIX_DRAFT_MARKERS);
 async function draftMarkers(){
  const raw=await privateRead(draftMarkerPath,MAX_REMIX_DRAFT_MARKERS,true);
  const records=inspectRemixDraftMarkers(raw),origins=await safeOrigins();check(!origins.held,"Signed provenance unavailable; export held until original proof is restored.");
  for(const r of records)check(origins.values.some(o=>o.capsuleDigest===r.parentCapsuleDigest&&o.creationId===r.parentCreationId),"signed remix source proof unavailable");
  return {records,raw,origins};
 }
 async function guardUnsignedExport(digests,remix=null){
  const {records,origins:s}=await draftMarkers();
  check(!s.values.some(r=>digests.some(d=>containsWidget(r,d))),"Signed recipient ancestry cannot be preserved in this unsigned export. Use Remix signed file or share the original signed capsule.");
  check(!records.some(r=>digests.includes(r.widgetDigest)&&(!remix||r.parentCreationId!==remix.creationId||r.parentCapsuleDigest!==remix.digest)),"Signed remix child must retain its exact admitted parent; unsigned export held.");
 }
 async function guardDraftInstall(digests){const raw=await privateRead(draftMarkerPath,MAX_REMIX_DRAFT_MARKERS,true),records=inspectRemixDraftMarkers(raw);check(!records.some(r=>digests.includes(r.widgetDigest)),"known signed remix child requires signed publication and reviewed transfer before install")}
 async function rememberRemix(digest,cap){
  const {records,raw}=await draftMarkers();const r={widgetDigest:digest,parentCreationId:cap.creationId,parentCapsuleDigest:cap.digest},old=records.find(x=>x.widgetDigest===digest);
  if(old){check(enc(old)===enc(r),"conflicting signed remix source");return}
  check(records.length<128,"signed remix marker quota");
  const next=enc({format:"paradise.signed-remix-drafts.v1",records:[...records,r].sort((a,b)=>a.widgetDigest.localeCompare(b.widgetDigest))});
  check(Buffer.byteLength(next)<=MAX_REMIX_DRAFT_MARKERS,"signed remix marker cap");await atomic(root,draftMarkerPath,next,MAX_REMIX_DRAFT_MARKERS,raw)
 }

 async function enrichLibrary(items){
  const s=await safeOrigins();
  return items.map(item=>{
   const rows=s.values.filter(r=>containsWidget(r,item.digest));
   return s.held||rows.length?{...item,signedProvenance:{status:s.held?"held":"verified",count:rows.length}}:item
  })
 }
 async function signedOriginDetails(digest){
  const s=await safeOrigins(),rows=s.values.filter(r=>containsWidget(r,digest));
  if(s.held)return {text:"Signed provenance unavailable. A retained proof or its private index is missing or invalid; export held until restored. No identity or rights inferred.",status:"held",count:rows.length};
  if(!rows.length)return {text:"No retained signed origin for this exact installed version. This does not establish authorship.",status:"none",count:0};
  const base=r=>"Publisher key fingerprint: "+r.publisherKeyFingerprint+"\nSigned creation ID: "+r.creationId+"\nExact capsule SHA-256: "+r.capsuleDigest;
  const lineage=r=>r.ancestors?.length?"\nVerified ancestors (immediate to original):\n"+r.ancestors.map(a=>"Publisher key: "+a.publisherKeyFingerprint+"\nCreation ID: "+a.creationId+"\nArtifact: "+a.artifactDigest+"\nWidget: "+a.widgetDigest+" · "+a.license+(a.widgetDigest===digest?" · matches selected widget":"")).join("\n"):"";
  const all=rows.map(r=>base(r)+(r.widgetDigest===digest?"":"\nSelected version is a verified ancestor in this capsule.")+lineage(r)).join("\n\n");
  const detail=Buffer.byteLength(all)<=34000?all:rows.map(r=>base(r)+"\nVerified ancestor count: "+(r.ancestors?.length??0)).join("\n\n")+"\nFull chain detail exceeds this panel; explicitly reopen the retained signed files to review complete ancestry.";
  return {text:"Verified signed origins · "+rows.length+" retained proof"+(rows.length===1?"":"s")+"\nExact widget SHA-256: "+digest+"\nSignature identifies a public key, not verified personhood or independent rights. Original signed files remain local. Use Remix signed file and separately admit the parent in Community; unsigned export is held.\n\n"+detail,status:"verified",count:rows.length};
 }
 // Resolve each slot independently from the verified owner-private index.
 // A digest may occur in several retained capsules, but only one exact
 // signed creation ID may attribute a slot; never silently choose a signer.
 async function buildVerifiedBoard(portable){
  const {records,origins}=await draftMarkers(),capsules=new Map(),result=[];
  for(const widget of portable.recipe.widgets){
   check(!records.some(r=>r.widgetDigest===widget.digest),"Reviewed remix draft is not a transferable signed board origin.");
   const choices=new Map();
   for(const r of origins.values.filter(r=>containsWidget(r,widget.digest))){
    let cap=capsules.get(r.capsuleDigest);
    if(!cap){cap=inspectCreationCapsule(await privateRead(join(root,"signed-creation-"+r.capsuleDigest+".json"),MAX_CAPSULE));check(cap.digest===r.capsuleDigest,"Retained signed origin changed");capsules.set(r.capsuleDigest,cap)}
    const nodes=capsuleNodes(cap),matches=[cap.widgetDigest,...(cap.ancestry??[]).map(a=>a.widgetDigest)];
    for(let i=0;i<nodes.length;i++){
     if(matches[i]!==widget.digest)continue;
     const n=nodes[i],suffix=nodes.slice(i+1),source=suffix.length?makeCreationChainCapsule(n.proof,n.artifact,suffix):makeCreationCapsule(n.proof,n.artifact);
     check(source.widgetDigest===widget.digest,"Signed index widget mismatch");
     const old=choices.get(source.creationId);check(!old||old.digest===source.digest,"Conflicting exact signed origin");choices.set(source.creationId,source);
    }
   }
   check(choices.size===1,choices.size?"Ambiguous signed widget origin; explicit origin selection is not supported yet.":"Missing verified signed origin for a board widget.");
   result.push({slotId:widget.id,capsule:[...choices.values()][0].bytes});
  }
  return makeBoardProof(portable.bytes,result);
 }
 // Provenance-first retained transfer, never a placement or social import.
 const retainedName=/^retained-board-([a-f0-9]{64})\.json$/,RETAINED_CAP=32;
 async function retainedPath(digest){check(typeof digest==="string"&&hex.test(digest),"exact retained board digest required");return join(root,"retained-board-"+digest+".json")}
 async function rebuildRetained(v){
  if(v.publication){const rebuilt=await rebuildRetained(v.transfer);check(rebuilt.digest===v.transfer.digest,'signed arrangement artifact changed');return makeSignedBoardPublication(v.publication,rebuilt.bytes)}
  const child=await buildVerifiedBoard(v.board);
  if(v.signedSource){const source=await rebuildRetained(v.signedSource);check(source.digest===v.signedSource.digest,'signed source changed');return makeSignedBoardRemix(source.bytes,child.bytes,v.addedOrigins)}
  if(!v.source)return child;
  const source=await buildVerifiedBoard(v.source.board);
  check(source.digest===v.source.digest,"retained arrangement source changed");
  return makeBoardRemix(source.bytes,child.bytes);
 }
 async function readRetainedBoard(digest){
  const v=inspectBoardProof(await privateRead(await retainedPath(digest),MAX_BOARD_PROOF));check(v.digest===digest,"retained board changed");
  const rebuilt=await rebuildRetained(v);check(rebuilt.digest===v.digest,"retained board provenance changed");return v
 }
 async function preflightRetention(v){
  const {records,origins}=await draftMarkers();
  const placements=x=>[...x.placements,...(x.source?placements(x.source):[])];
  for(const p of placements(v)){
   check(!records.some(r=>r.widgetDigest===p.widgetDigest),"Reviewed remix draft conflicts with retained board origin.");
   for(const r of origins.values){
    if(r.widgetDigest===p.widgetDigest)check(r.creationId===p.creationId,"Existing signed creator conflict; board retention held.");
    for(const a of r.ancestors??[])if(a.widgetDigest===p.widgetDigest)check(a.creationId===p.creationId,"Existing signed ancestor conflict; board retention held.");
   }
  }
  const names=(await readdir(root)).filter(n=>retainedName.test(n));
  check(names.length<=RETAINED_CAP&&(names.includes("retained-board-"+v.digest+".json")||names.length<RETAINED_CAP),"retained board quota");
  const receipts=(await readdir(root)).filter(n=>receiptName.test(n)),newCaps=v.rootCapsules.filter(c=>!receipts.includes("signed-creation-"+c.digest+".json"));
  let used=0;for(const n of receipts){const s=await lstat(join(root,n));check(s.isFile()&&s.nlink===1&&s.uid===process.getuid?.()&&(s.mode&0o077)===0,"unsafe receipt file");used+=s.size}
  check(receipts.length+newCaps.length<=128&&used+newCaps.reduce((n,c)=>n+c.bytes.length,0)<=8*1024*1024,"signed receipt quota");
  const old=await privateRead(await retainedPath(v.digest),MAX_BOARD_PROOF,true);check(old===null||old===v.bytes.toString(),"retained board collision");
 }
 async function retainVerifiedBoard(v){
  await preflightRetention(v);
  // Existing receipt path is idempotent. If interrupted, orphan valid original
  // proofs are safe and scanned at startup; no tool or board was installed.
  for(const cap of v.rootCapsules)await keepSignedProof(cap);
  const rebuilt=await rebuildRetained(v);check(rebuilt.digest===v.digest,"retained board provenance differs");
  const dest=await retainedPath(v.digest),old=await privateRead(dest,MAX_BOARD_PROOF,true);
  if(old!==null){check(old===v.bytes.toString(),"retained board collision");return dest}
  const tmp=join(root,".retained-board-"+randomBytes(16).toString("hex"));
  try{const fd=await open(tmp,"wx",0o600);try{await fd.writeFile(v.bytes);await fd.sync()}finally{await fd.close()}await link(tmp,dest);await unlink(tmp);await syncDir(root)}finally{await unlink(tmp).catch(e=>{if(e.code!=="ENOENT")throw e})}
  return dest
 }
 async function retainedBoards(){
  const names=(await readdir(root)).filter(n=>retainedName.test(n)).sort();check(names.length<=RETAINED_CAP,"retained board quota");
  const result=[];for(const n of names){const digest=retainedName.exec(n)[1];const v=await readRetainedBoard(digest);result.push({digest,title:v.board.recipe.title,slots:v.placements.length,...(v.source||v.publication?{arrangementRemix:true}:{}),...(isBoardRemixSource(v)?{signedSource:true}:{})})}
  return result
 }
 async function guardSignedArrangement(slots,source=null){const inherited=isBoardRemixSource(source)?new Set(source.placements.map(p=>p.slotId)):new Set();for(const item of await retainedBoards()){const v=await readRetainedBoard(item.digest);if(v.publication||v.signedSource)check(!v.placements.some(p=>slots.some(s=>s.id===p.slotId&&s.digest===p.widgetDigest&&!inherited.has(s.id))),'Retained signed arrangement requires attributed remix; unsigned arrangement downgrade held; multi-source slot held.')}}
 async function exportBoard(bytes,digest,verified=false){
  const entries=(await readdir(root)).filter(x=>/^(?:board|verified-board)-[a-f0-9]{64}-[a-f0-9]{12}\.json$/.test(x));let used=0;
  for(const name of entries){const st=await lstat(join(root,name));check(st.isFile()&&st.nlink===1&&st.uid===process.getuid?.()&&(st.mode&0o077)===0,"unsafe board export");used+=st.size}
  check(entries.length<128&&used+Buffer.byteLength(bytes)<=16*1024*1024,"board export quota");
  const dest=join(root,(verified?"verified-board-":"board-")+digest+"-"+randomBytes(6).toString("hex")+".json"),tmp=join(root,".board-"+randomBytes(16).toString("hex"));
  try{const fd=await open(tmp,"wx",0o600);try{await fd.writeFile(bytes);await fd.sync()}finally{await fd.close()}await link(tmp,dest);await unlink(tmp);await syncDir(root)}finally{await unlink(tmp).catch(e=>{if(e.code!=="ENOENT")throw e})}return dest
 }
 const board=createCanvasBoard({root,workspace,store,privateRead,atomic,readSelected,exportPrivate:exportBoard,buildVerifiedBoard,preflightRetention,retainVerifiedBoard,readRetainedBoard,guardSignedArrangement,guardUnsignedExport,guardDraftInstall,now,remove:async(dir,path,expected)=>{check(await privateRead(path,5000,true)===expected,"board changed before removal");await unlink(path);await syncDir(dir)}});
 const reply=(text,rest={})=>({ok:true,text,count:0,...rest});
 const current=async()=>{check(projection,"workspace unavailable");return snap(await privateRead(projection,1024,true))};
 async function history(){
  const raw=await privateRead(journal,8192,true);if(raw===null)return null;
  const j=JSON.parse(raw);check(raw===enc(j)&&exact(j,["format","status","before","after","previous"])&&j.format==="paradise.canvas-history.v1"&&["pending","committed"].includes(j.status),"invalid private canvas history");
  checkedSnapshot(j.before);checkedSnapshot(j.after);if(j.previous!==null)checkedSnapshot(j.previous);return j;
 }
 async function record(j){await atomic(root,journal,enc(j),8192)}
 async function prior(){
  let j=await history(),c=await current();
  if(j?.status==="pending"){
   // The exact before/after snapshots disambiguate crash after rename.
   if(c.digest===j.after.digest){j={...j,status:"committed",previous:null};await record(j)}
   else if(c.digest===j.before.digest){if(j.previous!==null){j={format:j.format,status:"committed",before:j.previous,after:j.before,previous:null};await record(j)}else return {c,j:null}}
   else fail("canvas changed during incomplete transaction; prior version held");
  }
  return {c,j:j?.after.digest===c.digest?j:null}
 }
 async function switchView(before,after){
  checkedSnapshot(before);checkedSnapshot(after);
  check((await current()).digest===before.digest,"canvas changed; review again");
  if(before.digest===after.digest)return false;
  const old=await history();const previous=old?.status==="committed"&&old.after.digest===before.digest?old.before:null;
  const j={format:"paradise.canvas-history.v1",status:"pending",before,after,previous};
  await record(j);
  check((await current()).digest===before.digest,"canvas changed before placement");
  if(after.text===null){await unlink(projection);await syncDir(workspace)}
  else await atomic(workspace,projection,after.text,1024,before.text);
  await record({...j,status:"committed",previous:null});return true;
 }
 function review(kind,data,text){
  check(Buffer.byteLength(text)<=10500,"complete review does not fit");
  const ticket=randomBytes(16).toString("hex"), digest=sha(enc({format:"paradise.canvas-review.v1",kind,data}));
  const issued=now();check(Number.isSafeInteger(issued)&&issued>=0&&issued<=Number.MAX_SAFE_INTEGER-120000,'invalid review clock');pending={kind,data,ticket,digest,issued,expires:issued+120000};
  return reply(text+"\nExact review: "+digest,{reviewTicket:ticket,reviewDigest:digest});
 }
 function consume(m,kind){
  const p=pending;pending=null;const t=now();
  check(p&&p.kind===kind&&Number.isSafeInteger(t)&&t>=p.issued&&p.expires>=t&&m.reviewTicket===p.ticket&&m.reviewDigest===p.digest&&m.licenseReviewed===true,"fresh exact canvas review required");return p.data
 }
 function summary(p){return p?("Candidate: "+p.manifest.title+" · "+p.manifest.id+"@"+p.manifest.version+"\nLicense: "+p.manifest.license+"\nSource: "+p.manifest.source.sha256+"\nArtifact: "+p.manifest.artifact.sha256+"\nManifest: "+p.digest+"\nRequired dependencies, permissions and network: none\nSize: "+Buffer.byteLength(enc(p.bytes))+" bytes\nNew literal content:\n"+literal(p)):"No widget included; current widget stays unchanged."}
 async function stage(bytes,portable=null,source="scratch",signed=null,remixProof=null,remixEdited=false){
  const p=bytes?inspectPackage(bytes):null;if(p)literal(p);
  const {c}=await prior();
  const data={before:c,bytes:p?.bytes??null,portable:portable?.bytes?.toString()??null,source,...(signed?{signedCapsule:signed.bytes.toString()}: {}),...(remixProof?{remixCapsule:remixProof.bytes.toString(),remixEdited}: {})};
  const layout=portable?"\nPortable title: "+portable.recipe.title+"\nDescription: "+portable.recipe.description+"\nLicense: "+portable.recipe.license+"\nUnsigned attribution: "+portable.recipe.provenance.author+"\nParents: "+enc(portable.recipe.provenance.parents)+"\nShared arrangement: "+enc(portable.recipe.layout)+"Theme and arrangement are not applied automatically.": "";
  const signedAncestry=signed?.ancestry?.length?"Verified signed ancestors (immediate to original): "+signed.ancestry.length+"\n"+signed.ancestry.map(a=>"Publisher key: "+a.publisherKeyFingerprint+"\nCreation ID: "+a.creationId+"\nArtifact: "+a.artifactDigest+"\nWidget: "+a.widgetDigest+" · "+a.license).join("\n")+"\n":"";
  const signedDetails=signed?"Verified signed creation file · Ed25519 signature valid; identity is a public key, not verified personhood.\nPublisher fingerprint: "+signed.publisher+"\nSigned creation ID: "+signed.creationId+"\nSigned artifact digest: "+signed.descriptor.digest+"\nCapsule digest: "+signed.digest+"\nSigned title: "+signed.descriptor.title+"\nSigned description: "+signed.descriptor.description+"\nSigned license: "+signed.descriptor.license+"\n"+signedAncestry+"Save only after review. Original signed proof(s) retained, no graph import, execution, network, or automatic placement.\n":"";
  const result=review("promote",data,signedDetails+"Preview only. Your Canvas hasn't changed.\nCurrent canvas:\n"+(c.text??"(default canvas)")+"\n"+summary(p)+layout);candidate={p,portable,source,remixProof,remixEdited};return {...result,candidateHasWidget:!!p,...(signed?{signedAncestorCount:signed.ancestry?.length??0}: {})}
 }
 async function keepSignedProof(signed){
  const file=join(root,"signed-creation-"+signed.digest+".json");
  const old=await privateRead(file,MAX_CAPSULE,true);
  if(old!==null){check(old===signed.bytes.toString(),"signed receipt collision");const index=await scanOrigins(true);check(!index.held&&index.verified.has(signed.digest),"signed origin index held");return file}
  const existing=(await readdir(root)).filter(x=>/^signed-creation-[a-f0-9]{64}\.json$/.test(x));let used=0;
  for(const n of existing){const s=await lstat(join(root,n));check(s.isFile()&&s.nlink===1&&s.uid===process.getuid?.()&&(s.mode&0o077)===0,"unsafe receipt file");used+=s.size}
  check(existing.length<128&&used+signed.bytes.length<=8*1024*1024,"signed receipt quota");
  const tmp=join(root,".signed-creation-"+randomBytes(16).toString("hex"));
  try{const fd=await open(tmp,"wx",0o600);try{await fd.writeFile(signed.bytes);await fd.sync()}finally{await fd.close()}await link(tmp,file);await unlink(tmp);await syncDir(root)}finally{await unlink(tmp).catch(e=>{if(e.code!=="ENOENT")throw e})}
  const index=await scanOrigins(true);check(!index.held&&index.verified.has(signed.digest),"signed origin index held");return file
 }
 async function perform(m){
  if(m.kind.startsWith("canvas-board-")){
   pending=null;candidate=null;const {approved,...request}=m;const r=await board.perform(request);
   // The spatial board and original selected literal are different reviewed
   // display modes. Show the original inert literal when no board is active;
   // never migrate or place it as a new spatial object just by opening Canvas.
   if(r.boardActive===false&&workspace){
    try{
     const selected=await privateRead(projection,1024,true),legacy=selected??await privateRead(join(workspace,"approved-widget.txt"),1024,true);
     if(legacy!==null){
      check(legacy.trim()&&!/[\u0000-\u0008\u000b-\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(legacy),"invalid original display literal");
      return {...r,boardLegacyText:legacy};
     }
    }catch{return {...r,boardLegacyHeld:true}}
   }
   return r
  }
  board.cancel();
  switch(m.kind){
   case "canvas-status":{const {c,j}=await prior();return reply("Canvas: "+(c.text===null?"default":"selected")+"; "+(j?"previous view available":"no previous view available")+".",{currentDigest:c.digest,previousAvailable:!!j})}
   case "canvas-cancel":pending=null;candidate=null;return reply("Draft discarded. Your Canvas hasn't changed.")
   case "canvas-stage":{
    pending=null;candidate=null;check(typeof m.text==="string"&&Buffer.byteLength(m.text)<=900,"literal draft exceeds bound");
    return stage(makePackage({id:m.id,version:m.version,title:m.title,license:m.license??"UNLICENSED",blocks:[{type:"text",text:m.text}]}))
   }
   case "canvas-stage-template":pending=null;candidate=null;return stage(createTemplatePackage(m.templateId,{id:m.id,version:m.version??"1.0.0",license:m.license??"UNLICENSED",...(m.title===undefined?{}:{title:m.title}),...(m.values===undefined?{}:{values:m.values})}),null,"starter");
   case "canvas-stage-agent":{
    pending=null;candidate=null;const raw=await readSelected(m.path,32768),d=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)),p=inspectPackage(d.bytes);
    check(d.digest===p.digest&&d.installed===false&&d.published===false&&p.manifest.license==="UNLICENSED","private agent draft required");return stage(p.bytes,null,"agent")
   }
   case "canvas-stage-remix":{
    pending=null;candidate=null;check(workspace,"workspace unavailable");
    const social=join(dirname(workspace),"local-social"),exports=join(social,"creation-exports"),handoff=join(social,"approved-remix.json");
    for(const d of [social,exports]){const st=await lstat(d);check(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid?.()&&(st.mode&0o077)===0&&await realpath(d)===d,"private remix directory required")}
    const raw=await privateRead(handoff,8192,true);check(raw!==null,"no reviewed shared draft");
    const h=JSON.parse(raw),t=now();
    check(raw===enc(h)&&exact(h,["format","path","digest","parent","actor","issuedAt","expiresAt"])&&h.format==="paradise.canvas-remix-handoff.v1"&&[h.digest,h.parent,h.actor].every(x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x))&&Number.isSafeInteger(t)&&Number.isSafeInteger(h.issuedAt)&&Number.isSafeInteger(h.expiresAt)&&t>=h.issuedAt&&t<=h.expiresAt&&h.expiresAt-h.issuedAt<=120000,"expired or invalid shared draft");
    check(typeof h.path==="string"&&dirname(h.path)===exports&&/^[a-f0-9]{16}-[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(basename(h.path)),"invalid remix path");
    const bytes=await privateRead(h.path,128*1024);
    check(sha(bytes)===h.digest,"reviewed shared draft changed");
    let portable,boardRecipe=null;try{portable=inspectPortableLayout(bytes)}catch{boardRecipe=inspectPortableBoard(bytes)}
    const result=boardRecipe?board.stageRemix(boardRecipe,h.parent):await stage(portable.recipe.widget,portable,"community:"+h.parent);
    check(await privateRead(handoff,8192,true)===raw,"shared draft handoff changed");
    await unlink(handoff);await syncDir(social);
    if(boardRecipe)return result;
    return {...result,text:"From Community · signed source "+h.parent+"\n"+result.text,draftTitle:portable.recipe.widget?inspectPackage(portable.recipe.widget).manifest.title:null,draftText:portable.recipe.widget?inspectPackage(portable.recipe.widget).widget.blocks.map(x=>x.text).join("\n"):null};
   }
   case "canvas-edit-remix":{
    check(candidate?.portable&&(candidate.source.startsWith("community:")||candidate.source.startsWith("signed-remix:")),"open a shared draft before editing");
    const original=candidate.portable,source=candidate.source,remixProof=candidate.remixProof;pending=null;
    check(typeof m.text==="string"&&Buffer.byteLength(m.text)<=900&&m.license==="CC0-1.0","owned CC0 remix edits required");
    return stage(makePackage({id:m.id,version:m.version,title:m.title,license:m.license,blocks:[{type:"text",text:m.text}]}),original,source,null,remixProof,!!remixProof);
   }
   case "canvas-stage-signed-remix":{
    pending=null;candidate=null;check(exact(m,["kind","approved","path"]),"explicit signed remix file selection required");
    const signed=inspectCreationCapsule(await readSelected(m.path,MAX_ADMITTED_CAPSULE));check((signed.ancestry?.length??0)<MAX_ANCESTORS,"parent chain cannot accept another generation");
    const p=inspectPackage(signed.portable.recipe.widget),r=await stage(p.bytes,signed.portable,"signed-remix:"+signed.creationId,null,signed,false);
    return {...r,text:"Private signed remix source · "+signed.creationId+"\nVerified publisher key: "+signed.publisher+"\nExact parent capsule: "+signed.digest+"\nAncestors: "+(signed.ancestry?.length??0)+" · separate Community parent admission and child publication required.\n"+r.text,draftTitle:p.manifest.title,draftText:p.widget.blocks.map(x=>x.text).join("\n")};
   }
   case "canvas-stage-signed-creation":{
    pending=null;candidate=null;check(exact(m,["kind","approved","path"]),"explicit signed file selection required");
    const signed=inspectCreationCapsule(await readSelected(m.path,MAX_CAPSULE));return stage(signed.portable.recipe.widget,signed.portable,"signed-file:"+signed.creationId,signed)
   }
   case "canvas-stage-layout":{
    pending=null;candidate=null;const portable=inspectPortableLayout(await readSelected(m.path,128*1024));return stage(portable.recipe.widget,portable,"selected-layout")
   }
   case "canvas-keep":{
    const d=consume(m,"promote");check(!d.remixCapsule,"signed remix requires reviewed export and separate publication");check(d.bytes,"no widget to keep");check((await current()).digest===d.before.digest,"canvas changed; review again");const p=inspectPackage(d.bytes);literal(p);
    let receipt=null;if(d.signedCapsule){const signed=inspectCreationCapsule(d.signedCapsule);check(d.source==="signed-file:"+signed.creationId&&p.digest===signed.widgetDigest&&d.portable===signed.portable.bytes,"signed receipt changed");const path=await keepSignedProof(signed);receipt={signedReceiptPath:path,signedReceiptDigest:signed.digest,signedSourceId:signed.creationId,signedAncestorCount:signed.ancestry?.length??0}}
    if(!receipt)await guardDraftInstall([p.digest]);store.install(p.bytes,{digest:p.digest,resources:[]});if(receipt)candidate=null;
    return reply(receipt?"Exact signed tool saved to Tools, original signed proof preserved. Your Canvas stays as it is.":"Saved to Tools. Your Canvas stays as it is.",{installedId:p.manifest.id,placement:"kept",...(receipt??{})});
   }
   case "canvas-promote":{
    const d=consume(m,"promote");check(!d.signedCapsule&&!d.remixCapsule,"save signed receipt and tool before separate placement or export signed remix");check((await current()).digest===d.before.digest,"canvas changed; review again");
    let placed=false,installedId=null,selectedDigest=null,selectedVersion=null;
    if(d.bytes){const p=inspectPackage(d.bytes);const text=literal(p);await guardDraftInstall([p.digest]);store.install(p.bytes,{digest:p.digest,resources:[]});installedId=p.manifest.id;
     try{const selected=store.projection(p.manifest.id);check(selected.digest===p.digest&&selected.text===text,"installed version changed");await switchView(d.before,snap(text));placed=true;selectedDigest=p.digest;selectedVersion=p.manifest.version}
     catch{const actual=await current();if(actual.digest!==d.before.digest)throw Error("canvas write outcome uncertain; inspect status before retry");return reply("Installed locally, but canvas did not change. Review again.",{installedId,placement:"installed-not-placed"})}
    }
    if(d.portable){const v=inspectPortableLayout(Buffer.from(d.portable));const l=v.recipe.layout;try{await atomic(workspace,arrangement,"sanguine-layout-v1:"+(l.swapped?"1":"0")+(l.expanded?"1":"0")+"\n",64)}catch{return reply("Widget placement "+(placed?"completed":"unchanged")+"; shared arrangement could not be saved.",{installedId,placement:placed?"placed":"unchanged",arrangementSaved:false})}}
    return reply((placed?"Added to Canvas. Refresh to see it.":"Current widget unchanged.")+(d.portable?" Shared layout ready. Choose Use shared layout on Canvas. Theme stays as it is.":""),{installedId,selectedId:installedId,selectedDigest,selectedVersion,placement:placed?"placed":"unchanged",arrangementSaved:!!d.portable})
   }
   case "canvas-rollback-review":{
    pending=null;const {c,j}=await prior();check(j,"no matching previous canvas version");return review("rollback",{before:c,after:j.before},"Restore previous exact canvas display?\nCurrent:\n"+(c.text??"(default canvas)")+"\nRestore:\n"+(j.before.text??"(default canvas)")+"\nInstalled library, layout, theme and private files stay unchanged.")
   }
   case "canvas-rollback":{
    const d=consume(m,"rollback"),{c,j}=await prior();check(j&&c.digest===d.before.digest&&j.before.digest===d.after.digest,"rollback changed; review again");await switchView(c,d.after);return reply("Previous view restored. Refresh Canvas to see it. Your tools are unchanged.",{placement:"placed"})
   }
   case "canvas-export-review":{
    pending=null;check(!candidate?.source?.startsWith("signed-file:"),"signed recipient draft cannot be re-exported without verified ancestry");check(m.rightsConfirmed===true&&typeof m.includeCandidate==="boolean","explicit export rights and inclusion required");
    const remix=candidate?.remixProof; if(remix)check(candidate.remixEdited&&m.includeCandidate===true,"review new signed remix edits and include exact child widget");
    let widget=null;if(m.includeCandidate){check(candidate?.p,"select an explicitly staged widget first");const p=candidate.p;await guardUnsignedExport([p.digest],remix);check(p.manifest.license===m.license,"widget license must match selected export license; create an expressly licensed draft");widget=p.bytes}
    const opts={title:m.title,description:m.description,author:m.author,license:m.license,rightsConfirmed:true,layout:m.layout,widget};
    const out=candidate?.portable?remixPortableLayout(candidate.portable.bytes,opts):createPortableLayout(opts);
    return review("export",{bytes:out.bytes.toString(),digest:out.digest,previous:remix?remix.creationId:(candidate?.source?.startsWith("community:")?candidate.source.slice(10):null),...(remix?{remixCapsule:remix.bytes.toString()}: {})},(remix?"Export exact private remix with signed parent "+remix.creationId+" and capsule "+remix.digest+". Original proof retained. Separate actor admission and publication required. No signing or publishing.\n":"Export a local, unsigned portable layout file. No publication, private state, keys or permissions. Author label is unverified.\n")+out.bytes.toString())
   }
   case "canvas-export":{
    const d=consume(m,"export"),v=inspectPortableLayout(Buffer.from(d.bytes));check(v.digest===d.digest,"export changed");let signedReceipt={};if(d.remixCapsule){const cap=inspectCreationCapsule(d.remixCapsule),parents=[{digest:cap.portable.digest,author:cap.portable.recipe.provenance.author},...cap.portable.recipe.provenance.parents];check(d.previous===cap.creationId&&v.recipe.widget&&enc(v.recipe.provenance.parents)===enc(parents),"signed remix ancestry changed");const childDigest=inspectPackage(v.recipe.widget).digest;const parentPath=await keepSignedProof(cap);signedReceipt={signedReceiptPath:parentPath,signedReceiptDigest:cap.digest,signedSourceId:cap.creationId,signedAncestorCount:cap.ancestry?.length??0};await guardUnsignedExport([childDigest],cap);await rememberRemix(childDigest,cap)}else if(v.recipe.widget)await guardUnsignedExport([inspectPackage(v.recipe.widget).digest]);const entries=(await readdir(root)).filter(x=>/^layout-[a-f0-9]{64}-[a-f0-9]{12}\.json$/.test(x));let used=0;for(const name of entries){const st=await lstat(join(root,name));check(st.isFile()&&st.nlink===1&&st.uid===process.getuid?.()&&(st.mode&0o077)===0,"unsafe layout export item");used+=st.size}check(entries.length<128&&used+Buffer.byteLength(v.bytes)<=16*1024*1024,"layout export quota");const exportPath=join(root,"layout-"+v.digest+"-"+randomBytes(6).toString("hex")+".json"),tmp=join(root,".canvas-export-"+randomBytes(16).toString("hex"));try{const fd=await open(tmp,"wx",0o600);try{await fd.writeFile(v.bytes);await fd.sync()}finally{await fd.close()}await link(tmp,exportPath);await unlink(tmp);await syncDir(root)}finally{await unlink(tmp).catch(e=>{if(e.code!=="ENOENT")throw e})}return reply("Layout saved to a local file. Nothing was published: "+exportPath,{exportPath,canvasExport:canvasExportReceipt(v,{exportPath,reviewDigest:m.reviewDigest,previous:d.previous}),...signedReceipt})
   }
   default:fail("unsupported canvas editor action");
  }
 }
 return {perform,retainedBoards,initializeProvenance,enrichLibrary,signedOriginDetails,cancel(){pending=null;candidate=null;board.cancel()}}
}
