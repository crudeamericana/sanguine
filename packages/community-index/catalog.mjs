// Blood Watch offline static metadata importer. Never fetch, execute, install or trust repo text.
import {createHash} from "node:crypto";
const MAX=4*1024*1024;
const component=s=>typeof s==="string"&&/^[A-Za-z0-9_.-]{1,100}$/.test(s)&&s!=="."&&s!=="..";
const clean=(s,max)=>typeof s==="string"&&Buffer.byteLength(s)<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s);
const sha=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const timestamp=s=>typeof s==="string"&&Number.isFinite(Date.parse(s))&&/^\d{4}-\d\d-\d\dT/.test(s);
export function importCatalog(raw){
 const b=Buffer.from(raw);if(b.length<2||b.length>MAX)throw Error("catalog byte limit");
 const s=new TextDecoder("utf-8",{fatal:true}).decode(b),v=JSON.parse(s);
 if(v?.schemaVersion!==1||!timestamp(v.capturedAt)||!Array.isArray(v.repos)||v.repos.length>2000)throw Error("invalid catalog");
 const names=new Set();
 const rows=v.repos.map(r=>{
  if(typeof r.name!=="string")throw Error("invalid repo");
  const [owner,name,...extra]=r.name.split("/");
  if(extra.length||!component(owner)||!component(name)||r.owner!==owner||!sha.test(r.commit)||typeof r.archived!=="boolean"||!clean(r.description??"",1024)||!clean(r.license??"",64)||!timestamp(r.pushedAt))throw Error("invalid row");
  const key=r.name.toLowerCase();if(names.has(key))throw Error("duplicate repo");names.add(key);
  const license=r.license??null;
  return Object.freeze({name:r.name,commit:r.commit,description:r.description??"",license,archived:r.archived,pushedAt:r.pushedAt,
   source:"https://github.com/"+owner+"/"+name+(r.commit.length===40?"/tree/"+r.commit:""),revisionKind:r.commit.length===40?"reported-git-sha1":"unverified-64-hex",disposition:r.archived?"archived-discovery-only":!license?"license-unknown-discovery-only":r.commit.length!==40?"revision-unverified-discovery-only":"discovery-only"});
 });
 return Object.freeze({source:"https://github.com/anomalyco/blood-watch",capturedAt:v.capturedAt,sha256:createHash("sha256").update(b).digest("hex"),rows:Object.freeze(rows)});
}
export function searchCatalog(snapshot,q,{limit=50}={}){
 if(typeof q!=="string"||q.length<1||q.length>100||!Number.isInteger(limit)||limit<1||limit>100)throw Error("invalid search");
 const k=q.toLowerCase();return snapshot.rows.filter(r=>(r.name+" "+r.description).toLowerCase().includes(k)).slice(0,limit)
}
