// Optional, private return loop. Trusted local host only; no notifications,
// streaks, rankings, urgency, or user-authored claims. No production evidence.
import {hash} from './core.mjs';

export const RECAP_KINDS=Object.freeze(['publish','independent-install','reviewed-fork','voluntary-retention','collaboration','independent-review']);
const KINDS=new Set(RECAP_KINDS),ID=/^[a-f0-9]{64}$/;
const MAX_ACTORS=256,MAX_EVENTS=4096,MAX_PENDING=32,MAX_DAYS=366,MAX_PAGE=16;
const validId=x=>typeof x==='string'&&ID.test(x);
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const check=(ok,message)=>{if(!ok)throw Error(message)};
const validDay=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00.000Z'))&&new Date(x+'T00:00:00.000Z').toISOString().slice(0,10)===x;

export function createRecapState(){
 const actors=new Map(),seen=new Map();
 let sequence=0;
 function actorState(actor,create=false){
  check(validId(actor),'invalid recap actor');
  let a=actors.get(actor);
  if(!a&&create){check(actors.size<MAX_ACTORS,'recap actor limit');a={enabled:false,paused:false,calendar:false,epoch:0,pending:[],days:new Set(),shown:null,challenge:null};actors.set(actor,a)}
  return a;
 }
 function preferences(actor,p){
  check(exact(p,['enabled','paused','calendar'])&&Object.values(p).every(x=>typeof x==='boolean'),'invalid recap preference');
  check(p.enabled||!p.paused&&!p.calendar,'disabled recap cannot collect');
  const a=actorState(actor,true);
  if(a.enabled===p.enabled&&a.paused===p.paused&&a.calendar===p.calendar)return {...p};
  a.epoch++;a.shown=null;
  if(!p.enabled){a.pending=[];a.days.clear();a.challenge=null;}
  if(!p.calendar)a.days.clear();
  a.enabled=p.enabled;a.paused=p.paused;a.calendar=p.calendar;
  return {...p};
 }
 function record(e){
  check(exact(e,['actor','eventId','kind','scope','verified','day','independentActor']),'unexpected recap evidence');
  check(validId(e.actor)&&validId(e.eventId)&&validId(e.independentActor)&&e.actor!==e.independentActor&&KINDS.has(e.kind)&&validDay(e.day),'invalid independent contribution evidence');
  check(e.scope==='local-synthetic'&&e.verified===true,'trusted synthetic evidence required');
  const digest=hash({domain:'paradise.recap.evidence.v1',e});
  if(seen.has(e.eventId)){check(seen.get(e.eventId)===digest,'recap evidence conflict');return false;}
  check(seen.size<MAX_EVENTS,'recap event limit');
  // Retain only exact digest for replay denial when the person has opted out.
  seen.set(e.eventId,digest);
  const a=actorState(e.actor);
  if(!a?.enabled||a.paused)return false;
  const event={sequence:++sequence,kind:e.kind,day:e.day,eventId:e.eventId};
  // Bounded queue quietly keeps most recent items, with no missed-count or loss signal.
  a.pending.push(event);if(a.pending.length>MAX_PENDING){a.pending.shift();a.shown=null;}
  if(a.calendar){a.days.add(e.day);if(a.days.size>MAX_DAYS)a.days.delete([...a.days].sort()[0]);}
  if(a.challenge?.status==='selected'&&a.challenge.kind===e.kind)a.challenge={...a.challenge,status:'completed',day:e.day};
  return true;
 }
 function recap(actor,{limit=8}={}){
  check(Number.isInteger(limit)&&limit>=1&&limit<=MAX_PAGE,'invalid recap limit');
  const a=actorState(actor);
  if(!a?.enabled||a.paused||!a.pending.length)return {items:[],cursor:null};
  const rows=a.pending.slice(0,limit);
  const cursor=hash({domain:'paradise.recap.cursor.v1',actor,epoch:a.epoch,events:rows.map(x=>x.eventId)});
  a.shown={cursor,ids:rows.map(x=>x.eventId)};
  return {items:rows.map(({kind,day})=>({kind,day,scope:'local-synthetic'})),cursor};
 }
 function dismiss(actor,cursor){
  const a=actorState(actor);
  check(a?.enabled&&!a.paused&&validId(cursor)&&a.shown?.cursor===cursor,'invalid recap dismissal');
  check(a.shown.ids.every((id,i)=>a.pending[i]?.eventId===id),'stale recap dismissal');
  a.pending.splice(0,a.shown.ids.length);a.shown=null;
  return true;
 }
 function calendar(actor){const a=actorState(actor);return a?.enabled&&a.calendar&&!a.paused?[...a.days].sort():[]}
 function selectChallenge(actor,kind){
  const a=actorState(actor);check(a?.enabled&&!a.paused&&KINDS.has(kind),'opt in and choose a contribution first');
  check(!a.challenge,'cancel chosen challenge before replacing');
  const id=hash({domain:'paradise.recap.challenge.v1',actor,kind,sequence:++sequence});
  a.challenge={id,kind,status:'selected',scope:'local-synthetic'};
  return {...a.challenge};
 }
 function challenge(actor){const a=actorState(actor);return a?.enabled&&a.challenge?{...a.challenge}:null}
 function cancelChallenge(actor){const a=actorState(actor);if(!a?.challenge)return false;a.challenge=null;return true}
 return Object.freeze({preferences,record,recap,dismiss,calendar,selectChallenge,challenge,cancelChallenge});
}
