// Trusted local store. Widget declarations never see paths or execute code.
// Serialized, fail-closed updates; immutable package bytes and explicit approvals.
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {inspectPackage,approvedPackage,renderWidget,canonical} from './protocol.mjs';
const MAX_STATE=4*1024*1024, MAX_APPS=16, MAX_VERSIONS=4;
function check(ok,m){if(!ok)throw new Error(m);}
function regular(file,max){
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{
  const s=fs.fstatSync(fd);check(s.isFile()&&s.size<=max,'invalid local store file');check((s.mode&0o077)===0,'store must be private');
  if(typeof process.getuid==='function')check(s.uid===process.getuid(),'store owner mismatch');
  const b=Buffer.alloc(s.size+1);let n=0;while(n<b.length){const got=fs.readSync(fd,b,n,b.length-n,null);if(!got)break;n+=got;}
  const after=fs.fstatSync(fd);check(n===s.size&&after.size===s.size&&after.mtimeMs===s.mtimeMs&&after.mode===s.mode&&after.uid===s.uid,'store changed during read');return b.subarray(0,n);
 }finally{fs.closeSync(fd);}
}
function appId(x){check(typeof x==='string'&&/^[a-z][a-z0-9-]{1,63}$/.test(x),'invalid app id');return x;}
function verifyState(state,packages=null){
 check(state&&state.format===1&&Array.isArray(state.apps)&&state.apps.length<=MAX_APPS,'invalid store');
 const ids=new Set();
 for(const app of state.apps){
  appId(app.id);check(!ids.has(app.id),'duplicate app');ids.add(app.id);
  check(typeof app.enabled==='boolean'&&Array.isArray(app.versions)&&app.versions.length>0&&app.versions.length<=MAX_VERSIONS,'invalid record');
  check(Number.isInteger(app.active)&&app.active>=0&&app.active<app.versions.length,'invalid active version');
  const versions=new Set();
  for(const r of app.versions){
   const pkg=approvedPackage(inspectPackage(r.bytes),r.approval);if(packages)packages.set(r,pkg);
   check(pkg.manifest.id===app.id&&!versions.has(pkg.manifest.version),'invalid version record');versions.add(pkg.manifest.version);
  }
 }
 return state;
}
export class AppStore {
 #root;#state;#lock;#cache=null;
 constructor(root){
  check(path.isAbsolute(root),'absolute trusted store path required');
  try{fs.mkdirSync(root,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
  const s=fs.lstatSync(root);check(s.isDirectory()&&!s.isSymbolicLink()&&(s.mode&0o077)===0,'store must be a private real directory');
  if(typeof process.getuid==='function')check(s.uid===process.getuid(),'store owner mismatch');
  this.#root=root;this.#state=path.join(root,'state.json');this.#lock=path.join(root,'locked');
 }
 #read(mutable=false){
  let raw;try{raw=regular(this.#state,MAX_STATE);}catch(e){this.#cache=null;if(e.code==='ENOENT')return {format:1,apps:[]};throw e;}
  // Never trust cached timestamps/inodes. Reopen, validate private file and read
  // exact bounded bytes each time. Only identical bytes reuse verified parsing.
  if(!mutable&&this.#cache&&raw.equals(this.#cache.raw))return this.#cache.state;
  this.#cache=null;
  const packages=new WeakMap(),state=verifyState(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)),packages);
  if(!mutable)this.#cache={raw,state,packages};
  return state;
 }
 #verified(record){return this.#cache?.packages.get(record)??approvedPackage(inspectPackage(record.bytes),record.approval);}

 #write(state){
  verifyState(state);const raw=canonical(state)+'\n';check(Buffer.byteLength(raw)<=MAX_STATE,'store cap');
  const tmp=path.join(this.#root,'.tmp-'+randomBytes(12).toString('hex'));
  let fd;
  try {fd=fs.openSync(tmp,'wx',0o600);fs.writeFileSync(fd,raw);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.renameSync(tmp,this.#state);
   // Filesystem-specific directory sync may not be available; propagate failure
   // rather than reporting durable completion when durability is unknown.
   const dir=fs.openSync(this.#root,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY);
   try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}
  }finally{if(fd!==undefined)fs.closeSync(fd);try{fs.unlinkSync(tmp);}catch(e){if(e.code!=='ENOENT')throw e;}}
 }
 #update(fn){
  // A stale lock intentionally blocks writes. Owner can inspect/recover manually;
  // no automatic lock breaking or concurrent overwrites.
  fs.mkdirSync(this.#lock,{mode:0o700});
  try{const s=this.#read(true);const r=fn(s);this.#write(s);return r;}finally{fs.rmdirSync(this.#lock);}
 }
 inspect(bytes){const p=inspectPackage(bytes);return {manifest:p.manifest,digest:p.digest,resources:p.resources};}
 install(bytes,approval){
  const p=approvedPackage(inspectPackage(bytes),approval);
  return this.#update(s=>{
   let a=s.apps.find(x=>x.id===p.manifest.id);
   if(!a){check(s.apps.length<MAX_APPS,'app count cap');a={id:p.manifest.id,enabled:true,active:0,versions:[]};s.apps.push(a);}
   const existing=a.versions.findIndex(v=>inspectPackage(v.bytes).manifest.version===p.manifest.version);
   if(existing!==-1){check(a.versions[existing].approval.digest===p.digest,'immutable version conflict');a.active=existing;a.enabled=true;return p.digest;}
   check(a.versions.length<MAX_VERSIONS,'version retention cap');
   a.versions.push({bytes:p.bytes,approval:{digest:p.digest,resources:p.resources}});
   a.active=a.versions.length-1;a.enabled=true;return p.digest;
  });
 }
 list(){return this.#read().apps.map(a=>({id:a.id,enabled:a.enabled,version:this.#verified(a.versions[a.active]).manifest.version,versions:a.versions.length}));}
 disable(id){appId(id);this.#update(s=>{const a=s.apps.find(x=>x.id===id);check(a,'unknown app');a.enabled=false;});}
 rollback(id,version,approval){
  appId(id);return this.#update(s=>{
   const a=s.apps.find(x=>x.id===id);check(a,'unknown app');
   const index=a.versions.findIndex(v=>inspectPackage(v.bytes).manifest.version===version);check(index>=0,'unknown version');
   const p=approvedPackage(inspectPackage(a.versions[index].bytes),approval);
   a.active=index;a.enabled=true;return p.digest;
  });
 }
 uninstall(id){appId(id);this.#update(s=>{const i=s.apps.findIndex(x=>x.id===id);check(i>=0,'unknown app');s.apps.splice(i,1);});}
 projection(id){
  // Read one validated immutable active version; no resource grants or executable content.
  appId(id);const a=this.#read().apps.find(x=>x.id===id);check(a&&a.enabled,'approved installed declaration required');
  const r=a.versions[a.active],p=this.#verified(r);
  check(p.resources.length===0&&p.widget.blocks.every(b=>b.type==='text'),'only zero-grant literal widgets can refresh the canvas');
  const view=renderWidget(p,new Map()),text=view.title+'\n'+view.blocks.map(b=>b.text).join('\n');
  check(text.trim()&&Buffer.byteLength(text)<=1024,'selected projection exceeds canvas bound');
  return Object.freeze({id,version:p.manifest.version,digest:p.digest,text});
 }
 render(id,context){
  appId(id);const a=this.#read().apps.find(x=>x.id===id);check(a&&a.enabled,'app unavailable or disabled');
  const r=a.versions[a.active],p=this.#verified(r);
  // Rendering is a bounded declaration interpretation returning plain text,
  // no child processes, eval, dynamic imports, native binaries or widgets' own I/O.
  return renderWidget(p,context);
 }
}
