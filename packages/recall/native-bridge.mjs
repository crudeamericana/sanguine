// Explicit selected-reference UI bridge; no capture APIs or provider connections.
import readline from "node:readline";
import {RecallVault} from "./vault.mjs";
const d=process.argv[2];
let v=null, selected=null;
const r=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
const reply=(ok,text,count=0)=>console.log(JSON.stringify({ok,text,count}));
try{
 for await(const line of r){
  if(Buffer.byteLength(line)>15000)break;
  try{
   const m=JSON.parse(line);
   if(m.kind==="unlock"){
    if(v||m.approved!==true)throw new Error();
    v=new RecallVault(d,m.passphrase);reply(true,v.paused?"Capture paused":"Capture enabled");
   }else if(!v||m.approved!==true)throw new Error();
   else if(m.kind==="pause"){v.setPaused(m.value,{approved:true});reply(true,v.paused?"Capture paused":"Capture enabled")}
   else if(m.kind==="add"){v.addSelected({label:m.label,text:m.text},{approved:true});selected=null;reply(true,"Selected reference saved")}
   else if(m.kind==="search"){
    const found=v.search(m.query); selected=found.length===1?found[0].id:null;
    reply(true,found.length===1?found[0].label+": "+found[0].text:found.length===0?"No matching references":"Refine search to one reference",found.length)
   }else if(m.kind==="prepare"&&selected){
    const item=v.prepareTransfer([selected],{approved:true})[0];reply(true,"Handoff preview (not sent): "+item.text,1)
   }else if(m.kind==="delete"&&selected){
    v.remove(selected,{approved:true});selected=null;reply(true,"Selected reference deleted")
   }else throw new Error();
  }catch{reply(false,"Request denied or vault unavailable")}
 }
}finally{v?.close()}
