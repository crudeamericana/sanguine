// A bounded, data-only edit vocabulary shared by human and external proposal
// paths. Validation alone grants no read, install, review, write or execution.
import {checkedRect,defaultRect} from './board-geometry.mjs';
export const BOARD_PROPOSAL_FORMAT='paradise.canvas-board-proposal.v1';
export const MAX_BOARD_ACTIONS=16;
const HASH=/^[a-f0-9]{64}$/, SLOT=/^[a-f0-9]{32}$/, APP=/^[a-z][a-z0-9-]{1,63}$/;
const check=(ok,m='invalid board action')=>{if(!ok)throw Error(m)};
const exact=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const matches=(value,regexp)=>typeof value==='string'&&regexp.test(value);
export function validateBoardActions(actions){
 check(Array.isArray(actions)&&actions.length>=1&&actions.length<=MAX_BOARD_ACTIONS,'board action count exceeds bound');
 return Array.from(actions,a=>{
  check(a&&typeof a==='object'&&!Array.isArray(a)&&typeof a.action==='string','invalid board action');
  const {action}=a;
  if(action==='add'){
   const withRect=Object.hasOwn(a,'rect');
   check(exact(a,['action','appId',...(withRect?['rect']:[])])&&matches(a.appId,APP),'invalid board add');
   return {action,appId:a.appId,...(withRect?{rect:checkedRect(a.rect)}:{})};
  }
  const fields=action==='geometry'?['rect']:action==='move'?['index']:[];
  check(['geometry','move','up','down','resize','remove'].includes(action)&&exact(a,['action','id',...fields])&&matches(a.id,SLOT),'invalid board action');
  if(action==='geometry')return {action,id:a.id,rect:checkedRect(a.rect)};
  if(action==='move'){
   check(Number.isInteger(a.index)&&!Object.is(a.index,-0)&&a.index>=0&&a.index<4,'invalid board move index');
   return {action,id:a.id,index:a.index};
  }
  return {action,id:a.id};
 });
}
export function inspectBoardProposal(value){
 check(exact(value,['format','expectedRevision','actions'])&&value.format===BOARD_PROPOSAL_FORMAT&&matches(value.expectedRevision,HASH),'invalid board proposal');
 return {format:BOARD_PROPOSAL_FORMAT,expectedRevision:value.expectedRevision,actions:validateBoardActions(value.actions)};
}
const withGeometry=rows=>rows.map((r,i)=>({...r,rect:r.rect??defaultRect(i)}));
// Caller supplies already-loaded canonical board, synchronous trusted store
// projection and host-generated IDs. Work on isolated copies; the whole batch
// either yields a complete candidate and exact installed-version bindings or
// throws without persistence. Only the host may commit its reviewed output.
export function applyBoardActions(rows,actions,{resolveApp,newId}){
 check(Array.isArray(rows)&&rows.length<=4&&typeof resolveApp==='function'&&typeof newId==='function');
 const ops=validateBoardActions(actions);
 let next=rows.map(r=>({...r,...(r.rect?{rect:checkedRect(r.rect)}:{})}));
 const added=[],used=new Set(rows.map(r=>r.id));
 for(const a of ops){
  if(a.action==='add'){
   check(next.length<4,'board capacity reached');
   const p=resolveApp(a.appId),id=newId();
   check(p&&matches(p.digest,HASH)&&typeof p.text==='string'&&matches(id,SLOT)&&!used.has(id),'invalid board source or slot');
   used.add(id);
   // Existing v2 rows only gain geometry if a reviewed action supplies it.
   if(a.rect)next=withGeometry(next);
   const rect=a.rect??(next.some(r=>r.rect)?defaultRect(next.length):null);
   next.push({id,digest:p.digest,size:'compact',text:p.text,...(rect?{rect}:{})});
   added.push({appId:a.appId,digest:p.digest,text:p.text});
   continue;
  }
  const i=next.findIndex(r=>r.id===a.id);check(i>=0,'select a board tool');
  if(a.action==='geometry'){next=withGeometry(next);next[i].rect=a.rect}
  else if(a.action==='resize')next[i].size=next[i].size==='compact'?'expanded':'compact';
  else if(a.action==='remove')next.splice(i,1);
  else{
   const target=a.action==='move'?a.index:i+(a.action==='up'?-1:1);
   check(target>=0&&target<next.length,'already at edge or invalid move index');
   if(a.action==='move'){const [row]=next.splice(i,1);next.splice(target,0,row)}
   else [next[i],next[target]]=[next[target],next[i]];
  }
 }
 return {rows:next,added};
}
