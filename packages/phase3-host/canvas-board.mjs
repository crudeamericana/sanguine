import {canvasExportReceipt} from '../app-framework/portable-layout.mjs';
// Private display board v2/v3. Bounded inert snapshots only; no runtime authority.
import {randomBytes,createHash} from 'node:crypto';
import {join} from 'node:path';
import {createPortableBoard,inspectPortableBoard,remixPortableBoard} from '../app-framework/portable-board.mjs';
import {inspectPackage} from '../app-framework/protocol.mjs';
import {canonical} from '../app-framework/protocol.mjs';
import {checkedRect,defaultRect} from '../app-framework/board-geometry.mjs';
import {applyBoardActions,inspectBoardProposal} from '../app-framework/board-actions.mjs';
import {createBoardHistory} from './board-history.mjs';
import {boardProofReview,inspectBoardProof,makeBoardRemix,makeSignedBoardRemix,addedBoardOrigins,MAX_BOARD_PROOF} from '../social-network/board-transfer.mjs';
const HEADER='paradise-canvas-board-v2\n',HEADER3='paradise-canvas-board-v3\n', SEP='\x1e', MAX=5000, H=/^[a-f0-9]{64}$/, SLOT=/^[a-f0-9]{32}$/;
const check=(ok,m='invalid canvas board')=>{if(!ok)throw Error(m)};
const hash=x=>createHash('sha256').update(x).digest('hex');
const enc=x=>canonical(x)+'\n';
const exact=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
function text(t){check(typeof t==='string'&&t.trim()&&Buffer.byteLength(t)<=1024&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(t)&&Buffer.from(t).toString('utf8')===t);return t}
export function encodeBoard(rows){
 check(Array.isArray(rows)&&rows.length<=4);const seen=new Set(),v3=rows.some(r=>Object.hasOwn(r,'rect'));
 const raw=(v3?HEADER3:HEADER)+rows.map(r=>{check(exact(r,['id','digest','size','text',...(v3?['rect']:[])])&&typeof r.id==='string'&&SLOT.test(r.id)&&typeof r.digest==='string'&&H.test(r.digest)&&['compact','expanded'].includes(r.size)&&!seen.has(r.id));seen.add(r.id);const rect=v3?checkedRect(r.rect):null;return r.id+'\n'+r.digest+'\n'+r.size+'\n'+(rect?[rect.x,rect.y,rect.w,rect.h].join(',')+'\n':'')+text(r.text)+SEP}).join('');
 check(Buffer.byteLength(raw)<=MAX);return raw;
}
export function decodeBoard(raw){
 const v3=typeof raw==='string'&&raw.startsWith(HEADER3);check(typeof raw==='string'&&Buffer.byteLength(raw)<=MAX&&(v3||raw.startsWith(HEADER)));
 const body=raw.slice((v3?HEADER3:HEADER).length);if(!body){check(!v3,'empty v3 board is not canonical');return []}
 check(body.endsWith(SEP));const rows=body.slice(0,-1).split(SEP).map(s=>{const a=s.indexOf('\n'),b=s.indexOf('\n',a+1),c=s.indexOf('\n',b+1);check(a>0&&b>a&&c>b);let start=c+1,rect;if(v3){const d=s.indexOf('\n',start);check(d>start);const parts=s.slice(start,d).split(',');check(parts.length===4&&parts.every(x=>/^(0|[1-9][0-9]{0,3})$/.test(x)));const [x,y,w,h]=parts.map(Number);rect=checkedRect({x,y,w,h});start=d+1}return {id:s.slice(0,a),digest:s.slice(a+1,b),size:s.slice(b+1,c),text:s.slice(start),...(rect?{rect}:{})}});check(encodeBoard(rows)===raw);return rows;
}
export function createCanvasBoard({root,workspace,store,privateRead,atomic,remove,readSelected,exportPrivate,buildVerifiedBoard,preflightRetention,retainVerifiedBoard,readRetainedBoard,guardSignedArrangement=async()=>{},guardUnsignedExport=async()=>{},guardDraftInstall=async()=>{},now=Date.now}){
 const path=workspace&&join(workspace,'canvas-board.txt');let ticket=null,remix=null;
 const reply=(message,extra={})=>({ok:true,count:0,text:message,...extra});
 async function current(){check(path,'workspace unavailable');const raw=await privateRead(path,MAX,true);return {raw,rows:raw===null?[]:decodeBoard(raw)}}
 const history=createBoardHistory({root,privateRead,atomic,decodeBoard,encodeBoard,now});
 // Bind authoritative revision to the durable edit head, not just identical
 // projection bytes. A→B→A must not make an older proposal current again.
 const revision=(raw,state)=>hash(enc(state?{raw,head:state.previous?.entryId??null}:{raw}));
 async function checked(){const c=await current(),state=await history.read(c.raw);return {c:{...c,revision:revision(c.raw,state)},state}}
 const rowsWithGeometry=rows=>rows.map((r,i)=>({...r,rect:r.rect??defaultRect(i)}));
 const itemRows=rows=>rowsWithGeometry(rows).map(r=>({...r,title:r.text.split('\n')[0]}));
 function status(c,state){return reply(c.raw===null?'Your original Canvas is unchanged. Add a reviewed tool to start a board.':c.rows.length+' tools on Canvas.',{boardItems:itemRows(c.rows),boardRevision:revision(c.raw,state),boardPrevious:!!state.previous,boardActive:c.raw!==null,boardHistory:state.previous?history.summary(state):[]})}
 function detail(raw){return raw===null?'Original Canvas':rowsWithGeometry(decodeBoard(raw)).map(r=>r.id+' · '+r.digest+' · '+r.size+' · '+JSON.stringify(r.rect)+' · '+r.text).join('\n\n')||'Empty board'}
 function review(before,after,description,extra={},metadata={actor:'human',kind:'batch',undoOf:null},observedRevision=null){
  check(Buffer.byteLength(description)<=32000,'complete board review too large');const issued=now();check(Number.isSafeInteger(issued)&&issued>=0&&issued<=Number.MAX_SAFE_INTEGER-120000);
  const display=description+'\nReview source: '+(metadata.actor==='proposal'?'Selected external proposal (producer unverified)':'Local review')+' · '+metadata.kind+'\nBefore:\n'+detail(before)+'\nAfter:\n'+detail(after);
  // The native confirmation pane accepts complete UTF-8 review text up to
  // 40,000 bytes and a 50,000-byte JSON line. Never mint an exact approval
  // ticket if the complete before/after or portable recipe cannot be shown.
  check(Buffer.byteLength(display)<=40000&&Buffer.byteLength(JSON.stringify(reply(display,{reviewTicket:'0'.repeat(32),reviewDigest:'0'.repeat(64)})))+1<=50000,'complete board review does not fit');
  const digest=hash(enc({format:'paradise.board-review.v2',before,after,extra,metadata,observedRevision}));
  ticket={id:randomBytes(16).toString('hex'),digest,before,after,issued,extra,metadata,observedRevision};
  return reply(display,{reviewTicket:ticket.id,reviewDigest:digest})
 }
 function projected(appId){const p=store.projection(appId);check(H.test(p.digest));return {digest:p.digest,text:text(p.text)}}
 function candidate(c,actions,kind,actor='human'){
  const plan=applyBoardActions(c.rows,actions,{resolveApp:projected,newId:()=>randomBytes(16).toString('hex')});
  const after=encodeBoard(plan.rows);
  // Preserve the exact absent legacy projection on true no-op transactions.
  const raw=c.raw===null&&plan.rows.length===0?null:after;
  const label=actor==='proposal'?'Review selected external board proposal (producer unverified).':'Review the private board change.';
  return review(c.raw,raw,label+' No execution, new permissions or publishing.',{added:plan.added},{actor,kind,undoOf:null},c.revision);
 }
 function verifyAdded(added){for(const b of added??[]){const p=projected(b.appId);check(p.digest===b.digest&&p.text===b.text,'reviewed installed tool changed; review again')}}
 function draftRows(v){return rowsWithGeometry(v.recipe.widgets.map(w=>{const p=inspectPackage(w.widget);return {id:w.id,digest:w.digest,size:w.size,text:p.manifest.title+'\n'+p.widget.blocks.map(b=>b.text).join('\n'),...(w.rect?{rect:w.rect}:{})}}))}
 function draftStatus(){check(remix,'open a shared board draft');return reply('Private editable board remix · source '+remix.parent,{boardDraft:true,boardItems:itemRows(remix.rows),boardRevision:revision(encodeBoard(remix.rows))})}
 function stageRemix(portable,parent){ticket=null;remix={portable,parent,rows:draftRows(portable)};return draftStatus()}
 function childRecipe(m,selected){
  const original=remix.portable.recipe,widgets=selected.map(r=>{const w=original.widgets.find(w=>w.id===r.id);check(w&&w.digest===r.digest,'original widget missing');return {...w,rect:r.rect,size:r.size}});
  return remixPortableBoard(remix.portable.bytes,{title:m.title,description:m.description,author:m.author,license:'CC0-1.0',rightsConfirmed:true,widgets})
 }
 function selectedPortable(selected,m){
  const spatial=selected.some(r=>r.rect);
  const portable=createPortableBoard({format:spatial?'paradise.layout.v3':'paradise.layout.v2',title:m.title,description:m.description,author:m.author,license:'CC0-1.0',rightsConfirmed:true,widgets:selected.map(r=>({id:r.id,size:r.size,digest:r.digest,widget:store.packageByDigest(r.digest),...(spatial?{rect:r.rect}:{})})),...(spatial?{provenance:{kind:'unsigned-local-claim',parents:[]}}:{})});
  for(const r of selected){const p=inspectPackage(portable.recipe.widgets.find(w=>w.id===r.id).widget);check(r.text===p.manifest.title+'\n'+p.widget.blocks.map(b=>b.text).join('\n'),'board snapshot differs from recipe')}
  return portable;
 }
 async function perform(m){
  if(m.kind==='canvas-board-remix-cancel'){ticket=null;remix=null;const {c,state}=await checked();return status(c,state)}
  if(m.kind==='canvas-board-remix-geometry'){
   ticket=null;check(remix&&exact(m,['kind','id','rect','expectedRevision'])&&m.expectedRevision===revision(encodeBoard(remix.rows)),'draft changed; refresh before arranging');
   const i=remix.rows.findIndex(r=>r.id===m.id);check(i>=0);remix.rows[i]={...remix.rows[i],rect:checkedRect(m.rect)};return draftStatus()
  }
  if(m.kind==='canvas-board-remix-export-review'||m.kind==='canvas-board-remix-promote-review'){
   ticket=null;check(remix,'open a shared board draft');const {c}=await checked();
   const exporting=m.kind==='canvas-board-remix-export-review';
   let selected,portable;
   if(exporting){check(exact(m,['kind','ids','title','description','author','rightsConfirmed'])&&m.rightsConfirmed===true&&Array.isArray(m.ids)&&m.ids.length>0&&m.ids.length<=4&&new Set(m.ids).size===m.ids.length);selected=remix.rows.filter(r=>m.ids.includes(r.id));check(selected.length===m.ids.length);await guardUnsignedExport(selected.map(r=>r.digest));portable=childRecipe(m,selected)}
   else{check(exact(m,['kind']));selected=remix.rows;portable=childRecipe({title:remix.portable.recipe.title,description:remix.portable.recipe.description,author:remix.portable.recipe.author},selected)}
   return review(c.raw,exporting?c.raw:encodeBoard(selected),'Review original source '+remix.parent+'; exact attributed board recipe. Nothing publishes automatically.\n'+portable.bytes,exporting?{export:portable.bytes,digest:portable.digest,previous:remix.parent}:{import:portable.bytes,digest:portable.digest},{actor:'human',kind:'remix',undoOf:null},c.revision)
  }
  if(m.kind==='canvas-board-cancel'){ticket=null;return reply('Board review canceled.')}
  if(m.kind==='canvas-board-status'){const {c,state}=await checked();return status(c,state)}
  if(m.kind==='canvas-board-agent-review'){
   ticket=null;check(exact(m,['kind','path']),'invalid selected board proposal');
   const {c}=await checked(),bytes=await readSelected(m.path,8192),raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
   const proposal=inspectBoardProposal(JSON.parse(raw));
   check(raw===canonical(proposal)||raw===enc(proposal),'noncanonical board proposal');
   check(proposal.expectedRevision===c.revision,'board revision changed; refresh before arranging');
   return candidate(c,proposal.actions,'batch','proposal');
  }
  if(m.kind==='canvas-board-review'){
   ticket=null;const {c,state}=await checked();
   switch(m.action){
    case 'add':check(exact(m,['kind','action','appId']));return candidate(c,[{action:m.action,appId:m.appId}],'add');
    case 'up':case 'down':case 'resize':case 'remove':check(exact(m,['kind','action','id']));return candidate(c,[{action:m.action,id:m.id}],m.action);
    case 'geometry':check(exact(m,['kind','action','id','rect','expectedRevision'])&&m.expectedRevision===c.revision,'board revision changed; refresh before arranging');return candidate(c,[{action:'geometry',id:m.id,rect:m.rect}],'geometry');
    case 'batch':check(exact(m,['kind','action','expectedRevision','actions'])&&m.expectedRevision===c.revision,'board revision changed; refresh before arranging');return candidate(c,m.actions,'batch');
    case 'legacy':check(exact(m,['kind','action'])&&c.raw!==null,'original Canvas already visible');return review(c.raw,null,'Return to the original Canvas. Installed tools stay unchanged.',{},{actor:'human',kind:'legacy',undoOf:null},c.revision);
    case 'restore':check(exact(m,['kind','action'])&&state.previous,'no previous board');return review(c.raw,state.previous.before,'Review restoring the prior board.',{},{actor:'human',kind:'restore',undoOf:null},c.revision);
    case 'undo':{
     check(exact(m,['kind','action','expectedRevision','entryId'])&&m.expectedRevision===c.revision&&typeof m.entryId==='string'&&SLOT.test(m.entryId),'board revision changed or invalid history entry');
     const after=history.undo(state,c.raw,m.entryId);
     return review(c.raw,after,'Review undoing this exact board change. Unrelated later edits are preserved.',{},{actor:'human',kind:'undo',undoOf:m.entryId},c.revision);
    }
    default:throw Error('invalid board action');
   }
  }
  if(m.kind==='canvas-board-proof-remix-origins'){
   ticket=null;const {c}=await checked();check(!remix&&exact(m,['kind','sourceDigest','expectedRevision','ids'])&&m.expectedRevision===c.revision&&Array.isArray(m.ids)&&m.ids.length>0&&m.ids.length<=4&&new Set(m.ids).size===m.ids.length,'exact current board revision required');
   const selected=rowsWithGeometry(c.rows).filter(r=>m.ids.includes(r.id));check(selected.length===m.ids.length,'unknown selected board tool');
   const source=await readRetainedBoard(m.sourceDigest);await guardSignedArrangement(selected,source);
   const v=await buildVerifiedBoard(selectedPortable(selected,{title:'Origin selection',description:'Exact selected board slots',author:'Local review'})),added=addedBoardOrigins(source,v);
   check(source.publication||added.length===0,'added slots require a signed arrangement source');
   if(source.publication)makeSignedBoardRemix(source.bytes,v.bytes,added);
   const addedOrigins=added.map(a=>{const p=v.placements.find(p=>p.slotId===a.slotId);return {...a,title:p.title,publisher:p.publisherKeyFingerprint}});
   return reply('Select exact signed CC0 origins for new slots. No placement or publication.',{addedOrigins,boardRevision:c.revision});
  }
  if(m.kind==='canvas-board-export-review'||m.kind==='canvas-board-proof-export-review'||m.kind==='canvas-board-proof-remix-review'){
   ticket=null;const {c}=await checked();check(exact(m,['kind','ids','title','description','author','rightsConfirmed',...(m.kind==='canvas-board-proof-remix-review'?['sourceDigest','expectedRevision',...(Object.hasOwn(m,'addedOrigins')?['addedOrigins']:[])]:[])])&&m.rightsConfirmed===true&&Array.isArray(m.ids)&&m.ids.length>0&&m.ids.length<=4&&new Set(m.ids).size===m.ids.length);
   const attributed=m.kind==='canvas-board-proof-remix-review',verified=m.kind!=='canvas-board-export-review',selected=(verified?rowsWithGeometry(c.rows):c.rows).filter(r=>m.ids.includes(r.id));check(selected.length===m.ids.length,'unknown selected board tool');if(verified){check(!remix,'private board draft cannot export a verified transfer')}else await guardUnsignedExport(selected.map(r=>r.digest));
   const portable=selectedPortable(selected,m);
   if(verified){check(typeof buildVerifiedBoard==='function','verified board proof unavailable');let v=await buildVerifiedBoard(portable);
    if(!attributed)await guardSignedArrangement(selected);
    if(attributed){check(m.expectedRevision===c.revision,'board revision changed; refresh before remix review');const source=await readRetainedBoard(m.sourceDigest);check(source.publication||m.addedOrigins===undefined||Array.isArray(m.addedOrigins)&&m.addedOrigins.length===0,'added origins require signed source');await guardSignedArrangement(selected,source);v=source.publication?makeSignedBoardRemix(source.bytes,v.bytes,m.addedOrigins):makeBoardRemix(source.bytes,v.bytes)}
    return review(c.raw,c.raw,boardProofReview(v)+'\nSave an inert transfer file only.',{verifiedBoard:portable.bytes,proofDigest:v.digest,...(attributed?{remixSource:m.sourceDigest,...(Object.hasOwn(m,'addedOrigins')?{addedOrigins:m.addedOrigins}:{})}:{})},{actor:'human',kind:attributed?'remix':'batch',undoOf:null},c.revision)}
   return review(c.raw,c.raw,'Export only the selected CC0 widgets as a portable board file. Nothing published.\n'+portable.bytes,{export:portable.bytes,digest:portable.digest},{actor:'human',kind:'batch',undoOf:null},c.revision);
  }
  if(m.kind==='canvas-board-proof-retain-review'){
   ticket=null;check(!remix&&exact(m,['kind','path']),'select exact verified board transfer');
   const {c}=await checked(),v=inspectBoardProof(await readSelected(m.path,MAX_BOARD_PROOF));await preflightRetention(v);
   return review(c.raw,c.raw,'Keep exact verified transfer and original signed proofs privately. No tool installation or placement.\n\n'+boardProofReview(v),{retainPath:m.path,proofDigest:v.digest},{actor:'human',kind:'batch',undoOf:null},c.revision);
  }
  if(m.kind==='canvas-board-proof-place-review'){
   ticket=null;check(!remix&&exact(m,['kind','digest']),'select exact retained board');
   const {c}=await checked();check(c.rows.length===0,'Canvas already contains tools; no board overwrite. Keep this transfer for later.');
   const v=await readRetainedBoard(m.digest),items=v.board.recipe.widgets.map(w=>({bytes:w.widget,approval:{digest:w.digest,resources:[]}})),plan=store.planMissingBatch(items);
   const after=encodeBoard(draftRows(v.board));
   return review(c.raw,after,'Place this exact retained board into the empty Canvas. Original legacy view is preserved. Install absent inert tools: '+(plan.missing.join(', ')||'none')+'; reuse exact active tools: '+(plan.reused.join(', ')||'none')+'. If interrupted, approved tools may remain saved; no automatic placement resumes.\n\n'+boardProofReview(v),{placeDigest:v.digest,storeRevision:plan.revision},{actor:'human',kind:'import',undoOf:null},c.revision);
  }
  if(m.kind==='canvas-board-import-review'){
   ticket=null;const {c}=await checked();check(exact(m,['kind','path']));
   const portable=inspectPortableBoard(await readSelected(m.path,128*1024));
   const rows=portable.recipe.widgets.map(w=>{const p=inspectPackage(w.widget);return {id:w.id,digest:w.digest,size:w.size,text:p.manifest.title+'\n'+p.widget.blocks.map(b=>b.text).join('\n'),...(w.rect?{rect:w.rect}:{})}});
   return review(c.raw,encodeBoard(rows),'Review private board import. No program runs and no new permissions.\n'+portable.bytes,{import:portable.bytes,digest:portable.digest},{actor:'human',kind:'import',undoOf:null},c.revision);
  }
  if(m.kind==='canvas-board-apply'){
   const p=ticket;ticket=null;const t=now();check(exact(m,['kind','reviewTicket','reviewDigest','licenseReviewed'])&&p&&m.licenseReviewed===true&&m.reviewTicket===p.id&&m.reviewDigest===p.digest&&Number.isSafeInteger(t)&&t>=p.issued&&t<=p.issued+120000,'fresh board review required');const {c}=await checked();check(c.raw===p.before&&c.revision===p.observedRevision,'board changed; review again');
   if(p.extra.retainPath){
    const v=inspectBoardProof(await readSelected(p.extra.retainPath,MAX_BOARD_PROOF));check(v.digest===p.extra.proofDigest,'selected board transfer changed; review again');
    const retainedPath=await retainVerifiedBoard(v);return reply('Verified board and original proofs kept privately. Nothing installed or placed.',{retainedBoardDigest:v.digest,retainedBoardPath:retainedPath});
   }
   let placedBoardItems=null;
   if(p.extra.placeDigest){
    check(c.rows.length===0,'Canvas already contains tools; no board overwrite');
    const v=await readRetainedBoard(p.extra.placeDigest);check(encodeBoard(draftRows(v.board))===p.after,'retained board placement changed');
    placedBoardItems=v.board.recipe.widgets.map(w=>({bytes:w.widget,approval:{digest:w.digest,resources:[]}}));
    // Original proof bytes and index must already be durable and verified.
    // Store transaction rejects all existing-ID conflicts under its own lock.
    store.installMissingBatch(placedBoardItems,p.extra.storeRevision);
    const plan=store.planMissingBatch(placedBoardItems);check(plan.missing.length===0,'approved exact tools unavailable');
   }
   if(p.extra.verifiedBoard){
    const portable=inspectPortableBoard(p.extra.verifiedBoard);
    // Confirm verifies package bytes, exact board revision, origin index and
    // all proofs again rather than accepting the reviewed transfer blindly.
    for(const w of portable.recipe.widgets)check(canonical(store.packageByDigest(w.digest))===canonical(w.widget),'reviewed installed widget changed');
    let v=await buildVerifiedBoard(portable);if(p.extra.remixSource){const source=await readRetainedBoard(p.extra.remixSource);await guardSignedArrangement(portable.recipe.widgets.map(w=>({id:w.id,digest:w.digest})),source);v=source.publication?makeSignedBoardRemix(source.bytes,v.bytes,p.extra.addedOrigins):makeBoardRemix(source.bytes,v.bytes)}else await guardSignedArrangement(portable.recipe.widgets.map(w=>({id:w.id,digest:w.digest})));check(v.digest===p.extra.proofDigest,'verified board origin changed; review again');
    const exportPath=await exportPrivate(v.bytes,v.digest,true);return reply('Verified board transfer saved locally. Nothing installed, published, seeded or executed.',{exportPath});
   }
   if(p.extra.export){const portable=inspectPortableBoard(p.extra.export);check(portable.digest===p.extra.digest,'export changed');await guardUnsignedExport(portable.recipe.widgets.map(w=>w.digest));const exportPath=await exportPrivate(portable.bytes,portable.digest);return reply('Selected board saved locally. Nothing published.',{exportPath,canvasExport:canvasExportReceipt(portable,{exportPath,reviewDigest:p.digest,sourceRevision:p.observedRevision,previous:p.extra.previous??null})})}
   // Review consumes one exact candidate. Verify live active installed
   // versions again; a stale or disabled tool cannot silently enter Canvas.
   verifyAdded(p.extra.added);
   if(p.extra.import){const v=inspectPortableBoard(p.extra.import);check(v.digest===p.extra.digest,'import changed');await guardDraftInstall(v.recipe.widgets.map(w=>w.digest));store.installBatch(v.recipe.widgets.map(w=>({bytes:w.widget,approval:{digest:w.digest,resources:[]}})))}
   const after=p.after;
   const pending=await history.prepare({before:c.raw,after,...p.metadata});
   if(pending){
    // Revalidate immediately before the guarded private projection write.
    verifyAdded(p.extra.added);
    if(placedBoardItems){
     const v=await readRetainedBoard(p.extra.placeDigest);check(encodeBoard(draftRows(v.board))===after&&store.planMissingBatch(placedBoardItems).missing.length===0,'retained board proofs or tools changed');
    }
    if(after===null)await remove(workspace,path,c.raw);else await atomic(workspace,path,after,MAX,c.raw);
    const actual=await current();await history.commit(pending,actual.raw);
    return status(actual,await history.read(actual.raw));
   }
   // No-op (including identical import): do not touch board or history.
   const actual=await current();check(actual.raw===c.raw,'board changed; refresh');
   return status(actual,await history.read(actual.raw));

  }
  throw Error('invalid board request')
 }
 return {perform,stageRemix,cancel(){ticket=null;remix=null}};
}
