// Achievement evidence is a trusted local projection, never a signed public action.
// Adapters must verify and commit the underlying work before calling record().
import {hash} from './core.mjs';

export const ACHIEVEMENTS = Object.freeze([
  'first-publish','first-install','first-reviewed-fork','first-retention','first-collaboration'
]);
const KEYS=new Set(ACHIEVEMENTS), ID=/^[0-9a-f]{64}$/;
const MAX_EVENTS=2048,MAX_ACTORS=256;
const validId=x=>typeof x==='string'&&ID.test(x);
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
function requireCheck(ok,message){if(!ok)throw Error(message)}

// Only committed, independently checked evidence is accepted. Scope explicitly
// prevents synthetic demonstrations being mistaken for live achievements.
export function createAchievementState(){
  const events=new Map(), awards=new Map(), visible=new Set(), corrections=new Map();
  function record(e){
    requireCheck(exact(e,['kind','actor','eventId','independentActor','scope','verified']),'unexpected achievement evidence');
    requireCheck(KEYS.has(e.kind)&&validId(e.actor)&&validId(e.eventId)&&validId(e.independentActor),'invalid achievement evidence');
    requireCheck(e.scope==='local-synthetic'&&e.verified===true,'only trusted verified local-synthetic evidence supported');
    requireCheck(e.actor!==e.independentActor,'independent evidence required');
    const digest=hash({domain:'paradise.achievement.v1',e});
    const prior=events.get(e.eventId);
    if(prior){
      requireCheck(prior.digest===digest,'achievement evidence conflict');
      return {...prior.result};
    }
    requireCheck(events.size<MAX_EVENTS,'achievement evidence limit');
    let actorAwards=awards.get(e.actor);
    if(!actorAwards){requireCheck(awards.size<MAX_ACTORS,'achievement actor limit');actorAwards=new Map();}
    const awarded=!actorAwards.has(e.kind);
    if(awarded){
      actorAwards.set(e.kind,Object.freeze({eventId:e.eventId,scope:e.scope}));
      awards.set(e.actor,actorAwards);
    }
    const result=Object.freeze({kind:e.kind,actor:e.actor,awarded,scope:e.scope});
    events.set(e.eventId,Object.freeze({digest,result}));
    return {...result};
  }
  function earned(actor,key){
    requireCheck(validId(actor),'invalid achievement actor');
    const rows=awards.get(actor);
    if(key!==undefined)return KEYS.has(key)&&Boolean(rows?.has(key));
    return ACHIEVEMENTS.filter(kind=>rows?.has(kind));
  }
  // Trusted local UI/owner authorization only. The public profile never exposes
  // the underlying independent actor or private event ID.
  function setDisplay(actor,enabled){
    requireCheck(validId(actor)&&typeof enabled==='boolean','invalid display preference');
    if(enabled){requireCheck(awards.has(actor),'no earned achievements');visible.add(actor);}
    else visible.delete(actor);
    return enabled;
  }
  function correct(eventId,reason){
    requireCheck(validId(eventId)&&events.has(eventId),'unknown achievement evidence');
    requireCheck(['withdrawn','invalidated','superseded'].includes(reason),'invalid correction reason');
    const prior=corrections.get(eventId);
    if(prior){requireCheck(prior===reason,'correction conflict');return false;}
    corrections.set(eventId,reason);return true;
  }
  function profile(actor,viewer=null){
    requireCheck(validId(actor)&&(viewer===null||validId(viewer)),'invalid profile actor');
    if(viewer!==actor&&!visible.has(actor))return [];
    const rows=awards.get(actor);
    return earned(actor).map(kind=>{
      const item=rows.get(kind),correction=corrections.get(item.eventId)??null;
      return {kind,scope:item.scope,corrected:correction!==null,...(viewer===actor?{correction}: {})};
    });
  }
  // Cosmetics remain nonpunitive and permanently unlocked locally: corrected
  // proof is labeled, not erased; none of these values grant any authority.
  return Object.freeze({record,earned,setDisplay,correct,profile});
}
