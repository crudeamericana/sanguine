import fs from "node:fs";
import path from "node:path";
import {randomBytes,scryptSync,createCipheriv,createDecipheriv,createHash} from "node:crypto";
const LIMIT=800000, AAD=Buffer.from("sanguine-selected-recall-v1");
const sha=b=>createHash("sha256").update(b).digest("hex");
function validText(s,max){if(typeof s!=="string"||!s.trim()||Buffer.byteLength(s)>max)throw new Error("invalid reference");return s}
const same=(a,b)=>Boolean(a&&b&&a.dev===b.dev&&a.ino===b.ino);
const unchanged=(a,b)=>same(a,b)&&a.size===b.size&&a.mode===b.mode&&a.uid===b.uid&&a.nlink===b.nlink&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;
function privateDirectory(d){
 if(!path.isAbsolute(d)||fs.realpathSync(d)!==d)throw new Error("private canonical directory required");
 const st=fs.lstatSync(d,{bigint:true});
 if(!st.isDirectory()||(st.mode&0o7777n)!==0o700n||st.uid!==BigInt(process.getuid()))throw new Error("owner-only directory required");
 return st;
}
function maybeStat(p){try{return fs.lstatSync(p,{bigint:true})}catch(e){if(e.code==='ENOENT')return null;throw e}}
function safeFile(st){return st&&st.isFile()&&st.uid===BigInt(process.getuid())&&(st.mode&0o7777n)===0o600n&&st.nlink===1n}
function readFile(p){
 const before=maybeStat(p);if(!before)return null;
 if(!safeFile(before)||before.size>BigInt(LIMIT))throw new Error("invalid vault file");
 const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
 try{
  const st=fs.fstatSync(fd,{bigint:true});if(!safeFile(st)||!unchanged(st,before))throw new Error("vault changed; reopen before editing");
  const out=Buffer.alloc(Number(st.size));let offset=0;
  while(offset<out.length){const n=fs.readSync(fd,out,offset,out.length-offset,offset);if(n===0)throw new Error("vault changed; reopen before editing");offset+=n}
  if(!unchanged(st,fs.fstatSync(fd,{bigint:true}))||!unchanged(st,maybeStat(p)))throw new Error("vault changed; reopen before editing");return out;
 }finally{fs.closeSync(fd)}
}
function derive(pass,salt){
 if(typeof pass!=="string"||pass.length<12||Buffer.byteLength(pass)>1024)throw new Error("passphrase length");
 return scryptSync(pass,salt,32,{N:16384,r:8,p:1,maxmem:64*1024*1024});
}
function stateOK(s){
 if(!s||typeof s.paused!=="boolean"||!Array.isArray(s.entries)||s.entries.length>100)throw new Error("invalid vault data");
 const ids=new Set();
 for(const e of s.entries){
  if(!e||!(/^[0-9a-f]{32}$/.test(e.id))||ids.has(e.id))throw new Error("invalid item");ids.add(e.id);
  validText(e.label,256);validText(e.text,4096);
  if(e.url!==null) referenceURL(e.url);
 }
 return s;
}
function referenceURL(value){
 validText(value,2048);const u=new URL(value);
 if(!["https:","http:"].includes(u.protocol)||u.username||u.password)throw new Error("invalid reference URL");
 // Never fetch this address; it is only a user-selected label.
 return value;
}
function encrypt(state,key,salt){
 const iv=randomBytes(12),c=createCipheriv("aes-256-gcm",key,iv);c.setAAD(AAD);
 const data=Buffer.concat([c.update(JSON.stringify(state),"utf8"),c.final()]);
 return Buffer.from(JSON.stringify({v:1,salt:salt.toString("base64"),iv:iv.toString("base64"),tag:c.getAuthTag().toString("base64"),data:data.toString("base64")}));
}
function decrypt(bytes,pass){
 try{
  const o=JSON.parse(bytes);
  if(o.v!==1)throw new Error();
  const salt=Buffer.from(o.salt,"base64"),iv=Buffer.from(o.iv,"base64"),tag=Buffer.from(o.tag,"base64"),data=Buffer.from(o.data,"base64");
  if(salt.length!==16||iv.length!==12||tag.length!==16||data.length>LIMIT)throw new Error();
  const key=derive(pass,salt);
  try{
   const d=createDecipheriv("aes-256-gcm",key,iv);d.setAAD(AAD);d.setAuthTag(tag);
   return {state:stateOK(JSON.parse(Buffer.concat([d.update(data),d.final()]).toString("utf8"))),key,salt};
  }catch(e){key.fill(0);throw e}
 }catch{throw new Error("vault locked or damaged")}
}
export class RecallVault{
 #state;#key;#salt;#path;#root;#rootStat;#digest;#closed=false;
 constructor(directory,pass){
  this.#root=directory;this.#rootStat=privateDirectory(directory);this.#path=path.join(directory,"recall.v1.enc");
  const bytes=readFile(this.#path);
  if(bytes){const d=decrypt(bytes,pass);this.#state=d.state;this.#key=d.key;this.#salt=d.salt;this.#digest=sha(bytes)}
  else{this.#state={paused:true,entries:[]};this.#salt=randomBytes(16);this.#key=derive(pass,this.#salt);this.#digest=null}
 }
 #verifyRoot(){if(!same(privateDirectory(this.#root),this.#rootStat))throw new Error("vault directory changed; reopen before editing")}
 #open(){if(this.#closed)throw new Error("vault closed");this.#verifyRoot();const bytes=readFile(this.#path);if((bytes?sha(bytes):null)!==this.#digest)throw new Error("vault changed; reopen before editing");this.#verifyRoot()}
 #save(next){
  this.#open();stateOK(next);
  const lockPath=this.#path+".lock",temp=this.#path+"."+randomBytes(8).toString("hex");
  let lock=null,fd=null,lockStat=null,tempStat=null;
  try{
   lock=fs.openSync(lockPath,fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY|fs.constants.O_NOFOLLOW,0o600);
   lockStat=fs.fstatSync(lock,{bigint:true});if(!safeFile(lockStat))throw new Error("unsafe vault lock");
   this.#verifyRoot();const old=readFile(this.#path);
   if((old?sha(old):null)!==this.#digest)throw new Error("vault changed; reopen before editing");
   const bytes=encrypt(next,this.#key,this.#salt);if(bytes.length>LIMIT)throw new Error("vault size limit");
   fd=fs.openSync(temp,fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY|fs.constants.O_NOFOLLOW,0o600);
   tempStat=fs.fstatSync(fd,{bigint:true});if(!safeFile(tempStat))throw new Error("unsafe vault temporary file");
   fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);tempStat=fs.fstatSync(fd,{bigint:true});fs.closeSync(fd);fd=null;
   this.#verifyRoot();const checkOld=readFile(this.#path);if((checkOld?sha(checkOld):null)!==this.#digest||!unchanged(lockStat,maybeStat(lockPath))||!unchanged(tempStat,maybeStat(temp)))throw new Error("vault changed; reopen before editing");
   fs.renameSync(temp,this.#path);this.#verifyRoot();const installed=maybeStat(this.#path);if(!same(installed,tempStat)||!safeFile(installed)||installed.size!==tempStat.size)throw new Error("vault replacement failed");
   const rootFd=fs.openSync(this.#root,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);try{if(!same(this.#rootStat,fs.fstatSync(rootFd,{bigint:true})))throw new Error("vault directory changed");fs.fsyncSync(rootFd)}finally{fs.closeSync(rootFd)}
   this.#state=next;this.#digest=sha(bytes);
  }finally{
   if(fd!==null)fs.closeSync(fd);
   if(lock!==null)fs.closeSync(lock);
   // Never remove a path replacement or file from a different directory.
   try{this.#verifyRoot();if(same(tempStat,maybeStat(temp))&&safeFile(maybeStat(temp)))fs.unlinkSync(temp);if(same(lockStat,maybeStat(lockPath))&&safeFile(maybeStat(lockPath)))fs.unlinkSync(lockPath)}catch{}
  }
 }
 get paused(){this.#open();return this.#state.paused}
 setPaused(value,{approved=false}={}){
  if(approved!==true||typeof value!=="boolean")throw new Error("capture permission denied");
  this.#save({...this.#state,paused:value});
 }
 addSelected({label,text,url=null},{approved=false}={}){
  this.#open();if(approved!==true||this.#state.paused)throw new Error("capture permission denied");
  const e={id:randomBytes(16).toString("hex"),label:validText(label,256),text:validText(text,4096),url:url===null?null:referenceURL(url)};
  this.#save({...this.#state,entries:[...this.#state.entries,e]});return e.id;
 }
 search(query){
  this.#open();const q=validText(query,256).toLowerCase();
  return structuredClone(this.#state.entries.filter(e=>(e.label+" "+e.text).toLowerCase().includes(q)));
 }
 remove(id,{approved=false}={}){
  this.#open();if(approved!==true||!this.#state.entries.some(e=>e.id===id))throw new Error("deletion denied");
  this.#save({...this.#state,entries:this.#state.entries.filter(e=>e.id!==id)});
 }
 // Explicitly select IDs for a single handoff. Nothing here sends a network request.
 prepareTransfer(ids,{approved=false}={}){
  this.#open();if(approved!==true||!Array.isArray(ids)||ids.length===0||ids.length>8||new Set(ids).size!==ids.length)throw new Error("transfer denied");
  return ids.map(id=>{const item=this.#state.entries.find(e=>e.id===id);if(!item)throw new Error("transfer denied");return structuredClone(item)});
 }
 close(){if(!this.#closed){this.#key.fill(0);this.#state={paused:true,entries:[]};this.#closed=true}}
}
