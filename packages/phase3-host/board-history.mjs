// Private, bounded board history. This records host-reviewed transactions,
// never authorizes them. No raw snapshot leaks through summary().
import {join} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {canonical} from '../app-framework/protocol.mjs';

export const MAX_BOARD_HISTORY_ENTRIES=16;
export const MAX_BOARD_HISTORY_BYTES=1_100_000;
const FORMAT='paradise.board-history.v2', LEGACY='paradise.board-history.v1';
const ID=/^[a-f0-9]{32}$/;
const ACTORS=new Set(['human','proposal','legacy']);
const KINDS=new Set(['add','up','down','resize','remove','geometry','legacy','restore','batch','undo','import','remix','legacy-history','edit']);
const enc=v=>canonical(v)+'\n';
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const check=(ok,msg='invalid private board history')=>{if(!ok)throw Error(msg)};
const conflict=(ok,msg)=>check(ok,'board undo conflict: '+msg);
const equal=(a,b)=>a===b||(a!==undefined&&b!==undefined&&canonical(a)===canonical(b));
const sameIDs=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
const ids=rows=>rows.map(r=>r.id);
const map=rows=>new Map(rows.map(r=>[r.id,r]));

export function createBoardHistory({root,privateRead,atomic,decodeBoard,encodeBoard}){
 const path=join(root,'board-history.json');
 function validateRaw(raw){
  check(raw===null||typeof raw==='string'&&Buffer.byteLength(raw)<=5000);
  if(raw!==null){const rows=decodeBoard(raw);check(encodeBoard(rows)===raw)}
 }
 function validateEntry(e){
  check(exact(e,['entryId','actor','kind','undoOf','before','after'])&&typeof e.entryId==='string'&&ID.test(e.entryId)&&ACTORS.has(e.actor)&&KINDS.has(e.kind)&&
   (e.undoOf===null||typeof e.undoOf==='string'&&ID.test(e.undoOf))&&e.entryId!==e.undoOf&&e.before!==e.after);
  check((e.actor==='legacy')===(e.kind==='legacy-history')&&(e.kind==='undo')===(e.undoOf!==null));
  validateRaw(e.before);validateRaw(e.after);return e
 }
 function validateState(s){
  check(exact(s,['format','entries','pending'])&&s.format===FORMAT&&Array.isArray(s.entries)&&s.entries.length<=MAX_BOARD_HISTORY_ENTRIES);
  const all=[...s.entries,...(s.pending===null?[]:[s.pending])];
  const seen=new Set(),undone=new Set();
  for(let i=0;i<all.length;i++){
   const e=validateEntry(all[i]);check(!seen.has(e.entryId)&&(!i||all[i-1].after===e.before),'invalid board history chain');
   if(e.undoOf!==null){check(!undone.has(e.undoOf),'duplicate board undo');undone.add(e.undoOf)}
   // Retention can omit an earlier target, but a target may never point forward.
   check(!undone.has(e.entryId),'invalid forward board undo');
   seen.add(e.entryId);
  }
  return s
 }
 function legacyEntry(j){
  if(j.before===j.after)return null;
  const entryId=createHash('sha256').update(enc({format:LEGACY,before:j.before,after:j.after})).digest('hex').slice(0,32);
  return validateEntry({entryId,actor:'legacy',kind:'legacy-history',undoOf:null,before:j.before,after:j.after})
 }
 async function load(){
  const raw=await privateRead(path,MAX_BOARD_HISTORY_BYTES,true);
  if(raw===null)return {raw,state:{format:FORMAT,entries:[],pending:null},legacy:false};
  const j=JSON.parse(raw);check(raw===enc(j),'noncanonical private board history');
  if(j.format===LEGACY){
   check(exact(j,['format','status','before','after'])&&['pending','committed'].includes(j.status));
   validateRaw(j.before);validateRaw(j.after);
   const entry=legacyEntry(j);
   return {raw,state:{format:FORMAT,entries:j.status==='committed'&&entry?[entry]:[],pending:j.status==='pending'?entry:null},legacy:true,...(j.status==='pending'&&!entry?{legacyNoopExpected:j.before}:{})}
  }
  return {raw,state:validateState(j),legacy:false}
 }
 function trim(entries){
  // The pending reservation never removes existing committed entries; only
  // successful commit (or exact crash recovery after board replacement) prunes.
  return entries.slice(-MAX_BOARD_HISTORY_ENTRIES)
 }
 async function record(raw,state){
  validateState(state);const bytes=enc(state);check(Buffer.byteLength(bytes)<=MAX_BOARD_HISTORY_BYTES,'board history byte limit');
  await atomic(root,path,bytes,MAX_BOARD_HISTORY_BYTES,raw);return {raw:bytes,state,legacy:false}
 }
 async function recover(rawBoard){
  validateRaw(rawBoard);
  let l=await load(),s=l.state;
  if(Object.hasOwn(l,'legacyNoopExpected'))check(rawBoard===l.legacyNoopExpected,'ambiguous board write held');
  if(s.pending!==null){
   if(rawBoard===s.pending.after)s={format:FORMAT,entries:trim([...s.entries,s.pending]),pending:null};
   else if(rawBoard===s.pending.before)s={format:FORMAT,entries:s.entries,pending:null};
   else throw Error('ambiguous board write held');
   // Read legacy without upgrading its bytes; recover in memory only. A new
   // reviewed write upgrades it atomically. V2 recovery repairs bookkeeping.
   l=l.legacy?{...l,state:s}:await record(l.raw,s)
  }
  return l
 }
 const visible=(entries,rawBoard)=>{
  const previous=entries.at(-1)??null;
  return {entries,previous:previous?.after===rawBoard?previous:null}
 };
 async function read(currentRaw){const l=await recover(currentRaw);return visible(l.state.entries,currentRaw)}
 function summary(state){
  const undone=new Set(state.entries.filter(e=>e.undoOf!==null).map(e=>e.undoOf));
  return [...state.entries].reverse().map(e=>({entryId:e.entryId,actor:e.actor,kind:e.kind,undoOf:e.undoOf,undone:undone.has(e.entryId)}))
 }
 // An older change may be inverted only against the exact recorded current
 // board. Structural or field conflicts fail closed; never restore the whole
 // historical snapshot over unrelated newer edits.
 function undo(state,currentRaw,entryId){
  validateRaw(currentRaw);check(typeof entryId==='string'&&ID.test(entryId),'invalid board undo entry');
  const entries=state.entries;check(entries.length&&entries.at(-1).after===currentRaw,'board history no longer matches; refresh');
  const e=entries.find(x=>x.entryId===entryId);check(e,'board history entry unavailable');
  check(!entries.some(x=>x.undoOf===entryId),'board history entry already undone');
  // For the current exact tip, restore precisely, including null and v2 bytes.
  if(entries.at(-1).entryId===entryId)return e.before;
  conflict(e.before!==null&&e.after!==null&&currentRaw!==null,'original Canvas transition requires exact latest revision');
  const format=raw=>raw.slice(0,raw.indexOf('\n'));
  conflict(format(e.before)===format(e.after)&&format(e.after)===format(currentRaw),'layout format changed');
  const before=decodeBoard(e.before),after=decodeBoard(e.after),current=decodeBoard(currentRaw);
  const b=map(before),a=map(after),c=map(current);
  let result=current.map(r=>({...r})); // immutable row snapshots; fields patched explicitly
  const added=ids(after).filter(id=>!b.has(id)),removed=ids(before).filter(id=>!a.has(id));
  for(const id of added){
   conflict(c.has(id)&&equal(c.get(id),a.get(id)),'added object changed or removed');
   result=result.filter(r=>r.id!==id)
  }
  for(const id of removed)conflict(!c.has(id),'removed object reappeared');
  // Restore only changed fields on shared objects. An immutable identity is
  // the digest+literal pair, not editable content.
  for(const old of before){
   const next=a.get(old.id);if(!next||equal(old,next))continue;
   const now=c.get(old.id);conflict(now,'edited object no longer present');
   const target=result.find(r=>r.id===old.id);
   conflict(equal(now.digest,next.digest)&&equal(now.text,next.text),'edited object identity changed');
   if(old.digest!==next.digest||old.text!==next.text){
    target.digest=old.digest;target.text=old.text
   }
   for(const key of ['size','rect']){
    if(equal(old[key],next[key]))continue;
    conflict(equal(now[key],next[key]),'edited '+key+' changed later');
    if(Object.hasOwn(old,key))target[key]=old[key];else delete target[key]
   }
  }
  // Reorder only the shared IDs the original operation reordered, and only
  // when their current relative order has not subsequently changed. Preserve
  // all unrelated rows in their exact existing slots.
  const sharedBefore=ids(before).filter(id=>a.has(id)),sharedAfter=ids(after).filter(id=>b.has(id));
  if(!sameIDs(sharedBefore,sharedAfter)){
   const members=new Set(sharedBefore),present=ids(result).filter(id=>members.has(id));
   conflict(sameIDs(present,sharedAfter),'object order changed later');
   const byId=map(result);let pos=0;
   result=result.map(r=>members.has(r.id)?byId.get(sharedBefore[pos++]):r)
  }
  // Recover removed rows in their original order around surviving anchors.
  // Insertion never reorders current unrelated rows; ambiguous placement or
  // exceeding the canonical four-row bound fails before any board mutation.
  for(const old of before){
   if(!removed.includes(old.id))continue;
   const i=before.indexOf(old);
   const prior=[...before.slice(0,i)].reverse().find(r=>result.some(x=>x.id===r.id));
   const following=before.slice(i+1).find(r=>result.some(x=>x.id===r.id));
   const p=prior?result.findIndex(r=>r.id===prior.id):-1;
   const q=following?result.findIndex(r=>r.id===following.id):-1;
   conflict(result.length<4,'board is full');
   conflict(p<0||q<0||p<q,'removed object anchors reordered');
   conflict(p>=0||q>=0||result.length===0,'removed object placement ambiguous');
   result.splice(q>=0?q:p>=0?p+1:0,0,old)
  }
  // Affected values may have changed and then returned to the same bytes
  // in later transactions. Do not silently erase that intervening intent.
  for(const later of entries.slice(entries.indexOf(e)+1)){
   conflict(later.before!==null&&later.after!==null&&format(later.before)===format(e.after)&&format(later.after)===format(e.after),'intervening layout format changed');
   const lr=decodeBoard(later.before),nr=decodeBoard(later.after),l=map(lr),n=map(nr);
   for(const id of added){
    conflict(l.has(id)&&n.has(id)&&equal(l.get(id),n.get(id)),'added object changed later');
    const common=new Set(ids(lr).filter(k=>n.has(k)));
    const prev=ids(lr).filter(k=>common.has(k)),next=ids(nr).filter(k=>common.has(k));
    conflict(prev.every(k=>(prev.indexOf(k)<prev.indexOf(id))===(next.indexOf(k)<next.indexOf(id))),'added object order changed later')
   }
   for(const id of removed)conflict(!l.has(id)&&!n.has(id),'removed object reappeared later');
   for(const old of before){
    const changed=a.get(old.id);if(!changed||equal(old,changed))continue;
    const x=l.get(old.id),y=n.get(old.id);
    conflict(x&&y&&equal(x.digest,y.digest)&&equal(x.text,y.text),'edited object identity changed later');
    for(const key of ['size','rect'])if(!equal(old[key],changed[key]))conflict(equal(x[key],y[key]),'edited '+key+' changed later')
   }
   if(!sameIDs(sharedBefore,sharedAfter)){
    const members=new Set(sharedBefore);
    conflict(sameIDs(ids(lr).filter(id=>members.has(id)),ids(nr).filter(id=>members.has(id))),'object order changed later')
   }
  }
  const proposed=encodeBoard(result);
  conflict(format(proposed)===format(currentRaw),'undo would migrate board format');
  check(proposed!==currentRaw,'board undo has no change');
  return proposed
 }
 async function prepare({before,after,actor='human',kind='edit',undoOf=null}){
  validateRaw(before);validateRaw(after);
  check(actor==='human'||actor==='proposal','invalid board history actor');
  check(KINDS.has(kind)&&kind!=='legacy-history'&&(kind==='undo')===(undoOf!==null),'invalid board history operation');
  const l=await recover(before),s=l.state;
  if(before===after)return null;
  // If an external/manual board replacement invalidated previous exact
  // history, a fresh reviewed transaction starts a new chain, not a forged
  // continuation. An undo cannot cross an unrecorded replacement.
  const entries=s.entries.length&&s.entries.at(-1).after!==before?[]:s.entries;
  if(undoOf!==null){
   check(undo(visible(entries,before),before,undoOf)===after,'board undo proposal changed')
  }
  const pending=validateEntry({entryId:randomBytes(16).toString('hex'),actor,kind,undoOf,before,after});
  await record(l.raw,{format:FORMAT,entries,pending});return pending
 }
 async function commit(pending,currentRaw){
  validateEntry(pending);validateRaw(currentRaw);
  check(currentRaw===pending.after,'board history commit does not match actual board');
  const l=await load();
  check(!l.legacy&&l.state.pending!==null&&equal(l.state.pending,pending),'board history pending transaction changed');
  const entries=trim([...l.state.entries,l.state.pending]);
  await record(l.raw,{format:FORMAT,entries,pending:null});
  return visible(entries,currentRaw)
 }
 return {read,prepare,commit,undo,summary}
}
