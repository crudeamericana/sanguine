import fs from "node:fs";
import path from "node:path";
import {createHash,randomBytes} from "node:crypto";
const hash=b=>createHash("sha256").update(b).digest("hex");
const file="main.blood",limit=65536;
function privateDir(d){
 if(!path.isAbsolute(d)||fs.realpathSync(d)!==d)throw new Error("canonical private workspace required");
 const s=fs.lstatSync(d);if(!s.isDirectory()||s.uid!==process.getuid()||(s.mode&0o077))throw new Error("private owned workspace required");
}
function read(p,max=limit){const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);try{const s=fs.fstatSync(fd);if(!s.isFile()||s.size>max||s.uid!==process.getuid())throw new Error("invalid workspace file");return fs.readFileSync(fd,"utf8")}finally{fs.closeSync(fd)}}
function atomic(p,value){
 const tmp=p+"."+randomBytes(8).toString("hex");
 const fd=fs.openSync(tmp,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
 try{fs.writeFileSync(fd,value);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
 try{fs.renameSync(tmp,p)}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
}
export class CodingWorkspace{
 #dir;#proposal=null;#undo=null;#busy=false;#verify;
 constructor(dir,verify){privateDir(dir);this.#dir=dir;this.#verify=verify;const p=path.join(dir,".undo.json");if(fs.existsSync(p)){const j=JSON.parse(read(p,400000));if(typeof j.before!=="string"||hash(j.before)!==j.base||!/^[0-9a-f]{64}$/.test(j.after))throw new Error("invalid undo journal");const current=hash(this.source());if(current===j.after)this.#undo=j;else if(current!==j.base)throw new Error("workspace changed; review recovery journal");}}
 source(){return read(path.join(this.#dir,file))}
 proposal({name,source},{approved=false}={}){
  if(approved!==true||this.#busy||name!==file||typeof source!=="string"||Buffer.byteLength(source)>limit)throw new Error("proposal denied");
  const before=this.source();if(before===source)throw new Error("empty change");
  this.#proposal={before,after:source,base:hash(before),digest:hash(source),passed:false};
  return this.preview();
 }
 preview(){
  if(!this.#proposal)throw new Error("no proposal");
  const p=this.#proposal;return {digest:p.digest,base:p.base,before:p.before,after:p.after,passed:p.passed};
 }
 cancel(){if(this.#busy)throw new Error("verification running");this.#proposal=null}
 async verify({approved=false}={}){
  if(approved!==true||!this.#proposal||this.#busy)throw new Error("verify denied");
  this.#busy=true;const p=this.#proposal;p.passed=false;
  const stage=fs.mkdtempSync(path.join(this.#dir,".stage-"));
  try{
   fs.writeFileSync(path.join(stage,file),p.after,{mode:0o600,flag:"wx"});
   fs.writeFileSync(path.join(stage,"package.blood"),read(path.join(this.#dir,"package.blood")),{mode:0o600,flag:"wx"});
   const outcome=await this.#verify({stage,source:p.after,digest:p.digest});
   p.passed=outcome===true && hash(read(path.join(stage,file)))===p.digest;
   return this.preview();
  }finally{this.#busy=false;fs.rmSync(stage,{recursive:true,force:true})}
 }
 #locked(fn){
  const p=path.join(this.#dir,".workspace-lock");let fd;
  try{fd=fs.openSync(p,fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY|fs.constants.O_NOFOLLOW,0o600);return fn()}
  finally{if(fd!==undefined){fs.closeSync(fd);fs.unlinkSync(p)}}
 }
 apply(digest,{approved=false}={}){
  if(approved!==true||this.#busy||!this.#proposal?.passed||digest!==this.#proposal.digest)throw new Error("apply denied");
  return this.#locked(()=>{
   const p=this.#proposal;
   if(hash(this.source())!==p.base)throw new Error("workspace changed; rebase");
   const journal={before:p.before,base:p.base,after:p.digest};
   atomic(path.join(this.#dir,".undo.json"),JSON.stringify(journal));
   atomic(path.join(this.#dir,file),p.after);
   this.#undo=journal;this.#proposal=null;
   return this.source();
  });
 }
 undo({approved=false}={}){
  if(approved!==true||this.#busy||!this.#undo)throw new Error("undo denied");
  return this.#locked(()=>{
   if(hash(this.source())!==this.#undo.after)throw new Error("workspace changed; undo denied");
   atomic(path.join(this.#dir,file),this.#undo.before);fs.unlinkSync(path.join(this.#dir,".undo.json"));this.#undo=null;return this.source();
  });
 }
}
