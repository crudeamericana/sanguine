// Trusted operator manifest. The HTTP surface has no configuration or enrollment writes.
// The manifest is local operator-reviewed input, not remotely supplied authority.
import {createRoomPreview} from "./room-preview.mjs";
const hex=/^[0-9a-f]{64}$/;
const slug=/^[a-z0-9-]{1,40}$/;
const recordKeys=["approved","epoch","listed","moderator","name","retired","roomId","writeApproved","writers"];
const sameKeys=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===keys.join(",");
export function readReviewedManifest(text){
 if(typeof text!=="string"||Buffer.byteLength(text)>131072)throw Error("manifest size");
 const v=JSON.parse(text);
 if(!sameKeys(v,["records","version"])||v.version!==1||!Array.isArray(v.records)||v.records.length>64)throw Error("manifest shape");
 const seen=new Set(),latest=new Map();
 for(const r of v.records){
  if(!sameKeys(r,recordKeys)||r.approved!==true||typeof r.name!=="string"||!slug.test(r.name)||!Number.isSafeInteger(r.epoch)||r.epoch<1||r.epoch>999999999||typeof r.roomId!=="string"||!hex.test(r.roomId)||typeof r.moderator!=="string"||!hex.test(r.moderator)||!Array.isArray(r.writers)||r.writers.length<1||r.writers.length>8||r.writers.some((w,i)=>typeof w!=="string"||!hex.test(w)||(i>0&&w<=r.writers[i-1]))||!r.writers.includes(r.moderator)||typeof r.retired!=="boolean"||typeof r.listed!=="boolean"||typeof r.writeApproved!=="boolean"||(r.retired&&(r.listed||r.writeApproved)))throw Error("invalid reviewed record");
  const prior=latest.get(r.name);
  if(seen.has(r.roomId)||r.epoch!==(prior?.epoch??0)+1||(prior&&!prior.retired))throw Error("invalid retained history");
  seen.add(r.roomId);latest.set(r.name,r);
 }
 if(latest.size>32||[...latest.values()].filter(r=>!r.retired).length>8)throw Error("manifest room bound");
 return v.records.map(r=>Object.freeze({...r,writers:Object.freeze([...r.writers])}));
}
const retiredAdapter=Object.freeze({params(){throw Error("retired room")},read(){throw Error("retired room")},status(){throw Error("retired room")}});
// Resolver is operator code mapping exact immutable room ID to fixed reviewed native adapter.
// Never listen before this function returns successfully. Default is read-only.
export function createReviewedGateway({manifestText,resolveAdapter,allowWrites=false,origin,limit,windowMs}={}){
 if(typeof resolveAdapter!=="function"||typeof allowWrites!=="boolean")throw Error("operator adapter resolver required");
 const records=readReviewedManifest(manifestText);
 const registry=createRoomPreview({origin,limit,windowMs});
 for(const r of records){
  const adapter=r.retired?retiredAdapter:resolveAdapter(r.roomId);
  if(!r.retired&&r.writeApproved&&allowWrites&&typeof adapter?.submit!=="function")throw Error("approved write adapter unavailable");
  registry.register({...r,adapter,readOnly:!allowWrites||!r.writeApproved});
  if(r.retired)registry.retire(r.name,{approved:true});
 }
 return registry;
}
