import {CodingWorkspace} from "../coding-workspace/workspace.mjs";
const duplicate = `
// Sanguine synthetic duplicate fixture (unused).
priv fn unused_count_ready(states: [bool]) -> u64 {
    let ready: u64 = 0
    for state in states {
        if state { ready += 1 }
    }
    ready
}
`;
export const FIXTURE_DUPLICATE=duplicate;
const bytes=s=>Buffer.byteLength(s);
export class GlobalCleanup{
 #projects=new Map();#plans=new Map();#busy=false;
 constructor(projects){
  if(!Array.isArray(projects)||projects.length<1||projects.length>16)throw new Error("invalid scope");
  for(const p of projects){
   if(!/^[a-z0-9-]{1,40}$/.test(p.id)||this.#projects.has(p.id)||!(p.workspace instanceof CodingWorkspace))throw new Error("invalid owned workspace");
   this.#projects.set(p.id,p.workspace);
  }
 }
 async audit({approved=false}={}){
  if(approved!==true||this.#busy)throw new Error("cleanup audit denied");
  this.#busy=true;this.#plans.clear();
  try{
   const results=[];
   for(const [id,w] of this.#projects){
    const before=w.source(),index=before.indexOf(duplicate);
    if(index<0||before.indexOf(duplicate,index+duplicate.length)>=0){results.push({id,state:"no-known-safe-change",bytes:bytes(before)});continue}
    const after=before.slice(0,index)+before.slice(index+duplicate.length);
    const p=w.proposal({name:"main.blood",source:after},{approved:true});
    const v=await w.verify({approved:true});
    const row={id,state:v.passed?"verified":"rejected",digest:p.digest,beforeBytes:bytes(before),afterBytes:bytes(after),savedBytes:bytes(before)-bytes(after)};
    if(v.passed)this.#plans.set(id,row);
    results.push(row);
   }
   return results;
  }finally{this.#busy=false}
 }
 apply(id,digest,{approved=false}={}){
  if(approved!==true||this.#busy||!this.#plans.has(id)||this.#plans.get(id).digest!==digest)throw new Error("cleanup apply denied");
  const w=this.#projects.get(id);w.apply(digest,{approved:true});this.#plans.delete(id);
  return {id,state:"applied"};
 }
 undo(id,{approved=false}={}){
  if(approved!==true||this.#busy||!this.#projects.has(id))throw new Error("cleanup undo denied");
  this.#projects.get(id).undo({approved:true});return {id,state:"restored"};
 }
}
