// Synthetic owned-project cleanup proof. Only the exact reviewed fixture is executable.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import {spawnSync} from "node:child_process";
import {CodingWorkspace} from "../coding-workspace/workspace.mjs";
import {GlobalCleanup,FIXTURE_DUPLICATE} from "./cleanup.mjs";
const [a,b,blood,originalPath]=process.argv.slice(2);
const original=fs.readFileSync(originalPath,"utf8"), seeded=original+FIXTURE_DUPLICATE;
const p=path.join(a,"main.blood");
if(fs.readFileSync(p,"utf8")!==seeded||fs.readFileSync(path.join(b,"main.blood"),"utf8")!==original)throw new Error("unexpected synthetic fixtures");
const run=(program,args,cwd)=>{
 const r=spawnSync(program,args,{cwd,env:{PATH:"/usr/bin:/bin",HOME:a,BLOOD_OFFLINE:"1",BLOOD_TOOLCHAIN_AUTO:"0",BLOOD_NO_VERDICT_CACHE:"1",BLOOD_CC:"/usr/bin/clang"},timeout:60000,maxBuffer:1024*1024,encoding:"utf8"});
 return {ok:r.status===0,stdout:r.stdout||""};
};
function check(stage,lint){
 if(!run(blood,["test","--engine","vm"],stage).ok||!run(blood,["check"],stage).ok)return null;
 if(lint&&!run(blood,["lint"],stage).ok)return null;
 const exe=path.join(stage,"widget");if(!run(blood,["build","-o",exe],stage).ok)return null;
 const result=run(exe,[],stage);return result.ok?result.stdout:null;
}
const one=new CodingWorkspace(a,async({stage,source})=>{
 if(source!==original||fs.readFileSync(p,"utf8")!==seeded)return false;
 // Build both exact trusted fixture versions in separate disposable directories.
 const before=fs.mkdtempSync(path.join(a,".before-"));
 try{
  fs.writeFileSync(path.join(before,"main.blood"),seeded,{mode:0o600,flag:"wx"});
  fs.copyFileSync(path.join(a,"package.blood"),path.join(before,"package.blood"));
  const prior=check(before,false),after=check(stage,true);
  return prior!==null&&prior===after&&after.includes("Sample checklist: 3/4 ready");
 }finally{fs.rmSync(before,{recursive:true,force:true})}
});
const two=new CodingWorkspace(b,async()=>false);
const cleanup=new GlobalCleanup([{id:"seeded-widget",workspace:one},{id:"clean-widget",workspace:two}]);
let selected=null;
const reply=(ok,text,count=0)=>console.log(JSON.stringify({ok,text,count}));
for await(const line of readline.createInterface({input:process.stdin,crlfDelay:Infinity})){
 if(Buffer.byteLength(line)>4096)break;
 try{
  const m=JSON.parse(line);if(m.approved!==true)throw new Error();
  if(m.kind==="audit"){
   const report=await cleanup.audit({approved:true});selected=report.find(x=>x.state==="verified");
   reply(!!selected,report.map(x=>x.id+": "+x.state+(x.savedBytes?"; "+x.savedBytes+" source bytes removed; exact widget output retained":"")).join("\n"),report.length)
  }else if(m.kind==="apply"&&selected){cleanup.apply(selected.id,selected.digest,{approved:true});reply(true,"Applied exact verified cleanup");}
  else if(m.kind==="undo"&&selected){cleanup.undo(selected.id,{approved:true});reply(true,"Restored exact original");selected=null;}
  else throw new Error();
 }catch{reply(false,"Cleanup operation rejected")}
}
