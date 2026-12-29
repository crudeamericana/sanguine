// Private display board v2. Bounded inert snapshots only; no runtime authority.
import {randomBytes,createHash} from 'node:crypto';
import {join} from 'node:path';
import {createPortableBoard,inspectPortableBoard,remixPortableBoard} from '../app-framework/portable-board.mjs';
import {inspectPackage} from '../app-framework/protocol.mjs';
import {canonical} from '../app-framework/protocol.mjs';
import {checkedRect,defaultRect} from '../app-framework/board-geometry.mjs';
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
export function createCanvasBoard({root,workspace,store,privateRead,atomic,remove,readSelected,exportPrivate,now=Date.now}){
 const path=workspace&&join(workspace,'canvas-board.txt'),journal=join(root,'board-history.json');let ticket=null,remix=null;
 const reply=(message,extra={})=>({ok:true,count:0,text:message,...extra});
 async function current(){check(path,'workspace unavailable');const raw=await privateRead(path,MAX,true);return {raw,rows:raw===null?[]:decodeBoard(raw)}}
 async function history(){const raw=await privateRead(journal,24000,true);if(raw===null)return null;const j=JSON.parse(raw);check(raw===enc(j)&&exact(j,['format','status','before','after'])&&j.format==='paradise.board-history.v1'&&['pending','committed'].includes(j.status));for(const b of [j.before,j.after])if(b!==null)decodeBoard(b);return j}
 async function checked(){let c=await current(),j=await history();if(j?.status==='pending'){if(c.raw===j.after){j={...j,status:'committed'};await atomic(root,journal,enc(j),24000)}else if(c.raw===j.before){j=null}else throw Error('ambiguous board write held')}return {c,j:j?.after===c.raw?j:null}}
 const revision=raw=>hash(enc({raw}));
 const rowsWithGeometry=rows=>rows.map((r,i)=>({...r,rect:r.rect??defaultRect(i)}));
 const itemRows=rows=>rowsWithGeometry(rows).map(r=>({...r,title:r.text.split('\n')[0]}));
 function status(c,j){return reply(c.raw===null?'Your original Canvas is unchanged. Add a reviewed tool to start a board.':c.rows.length+' tools on Canvas.',{boardItems:itemRows(c.rows),boardRevision:revision(c.raw),boardPrevious:!!j,boardActive:c.raw!==null})}
 function review(before,after,description,extra={}){check(Buffer.byteLength(description)<=32000,'complete board review too large');const issued=now();check(Number.isSafeInteger(issued)&&issued>=0&&issued<=Number.MAX_SAFE_INTEGER-120000);const digest=hash(enc({format:'paradise.board-review.v1',before,after,extra}));ticket={id:randomBytes(16).toString('hex'),digest,before,after,issued,extra};return reply(description+'\nBefore:\n'+(before===null?'Original Canvas':rowsWithGeometry(decodeBoard(before)).map(r=>r.size+' · '+JSON.stringify(r.rect)+' · '+r.text).join('\n\n'))+'\nAfter:\n'+(after===null?'Original Canvas':rowsWithGeometry(decodeBoard(after)).map(r=>r.size+' · '+JSON.stringify(r.rect)+' · '+r.text).join('\n\n')),{reviewTicket:ticket.id,reviewDigest:digest})}
 function draftRows(v){return rowsWithGeometry(v.recipe.widgets.map(w=>{const p=inspectPackage(w.widget);return {id:w.id,digest:w.digest,size:w.size,text:p.manifest.title+'\n'+p.widget.blocks.map(b=>b.text).join('\n'),...(w.rect?{rect:w.rect}:{})}}))}
 function draftStatus(){check(remix,'open a shared board draft');return reply('Private editable board remix · source '+remix.parent,{boardDraft:true,boardItems:itemRows(remix.rows),boardRevision:revision(encodeBoard(remix.rows))})}
 function stageRemix(portable,parent){ticket=null;remix={portable,parent,rows:draftRows(portable)};return draftStatus()}
 function childRecipe(m,selected){
  const original=remix.portable.recipe,widgets=selected.map(r=>{const w=original.widgets.find(w=>w.id===r.id);check(w&&w.digest===r.digest,'original widget missing');return {...w,rect:r.rect,size:r.size}});
  return remixPortableBoard(remix.portable.bytes,{title:m.title,description:m.description,author:m.author,license:'CC0-1.0',rightsConfirmed:true,widgets})
 }
 async function perform(m){
  if(m.kind==='canvas-board-remix-cancel'){ticket=null;remix=null;const {c,j}=await checked();return status(c,j)}
  if(m.kind==='canvas-board-remix-geometry'){
   ticket=null;check(remix&&exact(m,['kind','id','rect','expectedRevision'])&&m.expectedRevision===revision(encodeBoard(remix.rows)),'draft changed; refresh before arranging');
   const i=remix.rows.findIndex(r=>r.id===m.id);check(i>=0);remix.rows[i]={...remix.rows[i],rect:checkedRect(m.rect)};return draftStatus()
  }
  if(m.kind==='canvas-board-remix-export-review'||m.kind==='canvas-board-remix-promote-review'){
   ticket=null;check(remix,'open a shared board draft');const {c}=await checked();
   const exporting=m.kind==='canvas-board-remix-export-review';
   let selected,portable;
   if(exporting){check(exact(m,['kind','ids','title','description','author','rightsConfirmed'])&&m.rightsConfirmed===true&&Array.isArray(m.ids)&&m.ids.length>0&&m.ids.length<=4&&new Set(m.ids).size===m.ids.length);selected=remix.rows.filter(r=>m.ids.includes(r.id));check(selected.length===m.ids.length);portable=childRecipe(m,selected)}
   else{check(exact(m,['kind']));selected=remix.rows;portable=childRecipe({title:remix.portable.recipe.title,description:remix.portable.recipe.description,author:remix.portable.recipe.author},selected)}
   return review(c.raw,exporting?c.raw:encodeBoard(selected),'Review original source '+remix.parent+'; exact attributed board recipe. Nothing publishes automatically.\n'+portable.bytes,exporting?{export:portable.bytes,digest:portable.digest}:{import:portable.bytes,digest:portable.digest})
  }
  if(m.kind==='canvas-board-cancel'){ticket=null;return reply('Board review canceled.')}
  if(m.kind==='canvas-board-status'){const {c,j}=await checked();return status(c,j)}
  if(m.kind==='canvas-board-review'){
   ticket=null;const {c,j}=await checked();let next=c.rows.map(r=>({...r}));
   switch(m.action){
    case 'add':{check(exact(m,['kind','action','appId'])&&next.length<4);const p=store.projection(m.appId);check(H.test(p.digest));next.push({id:randomBytes(16).toString('hex'),digest:p.digest,size:'compact',text:text(p.text),...(next.some(r=>r.rect)?{rect:defaultRect(next.length)}:{})});break}
    case 'up':case 'down':case 'resize':case 'remove':{check(exact(m,['kind','action','id']));const i=next.findIndex(r=>r.id===m.id);check(i>=0,'select a board tool');if(m.action==='remove')next.splice(i,1);else if(m.action==='resize')next[i].size=next[i].size==='compact'?'expanded':'compact';else{const k=i+(m.action==='up'?-1:1);check(k>=0&&k<next.length,'already at edge');[next[i],next[k]]=[next[k],next[i]]}break}
    case 'geometry':{check(exact(m,['kind','action','id','rect','expectedRevision'])&&m.expectedRevision===revision(c.raw),'board revision changed; refresh before arranging');next=rowsWithGeometry(next);const i=next.findIndex(r=>r.id===m.id);check(i>=0,'select a board tool');next[i].rect=checkedRect(m.rect);break}
    case 'legacy':check(exact(m,['kind','action'])&&c.raw!==null,'original Canvas already visible');return review(c.raw,null,'Return to the original Canvas. Installed tools stay unchanged.');
    case 'restore':check(exact(m,['kind','action'])&&j,'no previous board');return review(c.raw,j.before,'Review restoring the prior board.');
    default:throw Error('invalid board action');
   }
   return review(c.raw,encodeBoard(next),'Review the private board change. No execution, new permissions or publishing.');
  }
  if(m.kind==='canvas-board-export-review'){
   ticket=null;const {c}=await checked();check(exact(m,['kind','ids','title','description','author','rightsConfirmed'])&&m.rightsConfirmed===true&&Array.isArray(m.ids)&&m.ids.length>0&&m.ids.length<=4&&new Set(m.ids).size===m.ids.length);
   const selected=c.rows.filter(r=>m.ids.includes(r.id));check(selected.length===m.ids.length,'unknown selected board tool');
   const spatial=selected.some(r=>r.rect);const portable=createPortableBoard({format:spatial?'paradise.layout.v3':'paradise.layout.v2',title:m.title,description:m.description,author:m.author,license:'CC0-1.0',rightsConfirmed:true,widgets:selected.map(r=>({id:r.id,size:r.size,digest:r.digest,widget:store.packageByDigest(r.digest),...(spatial?{rect:r.rect}:{})})),...(spatial?{provenance:{kind:'unsigned-local-claim',parents:[]}}:{})});
   // Exact literal displayed text must match the immutable package before export.
   for(const r of selected){const p=inspectPackage(portable.recipe.widgets.find(w=>w.id===r.id).widget);check(r.text===p.manifest.title+'\n'+p.widget.blocks.map(b=>b.text).join('\n'),'board snapshot differs from recipe')}
   return review(c.raw,c.raw,'Export only the selected CC0 widgets as a portable board file. Nothing published.\n'+portable.bytes,{export:portable.bytes,digest:portable.digest});
  }
  if(m.kind==='canvas-board-import-review'){
   ticket=null;const {c}=await checked();check(exact(m,['kind','path']));
   const portable=inspectPortableBoard(await readSelected(m.path,128*1024));
   const rows=portable.recipe.widgets.map(w=>{const p=inspectPackage(w.widget);return {id:w.id,digest:w.digest,size:w.size,text:p.manifest.title+'\n'+p.widget.blocks.map(b=>b.text).join('\n'),...(w.rect?{rect:w.rect}:{})}});
   return review(c.raw,encodeBoard(rows),'Review private board import. No program runs and no new permissions.\n'+portable.bytes,{import:portable.bytes,digest:portable.digest});
  }
  if(m.kind==='canvas-board-apply'){
   const p=ticket;ticket=null;const t=now();check(exact(m,['kind','reviewTicket','reviewDigest','licenseReviewed'])&&p&&m.licenseReviewed===true&&m.reviewTicket===p.id&&m.reviewDigest===p.digest&&Number.isSafeInteger(t)&&t>=p.issued&&t<=p.issued+120000,'fresh board review required');const c=await current();check(c.raw===p.before,'board changed; review again');
   if(p.extra.export){const portable=inspectPortableBoard(p.extra.export);check(portable.digest===p.extra.digest,'export changed');const exportPath=await exportPrivate(portable.bytes,portable.digest);return reply('Selected board saved locally. Nothing published.',{exportPath})}
   if(p.extra.import){const v=inspectPortableBoard(p.extra.import);check(v.digest===p.extra.digest,'import changed');store.installBatch(v.recipe.widgets.map(w=>({bytes:w.widget,approval:{digest:w.digest,resources:[]}})))}
   // Empty means an explicitly empty board; restoring original legacy view removes
   // the board file via the same guarded host lease (provided by caller).
   const after=p.after;
   const j={format:'paradise.board-history.v1',status:'pending',before:c.raw,after};await atomic(root,journal,enc(j),24000);if(after===null)await remove(workspace,path,c.raw);else await atomic(workspace,path,after,MAX,c.raw);await atomic(root,journal,enc({...j,status:'committed'}),24000);return status({raw:after,rows:after===null?[]:decodeBoard(after)},{...j,after});
  }
  throw Error('invalid board request')
 }
 return {perform,stageRemix,cancel(){ticket=null;remix=null}};
}
