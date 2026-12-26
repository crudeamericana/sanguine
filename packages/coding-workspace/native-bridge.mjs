// Disposable, trusted coding proof: only exact first-widget fixture changes may execute.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import {spawnSync} from "node:child_process";
import {CodingWorkspace} from "./workspace.mjs";
const [directory,blood,baselinePath]=process.argv.slice(2);
const original=fs.readFileSync(baselinePath,"utf8");
const good=original.replace("widget([true, false, true, true])","widget([true, true, true, true])");
const bad=original.replace("count_ready([true, false, true]) == 2","count_ready([true, false, true]) == 999");
if(good===original||bad===original)throw new Error("fixture mismatch");
let diagnostic="";
function run(program,args,stage){
 const r=spawnSync(program,args,{cwd:stage,env:{PATH:process.env.PATH,HOME:directory,BLOOD_OFFLINE:"1",BLOOD_TOOLCHAIN_AUTO:"0",BLOOD_NO_VERDICT_CACHE:"1",BLOOD_CC:process.env.BLOOD_CC||"/usr/bin/clang"},timeout:60000,maxBuffer:1024*1024,encoding:"utf8"});
 if(r.status!==0)diagnostic=(args.join(" ")||"widget output")+": "+(r.error?.code||r.signal||r.status)+" "+String(r.stderr||r.stdout||"").replace(/\s+/g," ").slice(0,700);
 return {ok:r.status===0,stdout:r.stdout||""};
}
const w=new CodingWorkspace(directory,async({stage,source})=>{
 if(source!==good&&source!==bad)return false;
 if(!run(blood,["test","--engine","vm"],stage).ok)return false;
 if(!run(blood,["check"],stage).ok||!run(blood,["lint"],stage).ok)return false;
 const executable=path.join(stage,"widget");
 if(!run(blood,["build","-o",executable],stage).ok)return false;
 const actual=run(executable,[],stage);
 return actual.ok&&actual.stdout===JSON.stringify({blocks:[{text:"Sample checklist: 4/4 ready",type:"text"}],format:"sanguine.widget.v1"})+"\n";
});
let digest=null;
const reply=(ok,text,count=0)=>console.log(JSON.stringify({ok,text,count}));
for await(const line of readline.createInterface({input:process.stdin,crlfDelay:Infinity})){
 if(Buffer.byteLength(line)>12000)break;
 try{
  const m=JSON.parse(line);if(m.approved!==true)throw new Error();
  if(m.kind==="source")reply(true,w.source());
  else if(m.kind==="prepare"){
   const p=w.proposal({name:"main.blood",source:m.bad===true?bad:good},{approved:true});digest=p.digest;
   reply(true,m.bad===true?"- assert count_ready([true, false, true]) == 2\n+ assert count_ready([true, false, true]) == 999":"- widget([true, false, true, true])\n+ widget([true, true, true, true])");
  }else if(m.kind==="verify"){
   diagnostic="";const p=await w.verify({approved:true});reply(p.passed,p.passed?"Blood test/check/lint/build and output passed":"Verification failed; original untouched"+(diagnostic?": "+diagnostic:""));
  }else if(m.kind==="apply"){const source=w.apply(digest,{approved:true});reply(true,source)}
  else if(m.kind==="undo"){const source=w.undo({approved:true});reply(true,source)}
  else if(m.kind==="cancel"){w.cancel();digest=null;reply(true,"Proposal canceled")}
  else throw new Error();
 }catch{reply(false,"Operation denied or workspace unavailable")}
}
