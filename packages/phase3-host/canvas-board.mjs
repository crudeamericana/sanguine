// Private display board v2. Bounded inert snapshots only; no runtime authority.
import {randomBytes,createHash} from 'node:crypto';
import {join} from 'node:path';
import {createPortableBoard,inspectPortableBoard} from '../app-framework/portable-board.mjs';
import {inspectPackage} from '../app-framework/protocol.mjs';
import {canonical} from '../app-framework/protocol.mjs';
const HEADER='paradise-canvas-board-v2\n', SEP='\x1e', MAX=5000, H=/^[a-f0-9]{64}$/, SLOT=/^[a-f0-9]{32}$/;
const check=(ok,m='invalid canvas board')=>{if(!ok)throw Error(m)};
const hash=x=>createHash('sha256').update(x).digest('hex');
const enc=x=>canonical(x)+'\n';
const exact=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
function text(t){check(typeof t==='string'&&t.trim()&&Buffer.byteLength(t)<=1024&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(t)&&Buffer.from(t).toString('utf8')===t);return t}
export function encodeBoard(rows){
 check(Array.isArray(rows)&&rows.length<=4);const seen=new Set();
 const raw=HEADER+rows.map(r=>{check(exact(r,['id','digest','size','text'])&&SLOT.test(r.id)&&H.test(r.digest)&&['compact','expanded'].includes(r.size)&&!seen.has(r.id));seen.add(r.id);return r.id+'\n'+r.digest+'\n'+r.size+'\n'+text(r.text)+SEP}).join('');
 check(Buffer.byteLength(raw)<=MAX);return raw;
}
export function decodeBoard(raw){
 check(typeof raw==='string'&&Buffer.byteLength(raw)<=MAX&&raw.startsWith(HEADER));
 const body=raw.slice(HEADER.length);if(!body)return [];
 check(body.endsWith(SEP));const rows=body.slice(0,-1).split(SEP).map(s=>{const a=s.indexOf('\n'),b=s.indexOf('\n',a+1),c=s.indexOf('\n',b+1);check(a>0&&b>a&&c>b);return {id:s.slice(0,a),digest:s.slice(a+1,b),size:s.slice(b+1,c),text:s.slice(c+1)}});check(encodeBoard(rows)===raw);return rows;
}
export function createCanvasBoard({root,workspace,store,privateRead,atomic,remove,readSelected,exportPrivate,now=Date.now}){
 const path=workspace&&join(workspace,'canvas-board.txt'),journal=join(root,'board-history.json');let ticket=null;
 const reply=(message,extra={})=>({ok:true,count:0,text:message,...extra});
 async function current(){check(path,'workspace unavailable');const raw=await privateRead(path,MAX,true);return {raw,rows:raw===null?[]:decodeBoard(raw)}}
 async function history(){const raw=await privateRead(journal,24000,true);if(raw===null)return null;const j=JSON.parse(raw);check(raw===enc(j)&&exact(j,['format','status','before','after'])&&j.format==='paradise.board-history.v1'&&['pending','committed'].includes(j.status));for(const b of [j.before,j.after])if(b!==null)decodeBoard(b);return j}
 async function checked(){let c=await current(),j=await history();if(j?.status==='pending'){if(c.raw===j.after){j={...j,status:'committed'};await atomic(root,journal,enc(j),24000)}else if(c.raw===j.before){j=null}else throw Error('ambiguous board write held')}return {c,j:j?.after===c.raw?j:null}}
 function status(c,j){return reply(c.raw===null?'Your original Canvas is unchanged. Add a reviewed tool to start a board.':c.rows.length+' tools on Canvas.',{boardItems:c.rows.map(r=>({id:r.id,digest:r.digest,size:r.size,title:r.text.split('\n')[0],text:r.text})),boardPrevious:!!j,boardActive:c.raw!==null})}
 function review(before,after,description,extra={}){check(Buffer.byteLength(description)<=32000,'complete board review too large');const issued=now();check(Number.isSafeInteger(issued)&&issued>=0&&issued<=Number.MAX_SAFE_INTEGER-120000);const digest=hash(enc({format:'paradise.board-review.v1',before,after,extra}));ticket={id:randomBytes(16).toString('hex'),digest,before,after,issued,extra};return reply(description+'\nBefore:\n'+(before===null?'Original Canvas':decodeBoard(before).map(r=>r.size+' · '+r.text).join('\n\n'))+'\nAfter:\n'+(after===null?'Original Canvas':decodeBoard(after).map(r=>r.size+' · '+r.text).join('\n\n')),{reviewTicket:ticket.id,reviewDigest:digest})}
 async function perform(m){
  if(m.kind==='canvas-board-cancel'){ticket=null;return reply('Board review canceled.')}
  if(m.kind==='canvas-board-status'){const {c,j}=await checked();return status(c,j)}
  if(m.kind==='canvas-board-review'){
   ticket=null;const {c,j}=await checked();let next=c.rows.map(r=>({...r}));
   switch(m.action){
    case 'add':{check(exact(m,['kind','action','appId'])&&next.length<4);const p=store.projection(m.appId);check(H.test(p.digest));next.push({id:randomBytes(16).toString('hex'),digest:p.digest,size:'compact',text:text(p.text)});break}
    case 'up':case 'down':case 'resize':case 'remove':{check(exact(m,['kind','action','id']));const i=next.findIndex(r=>r.id===m.id);check(i>=0,'select a board tool');if(m.action==='remove')next.splice(i,1);else if(m.action==='resize')next[i].size=next[i].size==='compact'?'expanded':'compact';else{const k=i+(m.action==='up'?-1:1);check(k>=0&&k<next.length,'already at edge');[next[i],next[k]]=[next[k],next[i]]}break}
    case 'legacy':check(exact(m,['kind','action'])&&c.raw!==null,'original Canvas already visible');return review(c.raw,null,'Return to the original Canvas. Installed tools stay unchanged.');
    case 'restore':check(exact(m,['kind','action'])&&j,'no previous board');return review(c.raw,j.before,'Review restoring the prior board.');
    default:throw Error('invalid board action');
   }
   return review(c.raw,encodeBoard(next),'Review the private board change. No execution, new permissions or publishing.');
  }
  if(m.kind==='canvas-board-export-review'){
   ticket=null;const {c}=await checked();check(exact(m,['kind','ids','title','description','author','rightsConfirmed'])&&m.rightsConfirmed===true&&Array.isArray(m.ids)&&m.ids.length>0&&m.ids.length<=4&&new Set(m.ids).size===m.ids.length);
   const selected=c.rows.filter(r=>m.ids.includes(r.id));check(selected.length===m.ids.length,'unknown selected board tool');
   const portable=createPortableBoard({format:'paradise.layout.v2',title:m.title,description:m.description,author:m.author,license:'CC0-1.0',rightsConfirmed:true,widgets:selected.map(r=>({id:r.id,size:r.size,digest:r.digest,widget:store.packageByDigest(r.digest)}))});
   // Exact literal displayed text must match the immutable package before export.
   for(const r of selected){const p=inspectPackage(portable.recipe.widgets.find(w=>w.id===r.id).widget);check(r.text===p.manifest.title+'\n'+p.widget.blocks.map(b=>b.text).join('\n'),'board snapshot differs from recipe')}
   return review(c.raw,c.raw,'Export only the selected CC0 widgets as a portable board file. Nothing published.\n'+portable.bytes,{export:portable.bytes,digest:portable.digest});
  }
  if(m.kind==='canvas-board-import-review'){
   ticket=null;const {c}=await checked();check(exact(m,['kind','path']));
   const portable=inspectPortableBoard(await readSelected(m.path,128*1024));
   const rows=portable.recipe.widgets.map(w=>{const p=inspectPackage(w.widget);return {id:w.id,digest:w.digest,size:w.size,text:p.manifest.title+'\n'+p.widget.blocks.map(b=>b.text).join('\n')}});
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
 return {perform,cancel(){ticket=null}};
}
