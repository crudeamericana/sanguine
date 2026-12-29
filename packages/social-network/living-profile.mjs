// Living profile v1: bounded data-only design. No URL, script, external font,
// widget execution, account authority, or resource access. Rendering belongs
// to a separately trusted fixed renderer.
import {canonical,verifyEnvelope,recordId} from './core.mjs';

const H=/^[0-9a-f]{64}$/,RGB=/^#[0-9A-F]{6}$/;
const LICENSES=new Set(['private','CC0-1.0','CC-BY-4.0']);
const LAYOUTS=new Set(['classic','studio','compact']);
const check=(ok,message)=>{if(!ok)throw Error(message)};
const validId=x=>typeof x==='string'&&H.test(x);
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const ascii=(x,max,min=0)=>typeof x==='string'&&x.length<=max&&x.trim().length>=min&&/^[\x20-\x7e]*$/.test(x);
const rgb=x=>typeof x==='string'&&RGB.test(x);
const integer=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max;
const same=(a,b)=>canonical(a)===canonical(b);
export const LIVING_PROFILE_LIMITS=Object.freeze({title:80,signature:160,strokes:16,pointsPerStroke:64,totalPoints:256,maxProfiles:256,maxEvents:2048});

function checkedDesign(d){
 const keys=['title','accent','background','signature','layout','strokes','reducedMotion'];
 check(exact(d,keys)||exact(d,[...keys,'animation']),'unexpected living profile design fields');
 if(Object.hasOwn(d,'animation')){const a=d.animation;check(exact(a,['kind','durationMs'])&&['draw','wipe','still'].includes(a.kind)&&[400,800,1600].includes(a.durationMs),'invalid bounded profile animation');}
 check(ascii(d.title,LIVING_PROFILE_LIMITS.title,1)&&ascii(d.signature,LIVING_PROFILE_LIMITS.signature),'bounded printable ASCII text required');
 check(rgb(d.accent)&&rgb(d.background)&&LAYOUTS.has(d.layout)&&typeof d.reducedMotion==='boolean','invalid profile appearance');
 check(Array.isArray(d.strokes)&&d.strokes.length<=LIVING_PROFILE_LIMITS.strokes,'stroke limit');
 let count=0;
 for(const stroke of d.strokes){
  check(exact(stroke,['color','width','points'])&&rgb(stroke.color)&&integer(stroke.width,1,24),'invalid stroke');
  check(Array.isArray(stroke.points)&&stroke.points.length>=1&&stroke.points.length<=LIVING_PROFILE_LIMITS.pointsPerStroke,'stroke point limit');
  count+=stroke.points.length;check(count<=LIVING_PROFILE_LIMITS.totalPoints,'profile point limit');
  for(const p of stroke.points)check(exact(p,['x','y'])&&integer(p.x,0,1000)&&integer(p.y,0,1000),'invalid normalized point');
 }
 return d;
}
export function createLivingProfiles({hasIdentity}={}){
 check(typeof hasIdentity==='function','trusted active identity resolver required');
 const current=new Map(),ids=new Map(),nonces=new Map();
 function active(actor){return validId(actor)&&hasIdentity(actor)===true}
 function preview(actor,raw){
  check(active(actor),'active identity required');
  // Reject accessors, unsafe prototypes, duplicate representation and oversized
  // payloads with the existing signed protocol's canonical JSON boundary.
  const p=JSON.parse(canonical(raw)),prior=current.get(actor);
  check(exact(p,['previous','visibility','license','origin','design']),'unexpected living profile payload');
  check((p.previous===null||validId(p.previous))&&p.previous===(prior?.id??null),'stale profile revision');
  check(['private','public'].includes(p.visibility)&&LICENSES.has(p.license)&&!(p.visibility==='public'&&p.license==='private'),'explicit compatible visibility and license required');
  check(p.origin===null||exact(p.origin,['actor','id'])&&validId(p.origin.actor)&&validId(p.origin.id)&&p.origin.actor!==actor,'invalid remix attribution');
  checkedDesign(p.design);
  if(prior?.visibility==='public'||prior&&prior.license!=='private'){
   check(prior.license===p.license,'previous public license remains attached');
  }
  if(prior?.origin){
   check(same(prior.origin,p.origin)&&p.license===prior.license,'remix attribution and inherited license immutable');
  }else if(p.origin){
   const source=current.get(p.origin.actor);
   // Only a current, directly available public source may initialize a remix.
   // Historical/private metadata and inaccessible source bytes are never exported.
   check(source?.id===p.origin.id&&source.visibility==='public'&&active(p.origin.actor)&&source.license!=='private','public remix source unavailable');
   check(p.license===source.license,'remix must preserve source license');
  }
  if(!prior)check(current.size<LIVING_PROFILE_LIMITS.maxProfiles,'profile capacity');
  return p;
 }
 function apply(raw){
  const e=verifyEnvelope(raw);check(e.kind==='profile.living'&&active(e.actor),'signed active living profile record required');
  const id=recordId(e),nonce=e.actor+':'+e.nonce,seen=nonces.get(nonce);
  if(seen){check(seen===id,'profile nonce conflict');return id}
  check(nonces.size<LIVING_PROFILE_LIMITS.maxEvents,'profile event capacity');
  const p=preview(e.actor,e.payload),prior=current.get(e.actor);
  if(prior)ids.delete(prior.id);
  const row={id,actor:e.actor,visibility:p.visibility,license:p.license,origin:p.origin,design:p.design,envelope:e};
  current.set(e.actor,row);ids.set(id,e.actor);nonces.set(nonce,id);
  return id;
 }
 function view(actor,viewer=null){
  if(!active(actor))return null;
  if(viewer!==null&&!active(viewer))return null;
  const row=current.get(actor);
  if(!row||row.visibility!=='public'&&actor!==viewer)return null;
  const {envelope,...data}=row;return structuredClone(data);
 }
 function publicRecord(id){
  if(!validId(id))return null;
  const actor=ids.get(id),row=current.get(actor);
  if(!row||row.id!==id||row.visibility!=='public'||!active(actor))return null;
  return structuredClone(row.envelope);
 }
 return Object.freeze({preview,apply,view,publicRecord});
}
