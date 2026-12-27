// Local cosmetic preferences only. No identity, authority, payment, remote assets or executable content.
import {canonical} from './core.mjs';
const H=/^[a-f0-9]{64}$/;
const clone=x=>structuredClone(x);
const check=(ok,message)=>{if(!ok)throw Error(message)};
const item=(id,label,value,earned=null)=>({id,label,value,earned});
const catalog={
 palette:[item('sanguine','Sanguine',{background:'#191317',foreground:'#F7EDEF',accent:'#8C1D2C'}),item('paper','Paper',{background:'#FFF9F7',foreground:'#241A20',accent:'#8C1D2C'}),item('ink','Ink',{background:'#101820',foreground:'#F6F8FA',accent:'#365F86'})],
 banner:[item('plain','Plain',{pattern:'solid'}),item('ribbon','Ribbon',{pattern:'stripe'}),item('release-star','Release star',{pattern:'stars'},'first-publish')],
 badge:[item('none','None',{shape:'none'}),item('maker','Maker',{shape:'star'},'first-publish'),item('builder','Builder',{shape:'square'},'first-install'),item('remixer','Remixer',{shape:'fork'},'first-reviewed-fork'),item('keeper','Keeper',{shape:'leaf'},'first-retention'),item('collaborator','Collaborator',{shape:'link'},'first-collaboration')],
 petColor:[item('sanguine','Sanguine',{fill:'#8C1D2C'}),item('rose','Rose',{fill:'#C75B79'}),item('ink','Ink',{fill:'#365F86'}),item('leaf','Leaf',{fill:'#398054'},'first-retention')],
 accessory:[item('none','None',{shape:'none'}),item('bow','Bow',{shape:'bow'}),item('cap','Cap',{shape:'cap'}),item('glasses','Glasses',{shape:'glasses'},'first-install'),item('scarf','Scarf',{shape:'scarf'},'first-reviewed-fork'),item('friend-pin','Friend pin',{shape:'link'},'first-collaboration')],
 animation:[item('still','Still',{kind:'still'}),item('blink','Blink',{kind:'blink',durationMs:180,maxRepeats:1}),item('celebrate','Celebrate',{kind:'bounce',durationMs:300,maxRepeats:1},'first-publish')]
};
const defaults={palette:'sanguine',banner:'plain',badge:'none',petColor:'sanguine',accessory:'none',animation:'still',reducedMotion:true,hidePet:false,hideCosmetics:false,publicProfile:false};
const choices=Object.keys(defaults), fields=Object.keys(catalog);
const earnedKeys=new Set(Object.values(catalog).flat().map(x=>x.earned).filter(Boolean));
function actorId(a){check(typeof a==='string'&&H.test(a),'authenticated actor ID required');return a}
function shape(x,keys){check(x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k)),'unknown or missing cosmetic fields')}
function validate(value){
 // canonical bounds and plain JSON validation before reading arbitrary values.
 const x=JSON.parse(canonical(value));shape(x,choices);
 for(const field of fields)check(typeof x[field]==='string'&&catalog[field].some(i=>i.id===x[field]),'unknown cosmetic ID');
 for(const field of choices.filter(k=>!fields.includes(k)))check(typeof x[field]==='boolean','invalid cosmetic preference');
 return x;
}
export function cosmeticCatalog(){return clone({catalog,defaults})}
export function createCosmetics({getEntitlements}={}){
 check(typeof getEntitlements==='function','trusted achievement lookup required');
 let records=new Map();
 function earned(actor){
  const ids=getEntitlements(actor);
  check(Array.isArray(ids)&&ids.length<=64&&ids.every(x=>typeof x==='string'&&x.length<=64),'invalid trusted entitlement lookup');
  return new Set(ids.filter(x=>earnedKeys.has(x)));
 }
 function available(field,value,keys){const item=catalog[field].find(i=>i.id===value);return item&&(!item.earned||keys.has(item.earned))}
 function select(actor,value){
  actorId(actor);const x=validate(value),keys=earned(actor);
  for(const field of fields)check(available(field,x[field],keys),'cosmetic entitlement not earned');
  check(records.has(actor)||records.size<128,'cosmetic profile limit');records.set(actor,x);return profile(actor,actor);
 }
 function profile(actor,viewer=actor){
  actorId(actor);if(viewer!==null)actorId(viewer);
  const requested=records.get(actor)??defaults, owner=viewer===actor;
  if(!owner&&!requested.publicProfile)return null;
  // A temporarily absent entitlement does not erase the stored selection; never grant stale cosmetics.
  const keys=earned(actor),effective={...requested};
  const held=[];
  for(const field of fields)if(!available(field,effective[field],keys)){held.push(field);effective[field]=defaults[field]}
  if(effective.hideCosmetics){for(const field of fields)effective[field]=defaults[field]}
  if(effective.reducedMotion||effective.hidePet)effective.animation='still';
  const assets=Object.fromEntries(fields.map(field=>[field,clone(catalog[field].find(i=>i.id===effective[field]).value)]));
  if(effective.hidePet){delete assets.petColor;delete assets.accessory;delete assets.animation}
  // Only selected local cosmetic values; never expose private earned IDs, proof, or permission.
  return clone({format:'paradise.cosmetics.v1',scope:'cosmetic-only',assets,hidden:effective.hideCosmetics,petHidden:effective.hidePet,...(owner?{selected:requested,held,available:Object.fromEntries(fields.map(field=>[field,catalog[field].filter(i=>available(field,i.id,keys)).map(i=>i.id)]))}:{})});
 }
 function checkpoint(){return clone({format:'paradise.cosmetics.v1',records:[...records].sort(([a],[b])=>a.localeCompare(b)).map(([actor,value])=>({actor,choices:value}))})}
 function restore(raw){
  const v=JSON.parse(canonical(raw));shape(v,['format','records']);check(v.format==='paradise.cosmetics.v1'&&Array.isArray(v.records)&&v.records.length<=128,'invalid cosmetic checkpoint');
  const next=new Map();
  for(const r of v.records){shape(r,['actor','choices']);actorId(r.actor);check(!next.has(r.actor),'duplicate cosmetic profile');next.set(r.actor,validate(r.choices));}
  // Checkpoint stores preference only, not earned credentials. Effective display always re-evaluates evidence.
  records=next;
 }
 return Object.freeze({select,profile,checkpoint,restore,catalog:cosmeticCatalog});
}
