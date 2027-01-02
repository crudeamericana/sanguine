// Trusted native/in-process boundary. Never expose perform() to a widget,
// public HTTP listener, remote agent, or untrusted IPC. The caller authenticates
// the owner by opening the vault and presents exact consent itself.
import {randomBytes,createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {inspectCreation,previewCreationImage,previewCreationAudio} from './creation-artifact.mjs';
import {makeCreationCapsule,makeCreationChainCapsule,capsuleReview,MAX_ANCESTORS,MAX_ADMITTED_CAPSULE,MAX_CAPSULE,MAX_CAPSULE_ARTIFACT,CHAIN_CAPSULE_FORMAT,capsuleNodes,REMIX_DRAFT_MARKERS,MAX_REMIX_DRAFT_MARKERS,inspectRemixDraftMarkers} from './creation-capsule.mjs';
import {unsignedBoardTransfer,makeSignedBoardPublication,boardPublicationCapacity,boardProofReview,MAX_BOARD_PROOF} from './board-transfer.mjs';
import {inspectPortableBoard} from '../app-framework/portable-board.mjs';
import {inspectPortableLayout} from '../app-framework/portable-layout.mjs';
import {createArtifactDescriptor} from './artifact-descriptor.mjs';
import {canonical,hash,verifyEnvelope,actorId} from './core.mjs';
import {createSocialGraph} from './graph.mjs';
import {createArtifactWorkflow} from './artifact-workflow.mjs';
import {makePackage,inspectPackage,canonical as widgetCanonical} from '../app-framework/protocol.mjs';
import {prepareReviewRequest,inspectReviewRequest,approveReviewRequest,verifyReviewResponse} from './review-exchange.mjs';
import {inspectBundle} from '../community-index/controls.mjs';

const H=/^[a-f0-9]{64}$/, TOKEN=/^[a-f0-9]{32}$/, TTL=120000, MAX_PENDING_INPUT=64*1024;
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const id=x=>{check(typeof x==='string'&&H.test(x),'invalid id');return x};
const literal=(x,n)=>{check(typeof x==='string'&&x.trim().length>0&&Buffer.byteLength(x)<=n&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(x),'invalid text');return x};
const bool=x=>{check(typeof x==='boolean','invalid boolean');return x};
function exact(x,required,optional=[]){check(x&&typeof x==='object'&&!Array.isArray(x)&&required.every(k=>Object.hasOwn(x,k))&&Object.keys(x).every(k=>required.includes(k)||optional.includes(k)),'invalid command fields')}
const viewRelease=r=>r?{id:r.id,actor:r.actor,repo:r.repo,title:r.title,description:r.description,version:r.version,visibility:r.visibility,share:r.share,artifact:r.artifact,digest:r.digest,size:r.size}:null;
function withoutBundle(obj){if(!obj)return null;const {bundle,...safe}=obj;return safe}
function viewRepository(r){if(!r)return null;return {...r,drafts:r.drafts.map(withoutBundle)}}

export function createLocalSocialHost({vault,privateState,appStore,creationStore=null,exportRoot=null,canvasExportRoot=null,now=Date.now}={}){
 check(vault&&['list','createIdentity','sign','close'].every(k=>typeof vault[k]==='function')&&privateState&&['read','replace','close'].every(k=>typeof privateState[k]==='function'),'unlocked local vault and private state required');
 check(typeof now==='function','trusted clock required');
 const graph=createSocialGraph({privateState,now});
 const releaseFiles=createArtifactDescriptor({getRelease:(id,v)=>graph.release(id,v)});
 const selectedBytes=(p,max=4*1024*1024)=>{check(typeof p==='string'&&path.isAbsolute(p)&&p.length<=4096,'explicit local selection required');const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);try{const s=fs.fstatSync(fd);check(s.isFile()&&s.size>0&&s.size<=max,'selected file bound');const b=Buffer.alloc(s.size);let n=0;while(n<b.length){const k=fs.readSync(fd,b,n,b.length-n,n);check(k>0,'selected file changed');n+=k}const a=fs.fstatSync(fd);check(a.size===s.size&&a.mtimeMs===s.mtimeMs&&a.ino===s.ino&&a.dev===s.dev,'selected file changed');return b}finally{fs.closeSync(fd)}};
 // A direct receipt is a restricted immutable Canvas file selection, not a
 // grant to open other files. Validate the owner-only sibling root, basename,
 // exact bytes and source recipe on BOTH prepare and commit. The manual path
 // remains the human-selected file picker contract; never fall back on error.
 function selectedCanvasBytes(r,p){
  exact(r,['format','path','digest','size','title','description','previous','reviewDigest','sourceRevision']);
  check(r.format==='paradise.canvas-export.v1'&&r.path===p&&[r.digest,r.reviewDigest].every(x=>typeof x==='string'&&H.test(x))&&(r.previous===null||typeof r.previous==='string'&&H.test(r.previous))&&(r.sourceRevision===null||typeof r.sourceRevision==='string'&&H.test(r.sourceRevision))&&Number.isSafeInteger(r.size)&&r.size>0&&r.size<=128*1024,'invalid reviewed Canvas export receipt');
  check(canvasExportRoot&&path.isAbsolute(canvasExportRoot)&&path.dirname(p)===canvasExportRoot&&fs.realpathSync(canvasExportRoot)===canvasExportRoot,'exact owner Canvas export area required');
  const root=fs.lstatSync(canvasExportRoot);check(root.isDirectory()&&root.uid===process.getuid()&&(root.mode&0o777)===0o700,'private Canvas export directory required');
  const name=path.basename(p);check((name.startsWith('board-')&&typeof r.sourceRevision==='string')||(name.startsWith('layout-')&&r.sourceRevision===null),'Canvas export revision mismatch');check(new RegExp('^(layout|board)-'+r.digest+'-[a-f0-9]{12}\\.json$').test(name)&&fs.realpathSync(p)===p,'exact Canvas export filename required');
  const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  let bytes;try{
   const s=fs.fstatSync(fd);check(s.isFile()&&s.nlink===1&&s.uid===process.getuid()&&(s.mode&0o777)===0o600&&s.size===r.size,'invalid private Canvas export file');
   bytes=Buffer.alloc(s.size);let n=0;while(n<bytes.length){const got=fs.readSync(fd,bytes,n,bytes.length-n,n);check(got>0,'Canvas export changed');n+=got}
   const a=fs.fstatSync(fd),at=fs.lstatSync(p);check(a.size===s.size&&a.ctimeMs===s.ctimeMs&&a.mtimeMs===s.mtimeMs&&a.dev===s.dev&&a.ino===s.ino&&a.nlink===1&&a.mode===s.mode&&a.uid===s.uid&&at.dev===s.dev&&at.ino===s.ino&&at.nlink===1,'Canvas export changed');
  }finally{fs.closeSync(fd)}
  check(createHash('sha256').update(bytes).digest('hex')===r.digest,'reviewed Canvas export digest mismatch');
  const portable=name.startsWith('layout-')?inspectPortableLayout(bytes):inspectPortableBoard(bytes);
  check(portable.digest===r.digest&&portable.recipe.title===r.title&&portable.recipe.description===r.description,'reviewed Canvas export metadata changed');
  return bytes;
 }
 function exportBytes(bytes,filename){check(exportRoot&&fs.realpathSync(exportRoot)===exportRoot,'private export area required');const s=fs.lstatSync(exportRoot);check(s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o777)===0o700,'private export area required');const names=fs.readdirSync(exportRoot);check(names.length<128,'export area cap');let used=0;for(const n of names){const f=fs.lstatSync(path.join(exportRoot,n));check(f.isFile()&&!f.isSymbolicLink()&&f.nlink===1&&f.uid===process.getuid()&&(f.mode&0o077)===0,'unsafe export item');used+=f.size}check(used+bytes.length<=64*1024*1024,'export quota');const destination=path.join(exportRoot,randomBytes(8).toString('hex')+'-'+filename);const temp=path.join(exportRoot,'.tmp-'+randomBytes(16).toString('hex'));try{const fd=fs.openSync(temp,'wx',0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}fs.linkSync(temp,destination);fs.unlinkSync(temp);const dir=fs.openSync(exportRoot,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY);try{fs.fsyncSync(dir)}finally{fs.closeSync(dir)}return destination}finally{try{fs.unlinkSync(temp)}catch(e){if(e.code!=='ENOENT')throw e}}}
 // The fixed private handoff is inert, one-time, and bounded. It is never
 // consumed without a separate explicit action in the trusted Canvas editor.
 function publishRemixHandoff(r,exportPath,a){
  const root=path.dirname(exportRoot),destination=path.join(root,'approved-remix.json');
  const st=fs.lstatSync(root);check(fs.realpathSync(root)===root&&st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o777)===0o700,'private handoff area required');
  check(path.dirname(exportPath)===exportRoot,'invalid remix export path');
  const issuedAt=time(),record={format:'paradise.canvas-remix-handoff.v1',path:exportPath,digest:r.descriptor.digest,parent:r.id,actor:a,issuedAt,expiresAt:issuedAt+TTL},text=canonical(record)+'\n';
  check(Buffer.byteLength(text)<=8192,'remix handoff exceeds bound');
  // A new explicitly reviewed Remix may replace only an exact expired handoff.
  // Unrecognized, unexpired or linked state stays untouched.
  try{
   const fd=fs.openSync(destination,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
   let old,info;try{info=fs.fstatSync(fd);check(info.isFile()&&info.nlink===1&&info.uid===process.getuid()&&(info.mode&0o777)===0o600&&info.size>0&&info.size<=8192,'invalid old handoff');const raw=Buffer.alloc(info.size);let n=0;while(n<raw.length){const got=fs.readSync(fd,raw,n,raw.length-n,n);check(got>0,'old handoff changed');n+=got}old=JSON.parse(raw.toString('utf8'));exact(old,['format','path','digest','parent','actor','issuedAt','expiresAt']);check(raw.toString('utf8')===canonical(old)+'\n'&&old.format===record.format&&[old.actor,old.parent,old.digest].every(x=>typeof x==='string'&&H.test(x))&&typeof old.path==='string'&&path.dirname(old.path)===exportRoot&&Number.isSafeInteger(old.issuedAt)&&Number.isSafeInteger(old.expiresAt)&&old.expiresAt>=old.issuedAt&&old.expiresAt-old.issuedAt<=TTL&&issuedAt>old.expiresAt,'another approved handoff waiting');const end=fs.fstatSync(fd),at=fs.lstatSync(destination);check(end.dev===info.dev&&end.ino===info.ino&&end.size===info.size&&end.ctimeMs===info.ctimeMs&&at.dev===info.dev&&at.ino===info.ino&&at.nlink===1,'old handoff changed')}finally{fs.closeSync(fd)}
   fs.unlinkSync(destination);
  }catch(e){if(e.code!=='ENOENT')throw e}
  const temp=path.join(root,'.remix-'+randomBytes(16).toString('hex'));
  try{const fd=fs.openSync(temp,'wx',0o600);try{fs.writeFileSync(fd,text);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
   fs.linkSync(temp,destination);fs.unlinkSync(temp);const dir=fs.openSync(root,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY);try{fs.fsyncSync(dir)}finally{fs.closeSync(dir)}
  }finally{try{fs.unlinkSync(temp)}catch(e){if(e.code!=='ENOENT')throw e}}
  return {ready:true,parent:r.id,digest:r.descriptor.digest,expiresAt:record.expiresAt};
 }
 function creationDetails(id,a){const card=graph.creation(id,a);check(card,'public creation unavailable');let available=false,preview=card.descriptor.preview;try{if(creationStore){const b=creationStore.read({descriptor:card.descriptor});available=true;if(card.kind==='board'){const v=verifiedCreationCapsule(card,a,b);preview={...preview,publisher:v.publisher,transferDigest:v.digest,widgets:v.board.recipe.widgets.map(w=>{const x=inspectPackage(w.widget);return {id:w.id,size:w.size,title:x.manifest.title,text:x.widget.blocks.map(b=>b.text).join('\n'),rect:w.rect}})}}else if(card.kind==='layout'){if(preview.kind==='board-layout'){const p=inspectPortableBoard(b);preview={...preview,title:p.recipe.title,description:p.recipe.description,widgets:p.recipe.widgets.map(w=>{const x=inspectPackage(w.widget);return {id:w.id,size:w.size,title:x.manifest.title,text:x.widget.blocks.map(b=>b.text).join('\n'),...(w.rect?{rect:w.rect}:{})}})}}else{const p=inspectPortableLayout(b);preview={...preview,title:p.recipe.title,description:p.recipe.description,provenance:p.recipe.provenance,text:p.recipe.widget?inspectPackage(p.recipe.widget).widget.blocks.map(x=>x.text).join('\n'):null}}}}}catch{available=false}return {...card,available,preview,availability:graph.availability(id,a),seedEligible:card.kind!=='board'&&card.size<=32768};}
 // No synthetic download ledger. Discover only a verified owner-private
 // export whose generated basename, size and digest match the visible signed
 // descriptor. This may come from Download, Use or Remix; never say who saved it.
 function exportInventory(){
  try{
   check(exportRoot&&fs.realpathSync(exportRoot)===exportRoot,'private export area required');
   const root=fs.lstatSync(exportRoot);check(root.isDirectory()&&root.uid===process.getuid()&&(root.mode&0o777)===0o700,'private export area required');
   const names=fs.readdirSync(exportRoot).sort();check(names.length<=128,'export cap');
   return {root,names,budget:64*1024*1024,seen:new Map()};
  }catch{return null}
 }
 function verifiedExport(descriptor,index){
  if(!index)return {state:'unavailable',path:null};
  const key=descriptor.digest+':'+descriptor.size+':'+descriptor.filename;
  if(index.seen.has(key))return index.seen.get(key);
  let result={state:'none',path:null};
  try{
   const before=fs.lstatSync(exportRoot);check(before.dev===index.root.dev&&before.ino===index.root.ino&&before.uid===index.root.uid&&before.mode===index.root.mode&&fs.realpathSync(exportRoot)===exportRoot,'export root changed');
   for(const name of index.names){
    if(!/^[a-f0-9]{16}-/.test(name)||name.slice(17)!==descriptor.filename)continue;
    const p=path.join(exportRoot,name);
    try{
     const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
     try{
      const st=fs.fstatSync(fd);
      check(st.isFile()&&st.nlink===1&&st.uid===process.getuid()&&(st.mode&0o777)===0o600,'unsafe saved copy');
      if(st.size!==descriptor.size)continue;
      check(index.budget>=st.size,'export verification budget');index.budget-=st.size;
      const b=Buffer.alloc(st.size);let n=0;while(n<b.length){const got=fs.readSync(fd,b,n,b.length-n,n);check(got>0,'saved copy changed');n+=got}
      const end=fs.fstatSync(fd),at=fs.lstatSync(p);
      check(end.dev===st.dev&&end.ino===st.ino&&end.uid===st.uid&&end.mode===st.mode&&end.nlink===1&&end.size===st.size&&end.ctimeMs===st.ctimeMs&&end.mtimeMs===st.mtimeMs&&at.dev===st.dev&&at.ino===st.ino&&at.nlink===1,'saved copy changed');
      if(createHash('sha256').update(b).digest('hex')===descriptor.digest){result={state:'verified',path:p};break}
     }finally{fs.closeSync(fd)}
    }catch{result={state:'unavailable',path:null}}
   }
   const after=fs.lstatSync(exportRoot);check(after.dev===before.dev&&after.ino===before.ino&&after.uid===before.uid&&after.mode===before.mode&&fs.realpathSync(exportRoot)===exportRoot,'export root changed');
  }catch{result={state:'unavailable',path:null}}
  index.seen.set(key,result);return result
 }
 function verifiedCreationCapsule(card,a,selectedBytes=null){
  check(card&&creationStore,'visible signed creation required');const artifact=selectedBytes??creationStore.read({descriptor:card.descriptor}),proof=graph.creationProof(card.id,a);
  if(card.kind==='board'){const cap=makeSignedBoardPublication(proof,artifact);if(cap.signedSource){const admitted=graph.admittedBoardForCreation(card.id,a);check(admitted&&admitted.digest===cap.signedSource.digest,'admitted signed board source unavailable')}return cap}
  if(card.descriptor.previous===null)return makeCreationCapsule(proof,artifact);
  const ancestors=[],seen=new Set([card.id]);let next=card.descriptor.previous,current=card.id;
  while(next!==null){
   check(ancestors.length<MAX_ANCESTORS&&!seen.has(next),'ancestry count or cycle');seen.add(next);
   const parent=graph.creation(next,a);
   if(!parent){const cap=graph.admittedParentForCreation(current,a);check(cap&&cap.creationId===next,'signed ancestor unavailable or not visible');const nodes=capsuleNodes(cap);check(ancestors.length+nodes.length<=MAX_ANCESTORS,'ancestry count');ancestors.push(...nodes);next=null;continue}
   ancestors.push({proof:graph.creationProof(next,a),artifact:creationStore.read({descriptor:parent.descriptor})});current=parent.id;next=parent.descriptor.previous;
  }
  return makeCreationChainCapsule(proof,artifact,ancestors)
 }
 function creationLocalState(card,a,index){
  let available=false,capsuleEligible=false;try{if(creationStore){const bytes=creationStore.read({descriptor:card.descriptor});available=true;try{verifiedCreationCapsule(card,a,bytes);capsuleEligible=true}catch{if(card.kind==='board')available=false}}}catch{}
  return {creationId:card.id,digest:card.digest,available,capsuleEligible,savedCopy:card.kind==='board'?'none':verifiedExport(card.descriptor,index).state,retainedUntil:graph.creationRetainedUntil(card.id,a),retentionEligible:available&&card.kind!=='board'&&card.size<=32768,localOnly:true};
 }
 function knownRemixMarker(widgetDigest){
  if(!canvasExportRoot)return null;
  const file=path.join(canvasExportRoot,REMIX_DRAFT_MARKERS);let fd;
  try{
   const root=fs.lstatSync(canvasExportRoot);check(root.isDirectory()&&!root.isSymbolicLink()&&root.uid===process.getuid()&&(root.mode&0o777)===0o700&&fs.realpathSync(canvasExportRoot)===canvasExportRoot,'private Canvas root required');
   fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
  }catch(e){if(e.code==='ENOENT')return null;throw e}
  try{
   const before=fs.fstatSync(fd);check(before.isFile()&&before.nlink===1&&before.uid===process.getuid()&&(before.mode&0o777)===0o600&&before.size>0&&before.size<=MAX_REMIX_DRAFT_MARKERS,'invalid signed remix marker file');
   const bytes=Buffer.alloc(before.size);let n=0;while(n<bytes.length){const k=fs.readSync(fd,bytes,n,bytes.length-n,n);check(k>0,'signed remix marker changed');n+=k}
   const after=fs.fstatSync(fd),at=fs.lstatSync(file);check(after.size===before.size&&after.dev===before.dev&&after.ino===before.ino&&after.ctimeMs===before.ctimeMs&&after.mtimeMs===before.mtimeMs&&at.ino===before.ino&&at.dev===before.dev&&at.nlink===1,'signed remix marker changed');
   return inspectRemixDraftMarkers(new TextDecoder('utf-8',{fatal:true}).decode(bytes)).find(r=>r.widgetDigest===widgetDigest)??null;
  }finally{fs.closeSync(fd)}
 }
 // The contextual admission is still a separate signed local action. Bind
 // the retained proof to the exact reviewed child rather than trusting a UI path.
 function admissionInput(a,x){
  exact(x,['command','path','licenseReviewed'],['canvasExport']);check(x.licenseReviewed===true,'explicit admitted ancestry review required');
  let marker=null;
  if(Object.hasOwn(x,'canvasExport')){
   const r=x.canvasExport,child=inspectPortableLayout(selectedCanvasBytes(r,r.path));check(r.previous&&child.recipe.widget,'exact reviewed signed remix required');
   marker=knownRemixMarker(inspectPackage(child.recipe.widget).digest);
   check(marker&&marker.parentCreationId===r.previous&&x.path===path.join(canvasExportRoot,'signed-creation-'+marker.parentCapsuleDigest+'.json'),'exact retained parent required');
   const st=fs.lstatSync(x.path);check(st.isFile()&&st.nlink===1&&st.uid===process.getuid()&&(st.mode&0o777)===0o600&&fs.realpathSync(x.path)===x.path,'private retained parent required');
  }
  const bytes=selectedBytes(x.path,MAX_ADMITTED_CAPSULE),parsed=JSON.parse(bytes),cap=graph.previewAdmission(a,parsed);
  check(cap.bytes.equals(bytes),'exact canonical admitted capsule required');
  if(marker)check(cap.creationId===marker.parentCreationId&&cap.digest===marker.parentCapsuleDigest,'retained parent changed');
  return {parsed,cap,review:{...capsuleReview(cap),admitOnly:true,selectedLocalActor:a,importsIdentity:false,importsFeed:false,...(marker?{reviewedChildDigest:x.canvasExport.digest}: {})}};
 }
 function boardAdmissionInput(a,x){
  exact(x,['command','path','selectedBoardDigest','licenseReviewed']);check(x.licenseReviewed===true,'explicit board source rights review required');
  const v=unsignedBoardTransfer(selectedBytes(x.path,MAX_BOARD_PROOF));check(v.digest===x.selectedBoardDigest&&v.signedSource,'exact reviewed child with signed board source required');
  const parsed=JSON.parse(v.signedSource.bytes),cap=graph.previewBoardAdmission(a,parsed);
  check(cap.digest===v.signedSource.digest,'exact prior signed board changed');
  const placeholder={version:1,actor:a,publicKey:'0'.repeat(64),kind:'creation.board-admit',payload:{capsule:parsed},nonce:'0'.repeat(32),signature:'0'.repeat(128)};check(Buffer.byteLength(canonical(placeholder))<=MAX_BOARD_PROOF,'board admission cap');
  return {parsed,cap,review:{descriptor:cap.descriptor,creationId:cap.creationId,priorArrangementPublisher:cap.publisher,selectedLocalActor:a,sourceCapsuleDigest:cap.digest,reviewedChildDigest:v.digest,exactProofReview:boardProofReview(cap),admitOnly:true,importsIdentity:false,importsFeed:false}};
 }
 function creationInput(a,x){
  check(creationStore,'local creation store unavailable');const {command,path:p,postType,canvasExport,selectedBoardDigest,...metadata}=x;const direct=Object.hasOwn(x,'canvasExport');const bytes=direct?selectedCanvasBytes(canvasExport,p):selectedBytes(p);
  if(direct)check(metadata.kind==='layout'&&postType==='publish'&&metadata.filename===path.basename(p)&&metadata.previous===canvasExport.previous,'reviewed Canvas publication metadata mismatch');
  const descriptor=inspectCreation({...metadata,bytes});check(selectedBoardDigest===undefined||descriptor.kind==='board','board selection requires typed publication');let ancestry=null;
  if(descriptor.kind==='board'){
   const v=unsignedBoardTransfer(bytes);check(postType==='publish'&&!direct&&(selectedBoardDigest===undefined||selectedBoardDigest===v.digest),'explicit exact verified board publication required');
   if(v.signedSource){const cap=graph.admittedBoard(v.signedSource.creationId,a);check(cap&&cap.digest===v.signedSource.digest,'explicit exact signed board source admission required')}
   const placeholder={version:1,actor:a,publicKey:'0'.repeat(64),kind:'publish.creation',payload:{postType,descriptor},nonce:'0'.repeat(32),signature:'0'.repeat(128)};check(boardPublicationCapacity(placeholder,bytes).length<=MAX_BOARD_PROOF,'signed board capsule cap');
   const detail=boardProofReview(v);check(Buffer.byteLength(detail)<=24000,'complete board publication review too large');
   ancestry={boardPublication:true,arrangementPublisher:a,originalCreatorProofs:v.proofCount,exactProofReview:detail,...(v.signedSource?{priorArrangementPublisher:v.signedSource.publisher,priorCreationId:v.signedSource.creationId,priorCapsuleDigest:v.signedSource.digest}:{})};
  }else if(descriptor.kind==='layout'&&descriptor.preview.kind==='layout'){
   const recipe=inspectPortableLayout(bytes).recipe,marker=recipe.widget?knownRemixMarker(inspectPackage(recipe.widget).digest):null;
   if(marker)check(descriptor.previous===marker.parentCreationId,"known signed remix child requires its exact parent");
   if(descriptor.previous===null)check(recipe.provenance.parents.length===0,'signed parent required for inherited layout ancestry');
   else{
    const parent=graph.creation(descriptor.previous,a),admitted=parent?null:graph.admittedParent(descriptor.previous,a);check(parent?.kind==='layout'||admitted,'reviewed layout remix must retain exact parent digest');
    const verified=parent?verifiedCreationCapsule(parent,a):admitted; if(marker)check(verified.digest===marker.parentCapsuleDigest,"known signed remix parent proof mismatch");const parents=[{digest:verified.portable.digest,author:verified.portable.recipe.provenance.author},...verified.portable.recipe.provenance.parents];
    check(parents.length<=MAX_ANCESTORS&&canonical(recipe.provenance.parents)===canonical(parents)&&!parents.some(q=>q.digest===descriptor.digest),'complete verified literal remix ancestry required');
    if(admitted){
     check(bytes.length<=MAX_CAPSULE_ARTIFACT,'admitted child artifact cap');
     // Ed25519 proof fields have fixed encoded lengths. Bound the complete
     // future capsule before signing, with exact child descriptor and bytes.
     const placeholder={version:1,actor:a,publicKey:'0'.repeat(64),kind:'publish.creation',payload:{postType,descriptor},nonce:'0'.repeat(32),signature:'0'.repeat(128)};
     const nodes=[{proof:placeholder,artifactBase64:bytes.toString('base64')},...capsuleNodes(verified).map(n=>({proof:n.proof,artifactBase64:n.artifact.toString('base64')}))];
     check(Buffer.byteLength(canonical({format:CHAIN_CAPSULE_FORMAT,nodes})+'\n')<=MAX_CAPSULE,'complete child capsule cap');
    }
    ancestry={parent:verified.creationId,ancestorCount:parents.length,parentCapsuleDigest:verified.digest,...(admitted?{admittedParent:true}:{}),ancestors:[{creationId:verified.creationId,publisherKeyFingerprint:verified.publisher,artifactDigest:verified.descriptor.digest,widgetDigest:verified.widgetDigest,license:verified.descriptor.license},...(verified.ancestry??[])]};
   }
  }else if(descriptor.kind==='layout'){
   const recipe=inspectPortableBoard(bytes).recipe;check(!recipe.widgets.some(w=>knownRemixMarker(w.digest)),'known signed remix child cannot be published in an unsigned board');
   if(descriptor.previous!==null){const parent=graph.creation(descriptor.previous,a);check(parent?.kind==='layout'&&recipe.provenance?.parents?.some(x=>x.digest===parent.digest),'reviewed layout remix must retain exact parent digest')}
  }
  return {bytes,review:graph.previewCreation(a,{postType,descriptor}),ancestry}
 };
 function creationApproval(review,x){return {...review,noIndependentReviewClaim:true,localOnly:true,...(Object.hasOwn(x,'canvasExport')?{canvasExportReview:{reviewDigest:x.canvasExport.reviewDigest,sourceRevision:x.canvasExport.sourceRevision,digest:x.canvasExport.digest}}:{})};}
 const artifact=appStore?createArtifactWorkflow({getRelease:(id,v)=>graph.release(id,v),store:appStore,resolveSigner:()=>null,now}):null;
 let selected=null,pending=null,closing=false,closed=false,tail=Promise.resolve(),closePromise,queued=0;
 const owned=actor=>vault.list().some(x=>x.id===actor);
 function actor(){check(selected&&owned(selected)&&graph.identity(selected)?.active,'select an active local identity');return selected}
 const time=()=>{const t=now();check(Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-TTL,'invalid clock');return t};
 function cancel(){pending=null;artifact?.cancel()}
 function stat(){return {localOnly:true,persistent:true,selected,identities:vault.list().map(x=>({id:x.id,publicKey:x.publicKey,type:x.type,registered:Boolean(graph.identity(x.id)),active:graph.identity(x.id)?.active===true})),publishRequiresIndependentReview:true}}
 function independent(other){id(other);check(!owned(other)&&graph.identity(other)?.active===true,'independent external graph identity required')}
 function inspectRelease(releaseId,a){check(artifact,'local artifact store not configured');const r=artifact.inspect({releaseId:id(releaseId),viewer:a});const {ticket,expiresAt,...safe}=r;artifact.cancel();return safe}
 function reviewedWidget(x){const bytes=makePackage({id:x.id,version:x.version,title:x.title,license:x.license,blocks:[{type:'text',text:x.text}],resources:[]});return {bytes,review:inspectPackage(bytes)}}
 function localWidget(x){const bytes=makePackage({id:x.id,version:x.version,title:x.title,license:'UNLICENSED',blocks:[{type:'text',text:x.text}],resources:[]});return {bytes,review:inspectPackage(bytes)}}
 function contactEvidence(registration,expectedActor){
  const e=verifyEnvelope(registration);check(e.kind==='identity.register'&&e.actor===id(expectedActor)&&!owned(e.actor),'signed pinned nonlocal registration required');
  exact(e.payload,['type']);check(['paradise-human','external-human'].includes(e.payload.type),'pseudonymous human key registration only');
  return e;
 }
 function reviewRequestFor(a,request){
  const p=inspectReviewRequest(request,{reviewer:a,now:time()});
  independent(p.owner);check(p.reviewer===a,'request reviewer mismatch');
  const envelope=verifyEnvelope(request);check(canonical(graph.registrationEvidence(p.owner))===canonical(envelope.payload.ownerRegistration)&&canonical(graph.registrationEvidence(a))===canonical(envelope.payload.reviewerRegistration),'request registration differs from pinned contacts');
  return p;
 }
 function responseFor(a,request,response){
  const p=verifyReviewResponse(request,response,{owner:a,now:time()});
  independent(p.reviewer);check(p.owner===a&&p.review.actor===p.reviewer&&p.review.kind==='repo.review','signed independent review required');
  const registration=contactEvidence(p.reviewerRegistration,p.reviewer);
  check(canonical(graph.registrationEvidence(p.reviewer))===canonical(registration),'reviewer contact pin differs');
  const {repo,draft,approvalDigest}=p.review.payload,r=graph.repository(repo,a),composer=graph.preparePublish(repo,draft,a);
  check(r?.owner===a&&composer?.eligible&&!composer.reviewed&&composer.reviewer===p.reviewer&&composer.approvalDigest===approvalDigest,'current exact owner draft required');
  return {p,composer};
 }
 function preview(a,action){
  const c=action.command;
  if(c==='register'){exact(action,['command','type']);check(['paradise-human','external-human'].includes(action.type),'local pseudonymous identity type required');return {type:action.type,assurance:'key-only',noPersonhoodClaim:true}}
  if(c==='register-existing'){exact(action,['command','actor']);const k=vault.list().find(v=>v.id===id(action.actor));check(k&&['paradise-human','external-human'].includes(k.type)&&!graph.identity(k.id),'unregistered local key required');return {actor:k.id,type:k.type,assurance:'key-only'}}
  check(a!==null,'active local identity required');
  switch(c){
   case 'creation-board-admit':return boardAdmissionInput(a,action).review;
   case 'creation-admit':{
    return admissionInput(a,action).review;
   }
   case 'creation-publish':{exact(action,['command','path','title','description','filename','version','kind','postType','previous','license','rightsConfirmed'],['canvasExport','selectedBoardDigest']);const {review,ancestry}=creationInput(a,action);return {...creationApproval(review,action),...(ancestry?{verifiedAncestry:ancestry}:{})};}
   case 'creation-capsule-export':{
    exact(action,['command','creationId','licenseReviewed']);check(action.licenseReviewed===true&&creationStore&&exportRoot,'explicit signed CC0 export review required');
    const card=graph.creation(id(action.creationId),a);check(card,'visible creation required');
    const capsule=verifiedCreationCapsule(card,a);return capsule.publication?{descriptor:capsule.descriptor,creationId:capsule.creationId,arrangementPublisher:capsule.publisher,capsuleDigest:capsule.digest,exactProofReview:boardProofReview(capsule),localOnly:true}:capsuleReview(capsule);
   }
   case 'creation-download':case 'creation-use':case 'creation-remix':{
    exact(action,['command','creationId','licenseReviewed']);check(action.licenseReviewed===true&&creationStore&&exportRoot,'explicit rights review required');const r=creationDetails(id(action.creationId),a);check(r.available&&r.kind!=='board'&&(c==='creation-download'||r.kind==='layout'),'creation unavailable or unsupported operation');return {creationId:r.id,descriptor:r.descriptor,preview:r.preview.kind==='board-layout'?r.descriptor.preview:r.preview,localOnly:true,noAutomaticExecution:true,installWidget:c==='creation-use'&&r.preview.kind==='layout'&&r.preview.widgetTitle!==null&&r.descriptor.previous===null, ...(c==='creation-use'&&r.preview.kind==='layout'&&r.preview.widgetTitle!==null&&r.descriptor.previous!==null?{signedTransferRequired:true}:{}),stagePrivateDraft:c==='creation-remix',seeded:false};}
   case 'creation-seed':case 'creation-unseed':{
    exact(action,c==='creation-seed'?['command','creationId','rightsConfirmed','expiresAt']:['command','creationId']);if(c==='creation-unseed'){const r=graph.creationRetention(id(action.creationId),a,true);check(r,'local retention unavailable');return {...action,metadata:r}}const r=creationDetails(id(action.creationId),a);check(r.available&&r.seedEligible,'local retention bound');check(action.rightsConfirmed===true&&Number.isSafeInteger(action.expiresAt)&&action.expiresAt>time()&&action.expiresAt<=time()+7*86400000,'explicit retention rights and expiry required');return {...action,descriptor:r.descriptor};}
   case 'profile-media-set':{exact(action,['command','slot','creationId']);check(['avatar','banner','audio'].includes(action.slot),'invalid profile slot');if(action.creationId!==null){const r=creationDetails(id(action.creationId),a);check(r.actor===a&&r.kind===(action.slot==='audio'?'audio':'image')&&r.available,'own selected media required');const bytes=creationStore.read({descriptor:r.descriptor});if(action.slot==='audio')previewCreationAudio({descriptor:r.descriptor,bytes});else previewCreationImage({descriptor:r.descriptor,bytes})}return action;}
   case 'profile-audio-play':{exact(action,['command','actor']);const m=graph.profileMedia(id(action.actor),a);check(m?.audio,'profile audio unavailable');const r=creationDetails(m.audio,a);check(r.available&&r.kind==='audio','profile audio unavailable');previewCreationAudio({descriptor:r.descriptor,bytes:creationStore.read({descriptor:r.descriptor})});return {actor:action.actor,creationId:r.id,descriptor:r.descriptor,visitorControlled:true,noAutoplay:true};}
   case 'release-download':{exact(action,['command','releaseId','licenseReviewed']);check(action.licenseReviewed===true&&exportRoot,'explicit license review required');return releaseFiles.describe({releaseId:id(action.releaseId),viewer:a})}
   case 'registration-export':exact(action,['command']);return {actor:a,registration:graph.registrationEvidence(a),assurance:'key-only'};
   case 'registration-import':{
    exact(action,['command','registration','expectedActor']);const e=contactEvidence(action.registration,action.expectedActor);
    const existing=graph.identity(e.actor);if(existing)check(existing.active&&canonical(graph.registrationEvidence(e.actor))===canonical(e),'contact registration differs');
    return {actor:e.actor,publicKey:e.publicKey,type:e.payload.type,assurance:'key-only',notPersonhoodProof:true};
   }
   case 'repo-draft-local':{
    exact(action,['command','repo','reviewer','id','version','title','text','description','license','licenseText','attribution','visibility','share','licenseReviewed']);
    id(action.repo);independent(action.reviewer);check(graph.repository(action.repo,a)?.owner===a,'local repo owner required');
    literal(action.title,128);literal(action.text,1024);literal(action.description,2048);literal(action.license,128);literal(action.licenseText,8192);literal(action.attribution,512);
    check(action.licenseReviewed===true&&['public','private'].includes(action.visibility)&&typeof action.share==='boolean'&&(!action.share||action.visibility==='public'),'explicit rights and visibility required');
    check(typeof vault.signArtifact==='function','local artifact signing unavailable');
    const {review}=reviewedWidget(action);return {repo:action.repo,reviewer:action.reviewer,description:action.description,manifest:review.manifest,digest:review.digest,resources:[],preview:review.widget.blocks,licenseText:action.licenseText,attribution:action.attribution,visibility:action.visibility,share:action.share,published:false};
   }
   case 'review-request-export':{
    exact(action,['command','repo','draft','reviewer','expiresAt']);id(action.repo);id(action.draft);independent(action.reviewer);
    check(Number.isSafeInteger(action.expiresAt)&&action.expiresAt>time()&&action.expiresAt<=time()+24*3600*1000,'invalid review expiry');
    const e=graph.reviewEvidence({repo:action.repo,draft:action.draft,owner:a,reviewer:action.reviewer}),p=graph.preparePublish(action.repo,action.draft,a);
    check(e&&p&&p.approvalDigest===e.approvalDigest,'current review evidence unavailable');
    return {repo:action.repo,draft:action.draft,reviewer:action.reviewer,expiresAt:action.expiresAt,review:withoutBundle(p),manualHandoff:true};
   }
   case 'review-request-approve':{
    exact(action,['command','request','approvedDigest']);id(action.approvedDigest);const p=reviewRequestFor(a,action.request);
    check(p.composer.approvalDigest===action.approvedDigest||p.approvalDigest===action.approvedDigest,'exact reviewer approval required');
    return {requestId:p.requestId,owner:p.owner,reviewer:p.reviewer,expiresAt:p.expiresAt,composer:withoutBundle(p.composer),approvalDigest:action.approvedDigest};
   }
   case 'review-response-import':{
    exact(action,['command','request','response']);const {p,composer}=responseFor(a,action.request,action.response);
    return {requestId:p.requestId,reviewer:p.reviewer,reviewId:hash(p.review),composer:withoutBundle(composer),approvalDigest:composer.approvalDigest};
   }
   case 'living-profile-save':{
    exact(action,['command','previous','visibility','license','origin','design']);
    const {command,...payload}=action;return {command,...graph.previewLivingProfile(a,payload)};
   }
   case 'living-profile-seed':case 'living-profile-unseed':{
    const seed=c==='living-profile-seed';exact(action,seed?['command','actor','releaseId','rightsConfirmed','expiresAt']:['command','actor','releaseId']);
    const p=graph.profileRetention(id(action.releaseId),id(action.actor),a,!seed);check(p,'public profile version unavailable');
    if(seed)check(action.rightsConfirmed===true&&Number.isSafeInteger(action.expiresAt)&&action.expiresAt>time(),'explicit rights and expiry required');
    const {bytes,...metadata}=p;return {...action,metadata};
   }
   case 'profile':exact(action,['command','name','bio']);literal(action.name,80);check(typeof action.bio==='string'&&Buffer.byteLength(action.bio)<=256,'invalid bio');break;
   case 'post':exact(action,['command','text']);literal(action.text,512);break;
   case 'reply':exact(action,['command','target','text']);id(action.target);literal(action.text,512);check(graph.post(action.target,a),'post unavailable');break;
   case 'repost':exact(action,['command','target']);id(action.target);check(graph.post(action.target,a),'post unavailable');break;
   case 'like':case 'mute':case 'block':exact(action,['command','target','enabled']);id(action.target);bool(action.enabled);break;
   case 'follow':exact(action,['command','targetType','target','enabled']);check(['actor','project'].includes(action.targetType),'invalid follow target');id(action.target);bool(action.enabled);break;
   case 'room-create':exact(action,['command','title']);literal(action.title,80);break;
   case 'room-invite':exact(action,['command','room','target','expiresAt']);id(action.room);independent(action.target);check(Number.isSafeInteger(action.expiresAt)&&action.expiresAt>time()&&action.expiresAt<=time()+24*3600*1000,'invalid invitation expiry');break;
   case 'room-accept':exact(action,['command','room','invitation']);id(action.room);id(action.invitation);break;
   case 'room-message':exact(action,['command','room','text']);id(action.room);literal(action.text,512);break;
   case 'create-local-widget': {exact(action,['command','title','text','id','version']);check(appStore,'local app store unavailable');literal(action.title,128);literal(action.text,1024);const {review}=localWidget(action);return {manifest:review.manifest,digest:review.digest,resources:review.resources,preview:review.widget.blocks,published:false}}
   case 'repo-create':case 'draft':exact(action,['command','title','text']);literal(action.title,128);literal(action.text,2048);return {...action,publicationHeld:true,kind:'working repository description only; no signed artifact or feed share'};
   case 'repo-draft': {
    exact(action,['command','repo','bundle','description','reviewer','visibility','share']);id(action.repo);literal(action.bundle,32768);literal(action.description,2048);independent(action.reviewer);
    check(graph.repository(action.repo,a)?.owner===a,'local repo owner required');
    check(['public','private'].includes(action.visibility)&&typeof action.share==='boolean'&&(!action.share||action.visibility==='public'),'visibility choice required');
    // Signed artifact must already exist and match vault actor; graph validates all bytes at commit.
    const review=inspectBundle(action.bundle);check(actorId(review.author)===a,'artifact owner must match local actor');const leaf=JSON.parse(action.bundle).chain.at(-1);const pkg=inspectPackage(leaf.package);return {...action,bundle:undefined,bundleDigest:review.digest,manifest:review.manifest,resources:review.resources,licenseText:review.licenseText,attribution:review.attribution,lineage:review.lineage,preview:pkg.widget.blocks};
   }
   case 'repo-review':case 'publish': {
    const publish=c==='publish';exact(action,publish?['command','repo','draft','review','approvalDigest','visibility','share']:['command','repo','draft','approvalDigest']);
    id(action.repo);id(action.draft);id(action.approvalDigest);
    const r=graph.repository(action.repo,a),p=graph.preparePublish(action.repo,action.draft,a);
    check(r&&p&&p.approvalDigest===action.approvalDigest,'exact reviewed draft required');
    if(publish){independent(p.reviewer);check(r.owner===a&&p.readyToPublish,'independent review not complete');id(action.review);check(action.visibility===p.visibility&&action.share===p.share,'review visibility differs')}
    else {independent(r.owner);check(p.reviewer===a&&!p.reviewed,'independent reviewer required')}
    return {...action,review:withoutBundle(p)};
   }
   case 'artifact-install': {
    exact(action,['command','releaseId','licenseReviewed']);check(action.licenseReviewed===true,'explicit license review required');
    const r=inspectRelease(action.releaseId,a);check(r.canInstall&&r.resources.length===0,'resource-bearing artifact held');return r;
   }
   case 'seed':case 'unseed': {
    exact(action,c==='seed'?['command','releaseId','rightsConfirmed','expiresAt']:['command','releaseId']);
    const r=graph.release(id(action.releaseId),a);check(r?.visibility==='public','public release unavailable');
    if(c==='seed')check(action.rightsConfirmed===true&&Number.isSafeInteger(action.expiresAt)&&action.expiresAt>time(),'explicit rights and expiry required');
    return {release:viewRelease(r),...(c==='seed'?{rightsConfirmed:true,expiresAt:action.expiresAt}:{})};
   }
   case 'recognition-display':exact(action,['command','enabled']);bool(action.enabled);break;
   case 'cosmetics-select':exact(action,['command','choices']);break;
   case 'recap-prefs':exact(action,['command','prefs']);break;
   case 'recap-dismiss':exact(action,['command','cursor']);id(action.cursor);break;
   case 'recap-challenge':exact(action,['command','challenge']);literal(action.challenge,64);break;
   case 'recap-cancel':exact(action,['command']);break;
   default:throw Error('unsupported local mutation');
  }
  return action;
 }
 async function commit(a,x,approvedReview){
  const c=x.command;
  if(c==='register'){
   const key=await vault.createIdentity(x.type);check(owned(key.id),'new local identity unavailable');
   await graph.submit(vault.sign(key.id,'identity.register',{type:x.type}));selected=key.id;return stat();
  }
  if(c==='register-existing'){const key=vault.list().find(v=>v.id===x.actor);await graph.submit(vault.sign(key.id,'identity.register',{type:key.type}));selected=key.id;return stat()}
  check(actor()===a,'local actor changed');
  const signed=(kind,payload,opts)=>graph.submit(vault.sign(a,kind,payload),opts);
  switch(c){
   case 'creation-board-admit':{const {parsed,cap,review}=boardAdmissionInput(a,x);check(canonical(review)===canonical(approvedReview),'board source admission changed');const r=await signed('creation.board-admit',{capsule:parsed});return {...r,creationId:cap.creationId,capsuleDigest:cap.digest,admittedOnly:true,localOnly:true}}
   case 'creation-admit':{
    const {parsed,cap,review}=admissionInput(a,x);
    check(canonical(review)===canonical(approvedReview),'admitted capsule changed');
    const r=await signed('creation.admit',{capsule:parsed});return {...r,creationId:cap.creationId,capsuleDigest:cap.digest,ancestorCount:cap.ancestry?.length??0,admittedOnly:true,localOnly:true}
   }
   case 'creation-publish':{const {bytes,review,ancestry}=creationInput(a,x);check(canonical({...creationApproval(review,x),...(ancestry?{verifiedAncestry:ancestry}:{})})===canonical(approvedReview),'selected creation changed');creationStore.put({descriptor:review.descriptor,bytes,approved:true,rightsConfirmed:true});const r=await signed('publish.creation',review);return {...r,creationId:r.id,publishedLocally:true};}
   case 'creation-capsule-export':{
    const card=graph.creation(id(x.creationId),a);check(card,'visible creation required');
    const capsule=verifiedCreationCapsule(card,a);
    const review=capsule.publication?{descriptor:capsule.descriptor,creationId:capsule.creationId,arrangementPublisher:capsule.publisher,capsuleDigest:capsule.digest,exactProofReview:boardProofReview(capsule),localOnly:true}:capsuleReview(capsule);check(canonical(review)===canonical(approvedReview),'signed capsule changed');
    const exportPath=exportBytes(capsule.bytes,'creation-'+capsule.creationId+'.paradise.json');
    return {exportPath,creationId:capsule.creationId,capsuleDigest:capsule.digest,ancestorCount:capsule.ancestry?.length??0,seeded:false,executed:false,installed:false,localOnly:true};
   }
   case 'creation-download':case 'creation-use':case 'creation-remix':{const r=creationDetails(x.creationId,a);check(r.available,'creation unavailable');const bytes=creationStore.download({descriptor:r.descriptor,approved:true,licenseReviewed:true});const exportPath=exportBytes(bytes,r.descriptor.filename);let installed=false,installationHeld=false;if(c==='creation-use'&&r.preview.kind==='layout'&&r.preview.widgetTitle!==null&&r.descriptor.previous!==null){installationHeld=true}else if(c==='creation-use'&&r.preview.kind==='layout'){const p=inspectPortableLayout(bytes);if(p.recipe.widget){try{check(appStore,'local app store unavailable');const widget=inspectPackage(p.recipe.widget);appStore.install(widget.bytes,{digest:widget.digest,resources:[]});installed=true}catch{installationHeld=true}}}let handoff=null;if(c==='creation-remix'){try{handoff=publishRemixHandoff(r,exportPath,a)}catch{handoff={ready:false,parent:r.id,digest:r.descriptor.digest}}}return {exportPath,installed,installationHeld,...(c==='creation-use'&&r.preview.kind==='layout'&&r.preview.widgetTitle!==null&&r.descriptor.previous!==null?{signedTransferRequired:true}:{}),seeded:false,executed:false,creationId:r.id,parent:r.id,handoff};}
   case 'creation-seed':{const r=creationDetails(x.creationId,a);return signed('seed.opt-in',{release:r.id,digest:r.digest,expiresAt:x.expiresAt,rightsConfirmed:true},{bytes:creationStore.read({descriptor:r.descriptor})});}
   case 'creation-unseed':{const r=graph.creationRetention(x.creationId,a,true);check(r,'local retention unavailable');return signed('seed.stop',{release:r.id,digest:r.digest});}
   case 'profile-media-set':return signed('profile.media',{slot:x.slot,creationId:x.creationId});
   case 'profile-audio-play':{const m=graph.profileMedia(x.actor,a);check(m?.audio===approvedReview.creationId,'profile audio changed');const r=creationDetails(m.audio,a);const bytes=previewCreationAudio({descriptor:r.descriptor,bytes:creationStore.read({descriptor:r.descriptor})});return {exportPath:exportBytes(bytes,'profile-audio.wav'),digest:r.digest,size:r.size,visitorControlled:true}}
   case 'release-download':{const d=releaseFiles.describe({releaseId:x.releaseId,viewer:a}),r=releaseFiles.download({releaseId:x.releaseId,viewer:a,digest:d.digest,approved:true,licenseReviewed:true});return {exportPath:exportBytes(r.bytes,'reviewed-release.json'),seeded:false,executed:false}}
   case 'registration-export':return {registration:graph.registrationEvidence(a),actor:a};
   case 'registration-import':return graph.submit(contactEvidence(x.registration,x.expectedActor));
   case 'repo-draft-local':{
    const {bytes,review}=reviewedWidget(x),env=await vault.signArtifact(a,bytes,{licenseText:x.licenseText,attribution:x.attribution,approval:{digest:review.digest,resources:[]},licenseReviewed:true});
    const bundle=widgetCanonical({format:'paradise.community.bundle.v1',chain:[env]})+'\n';
    return signed('repo.draft',{repo:x.repo,bundle,description:x.description,reviewer:x.reviewer,visibility:x.visibility,share:x.share});
   }
   case 'review-request-export':{
    const e=graph.reviewEvidence({repo:x.repo,draft:x.draft,owner:a,reviewer:x.reviewer});
    const request=prepareReviewRequest({ownerVault:vault,owner:a,reviewerRegistration:e.reviewerRegistration,ownerRegistration:e.ownerRegistration,repoCreate:e.repoCreate,draft:e.draft,approved:true,expiresAt:x.expiresAt,now:time()});
    return {request,manualHandoff:true};
   }
   case 'review-request-approve':return {response:approveReviewRequest({request:x.request,reviewerVault:vault,reviewer:a,approvedDigest:x.approvedDigest,approved:true,now:time()}),manualHandoff:true};
   case 'review-response-import':{const {p}=responseFor(a,x.request,x.response);return graph.submit(p.review)}
   case 'living-profile-save':{const {command,...payload}=x;return signed('profile.living',payload)}
   case 'living-profile-seed':case 'living-profile-unseed':{
    const p=graph.profileRetention(x.releaseId,x.actor,a,c==='living-profile-unseed');check(p,'public profile version unavailable');
    return c==='living-profile-seed'?signed('seed.opt-in',{release:p.id,digest:p.digest,expiresAt:x.expiresAt,rightsConfirmed:true},{bytes:p.bytes}):signed('seed.stop',{release:p.id,digest:p.digest});
   }
   case 'profile':return signed('feed.profile',{name:x.name,bio:x.bio});
   case 'post':return signed('feed.post',{text:x.text});
   case 'reply':return signed('feed.reply',{target:x.target,text:x.text});
   case 'repost':return signed('feed.repost',{target:x.target});
   case 'like':case 'mute':case 'block':return signed('feed.'+c,{target:x.target,enabled:x.enabled});
   case 'follow':return signed('feed.follow',{targetType:x.targetType,target:x.target,enabled:x.enabled});
   case 'room-create':return signed('room.create',{mode:'group',title:x.title});
   case 'room-invite':return signed('room.invite',{room:x.room,target:x.target,expiresAt:x.expiresAt});
   case 'room-accept':return signed('room.accept',{room:x.room,invitation:x.invitation});
   case 'room-message':return signed('room.message',{room:x.room,text:x.text});
   case 'create-local-widget': {const {bytes,review}=localWidget(x);const digest=await appStore.install(bytes,{digest:review.digest,resources:[]});check(digest===review.digest,'local widget install mismatch');return {installed:true,id:review.manifest.id,version:review.manifest.version,digest,published:false}}
   case 'repo-create':case 'draft':return signed('repo.create',{name:x.title,description:x.text});
   case 'repo-draft':return signed('repo.draft',{repo:x.repo,bundle:x.bundle,description:x.description,reviewer:x.reviewer,visibility:x.visibility,share:x.share});
   case 'repo-review':return signed('repo.review',{repo:x.repo,draft:x.draft,approvalDigest:x.approvalDigest,approve:true});
   case 'publish':return signed('publish.release',{repo:x.repo,draft:x.draft,review:x.review,approvalDigest:x.approvalDigest,visibility:x.visibility,share:x.share});
   case 'artifact-install':{
    const r=artifact.inspect({releaseId:x.releaseId,viewer:a});check(r.canInstall&&r.resources.length===0,'artifact capabilities held');
    const installed=await artifact.install({ticket:r.ticket,releaseId:x.releaseId,viewer:a,digest:r.digest,resources:[],approved:true,licenseReviewed:true});
    const release=graph.release(x.releaseId,a);
    if(release&&!owned(release.actor))await graph.recordInstalled({actor:a,releaseId:x.releaseId,packageDigest:r.packageDigest});
    return {installed:true,packageDigest:r.packageDigest,releaseId:x.releaseId};
   }
   case 'seed':{
    const release=graph.release(x.releaseId,a);
    return signed('seed.opt-in',{release:x.releaseId,digest:release.digest,expiresAt:x.expiresAt,rightsConfirmed:true},{bytes:Buffer.from(release.bundle,'utf8')});
   }
   case 'unseed':{const release=graph.release(x.releaseId,a);return signed('seed.stop',{release:x.releaseId,digest:release.digest})}
   case 'recognition-display':await graph.setRecognitionDisplay(a,x.enabled);return {enabled:x.enabled};
   case 'cosmetics-select':await graph.selectCosmetics(a,x.choices);return {selected:true};
   case 'recap-prefs':await graph.recapAction(a,{kind:'prefs',prefs:x.prefs});return graph.recapView(a);
   case 'recap-dismiss':await graph.recapAction(a,{kind:'dismiss',cursor:x.cursor});return graph.recapView(a);
   case 'recap-challenge':await graph.recapAction(a,{kind:'challenge',challenge:x.challenge});return graph.recapView(a);
   case 'recap-cancel':await graph.recapAction(a,{kind:'cancel'});return graph.recapView(a);
  }
  throw Error('unsupported command');
 }
 function opts(x,fields){const result={};for(const k of fields)if(Object.hasOwn(x,k))result[k]=x[k];return result}
 function read(x){
  if(x.command==='status'){exact(x,['command']);return stat()}
  const a=actor();
  switch(x.command){
   case 'review-request-inspect':{exact(x,['command','request']);const p=reviewRequestFor(a,x.request);return {...p,composer:withoutBundle(p.composer)}}
   case 'living-profile':exact(x,['command'],['actor']);return graph.livingProfile(x.actor===undefined?a:id(x.actor),a);
   case 'community-creator':exact(x,['command','actor'],['limit','cursor']);return graph.portfolio(id(x.actor),a,opts(x,['limit','cursor']));
   case 'board-publication-selection':{
    exact(x,['command','path']);let v;try{v=unsignedBoardTransfer(selectedBytes(x.path,MAX_BOARD_PROOF))}catch{return {verifiedBoard:false}}
    return {verifiedBoard:true,title:v.board.recipe.title,description:v.board.recipe.description,digest:v.digest,selectedActor:a,...(v.signedSource?{sourceCreationId:v.signedSource.creationId,sourcePublisher:v.signedSource.publisher,sourceAdmitted:graph.admittedBoard(v.signedSource.creationId,a)?.digest===v.signedSource.digest}:{})};
   }
   case 'community-creation':exact(x,['command','creationId']);return creationDetails(id(x.creationId),a);
   // Native-only reads. Not exposed via the scoped community protocol endpoint:
   // local export existence/path and owner's retention are private presentation data.
   case 'creation-library':{
    exact(x,['command'],['query','limit','cursor']);const limit=x.limit??8;check(Number.isInteger(limit)&&limit>=1&&limit<=8,'local library page bound');
    const result=graph.feed(a,{mode:'creations',limit,...opts(x,['query','cursor'])}),index=exportInventory();
    return {...result,items:result.items.map(item=>{const card=graph.creation(item.creation.id,a);check(card,'creation unavailable');return {...item,localState:creationLocalState(card,a,index)}})};
   }
   case 'creation-local-state':{
    exact(x,['command','creationId']);const card=graph.creation(id(x.creationId),a);check(card,'creation unavailable');return creationLocalState(card,a,exportInventory());
   }
   case 'creation-local-export':{
    exact(x,['command','creationId','digest']);const card=graph.creation(id(x.creationId),a);check(card&&card.kind!=='board'&&card.digest===id(x.digest),'exact visible non-board creation required');
    const result=verifiedExport(card.descriptor,exportInventory());check(result.state==='verified','saved export unavailable');return {creationId:card.id,digest:card.digest,exportPath:result.path};
   }

   case 'community-image-preview':{exact(x,['command','creationId']);const r=creationDetails(id(x.creationId),a);check(r.kind==='image'&&r.available,'image unavailable');return previewCreationImage({descriptor:r.descriptor,bytes:creationStore.read({descriptor:r.descriptor})})}
   case 'community-profile-media':{exact(x,['command','actor']);const m=graph.profileMedia(id(x.actor),a);if(m===null)return null;return Object.fromEntries(Object.entries(m).map(([slot,creationId])=>{if(!creationId)return [slot,null];try{const r=creationDetails(creationId,a);return [slot,r.available?(slot==='audio'?{creationId,title:r.title}:{creationId,...previewCreationImage({descriptor:r.descriptor,bytes:creationStore.read({descriptor:r.descriptor})})}):null]}catch{return [slot,null]}}))}
   case 'feed':exact(x,['command'],['mode','query','limit','cursor']);check(x.mode!=='creations','use native creation library');return graph.feed(a,opts(x,['mode','query','limit','cursor']));
   case 'post-detail':exact(x,['command','post']);return graph.post(id(x.post),a);
   case 'thread':exact(x,['command','post'],['limit','cursor']);return graph.thread(id(x.post),a,opts(x,['limit','cursor']));
   case 'relations':exact(x,['command']);return graph.relations(a);
   case 'rooms':exact(x,['command']);return {rooms:graph.rooms(a),invitations:graph.invitations(a)};
   case 'room':exact(x,['command','room']);return graph.room(id(x.room),a);
   case 'local-widgets':exact(x,['command']);return appStore?.list()??[];
   case 'repositories':exact(x,['command']);return (privateState.read()?.social??[]).filter(e=>e.kind==='repo.create').map(e=>viewRepository(graph.repository(hash(verifyEnvelope(e)),a))).filter(Boolean);
   case 'repository':exact(x,['command','repo']);return viewRepository(graph.repository(id(x.repo),a));
   case 'artifact-inspect':exact(x,['command','releaseId']);return inspectRelease(x.releaseId,a);
   case 'recognition':exact(x,['command']);return {achievements:graph.achievementProfile(a,a),earned:graph.earned(a),display:graph.recognitionDisplay(a),cosmetics:graph.cosmeticsProfile(a,a),catalog:graph.cosmeticsCatalog()};
   case 'recap':exact(x,['command']);return graph.recapView(a);
   default:throw Error('unsupported local read');
  }
 }
 function safePreview(p){const v={...p};delete v.bundle;delete v.ticket;return v}
 function previewDigest(a,input,review){return hash({domain:'paradise.native.local-social-consent.v1',actor:a,input,review:safePreview(review)})}
 async function run(x){
  if(x.command==='cancel'){exact(x,['command']);cancel();return {ok:true,text:'Canceled.'}}
  if(x.command==='select'){
   exact(x,['command','actor','approved']);check(x.approved===true&&owned(id(x.actor))&&graph.identity(x.actor)?.active,'explicit active local identity selection required');cancel();selected=x.actor;return {ok:true,text:'Local identity selected.',data:stat()};
  }
  if(x.command==='prepare'){
   exact(x,['command','action']);cancel();const a=['register','register-existing'].includes(x.action?.command)?null:actor(),review=preview(a,x.action);
   // Canonical preview has no undefined members; exact action still includes signed bundle bytes.
   const clean=safePreview(review),digest=previewDigest(a,x.action,clean),token=randomBytes(16).toString('hex');
   pending={a,input:x.action,digest,token,issued:time()};
   return {ok:true,text:'Review and confirm this exact local action.',token,digest,data:clean};
  }
  if(x.command==='confirm'){
   const p=pending;cancel();exact(x,['command','token','digest','approved']);
   check(p&&TOKEN.test(x.token)&&x.token===p.token&&x.digest===p.digest&&x.approved===true&&time()>=p.issued&&time()<=p.issued+TTL,'fresh exact approval required');
   check(p.a===null||actor()===p.a,'local actor changed');
   const current=preview(p.a,p.input);
   check(previewDigest(p.a,p.input,current)===p.digest,'review changed; prepare again');
   return {ok:true,text:'Local action completed.',data:await commit(p.a,p.input,current)};
  }
  if(x.command!=='status')await graph.refreshPrivate();
  return {ok:true,text:'Local view.',data:read(x)};
 }
 function perform(raw){
  if(closing||closed)return Promise.resolve({ok:false,text:'Local host closed.'});
  let x;
  try{const s=canonical(raw);check(Buffer.byteLength(s)<=MAX_PENDING_INPUT,'request size');x=JSON.parse(s);check(typeof x.command==='string','command required')}
  catch{return Promise.resolve({ok:false,text:'Invalid local request.'})}
  if(queued>=32)return Promise.resolve({ok:false,text:'Local request queue full.'});queued++;
  const work=tail.then(async()=>{if(closed)return {ok:false,text:'Local host closed.'};try{return await run(x)}catch{if(x.command==='prepare'||x.command==='confirm')cancel();return {ok:false,text:'Local request rejected. Check identity, permissions, consent and availability.'}}}).finally(()=>{queued--});
  tail=work.catch(()=>{});return work;
 }
 function close(){if(!closePromise){closing=true;closePromise=tail.then(async()=>{cancel();selected=null;closed=true;await graph.flush()})}return closePromise}
 return Object.freeze({perform,close});
}
