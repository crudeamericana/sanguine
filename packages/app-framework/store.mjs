// Trusted local store. Widget declarations never see paths or execute code.
// Serialized, fail-closed updates; immutable package bytes and explicit approvals.
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {inspectPackage,approvedPackage,renderWidget,canonical,sha256} from './protocol.mjs';
const MAX_STATE=4*1024*1024, MAX_APPS=16, MAX_VERSIONS=4;
function check(ok,m){if(!ok)throw new Error(m);}
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
const shape=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
function regular(file,max){
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
 try{
  const s=fs.fstatSync(fd);check(s.isFile()&&s.nlink===1&&s.size>0&&s.size<=max,'invalid local store file');check((s.mode&0o077)===0,'store must be private');
  if(typeof process.getuid==='function')check(s.uid===process.getuid(),'store owner mismatch');
  const b=Buffer.alloc(s.size+1);let n=0;while(n<b.length){const got=fs.readSync(fd,b,n,b.length-n,null);if(!got)break;n+=got;}
  const after=fs.fstatSync(fd);check(n===s.size&&same(after,s)&&after.nlink===1&&after.size===s.size&&after.ctimeMs===s.ctimeMs&&after.mtimeMs===s.mtimeMs&&after.mode===s.mode&&after.uid===s.uid,'store changed during read');let located;try{located=fs.lstatSync(file)}catch{throw Error('store path changed during read')}check(same(located,s),'store path changed during read');return b.subarray(0,n);
 }finally{fs.closeSync(fd);}
}
function appId(x){check(typeof x==='string'&&/^[a-z][a-z0-9-]{1,63}$/.test(x),'invalid app id');return x;}
function verifyState(state,packages=null){
 check(shape(state,['format','apps'])&&state.format===1&&Array.isArray(state.apps)&&state.apps.length<=MAX_APPS,'invalid store');
 const ids=new Set();
 for(const app of state.apps){
  check(shape(app,['id','enabled','active','versions']),'invalid app record fields');appId(app.id);check(!ids.has(app.id),'duplicate app');ids.add(app.id);
  check(typeof app.enabled==='boolean'&&Array.isArray(app.versions)&&app.versions.length>0&&app.versions.length<=MAX_VERSIONS,'invalid record');
  check(Number.isInteger(app.active)&&app.active>=0&&app.active<app.versions.length,'invalid active version');
  const versions=new Set();
  for(const r of app.versions){
   check(shape(r,['bytes','approval']),'invalid version record fields');const pkg=packages?.get(r)??approvedPackage(inspectPackage(r.bytes),r.approval);if(packages)packages.set(r,pkg);
   check(pkg.manifest.id===app.id&&!versions.has(pkg.manifest.version),'invalid version record');versions.add(pkg.manifest.version);
  }
 }
 return state;
}
export class AppStore {
 #root;#rootIdentity;#state;#lock;#cache=null;
 constructor(root){
  check(path.isAbsolute(root),'absolute trusted store path required');
  try{fs.mkdirSync(root,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
  const s=fs.lstatSync(root);check(s.isDirectory()&&!s.isSymbolicLink()&&(s.mode&0o077)===0,'store must be a private real directory');
  if(typeof process.getuid==='function')check(s.uid===process.getuid(),'store owner mismatch');
  this.#root=fs.realpathSync(root);this.#rootIdentity=s;this.#state=path.join(this.#root,'state.json');this.#lock=path.join(this.#root,'locked');this.#verifyRoot();
 }
 #verifyRoot(){const s=fs.lstatSync(this.#root);check(s.isDirectory()&&!s.isSymbolicLink()&&same(s,this.#rootIdentity)&&(s.mode&0o077)===0&&s.uid===this.#rootIdentity.uid&&fs.realpathSync(this.#root)===this.#root,'store root changed');}
 #read(mutable=false,transactionPackages=null){
  this.#verifyRoot();
  let raw;try{raw=regular(this.#state,MAX_STATE);}catch(e){this.#cache=null;if(e.code==='ENOENT')return {format:1,apps:[]};throw e;}
  // Never trust cached timestamps/inodes. Reopen, validate private file and read
  // exact bounded bytes each time. Only identical bytes reuse verified parsing.
  if(this.#cache&&raw.equals(this.#cache.raw)){
   if(!mutable)return this.#cache.state;
   // Only application records and version arrays are mutable in transactions.
   // Verified immutable version records are never exposed or edited; reuse
   // their verification only after reopening and comparing the exact bytes.
   const apps=this.#cache.state.apps.map(a=>({...a,versions:[...a.versions]}));
   for(const app of apps)for(const record of app.versions)transactionPackages.set(record,this.#cache.packages.get(record));
   return {format:1,apps};
  }
  this.#cache=null;
  const packages=transactionPackages??new WeakMap(),state=verifyState(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)),packages);
  check(raw.toString('utf8')===canonical(state)+'\n','noncanonical store state');
  if(!mutable)this.#cache={raw,state,packages};
  return state;
 }
 #verified(record){return this.#cache?.packages.get(record)??approvedPackage(inspectPackage(record.bytes),record.approval);}

 #write(state,packages){
  this.#verifyRoot();verifyState(state,packages);const raw=canonical(state)+'\n';check(Buffer.byteLength(raw)<=MAX_STATE,'store cap');
  const tmp=path.join(this.#root,'.tmp-'+randomBytes(12).toString('hex'));
  let fd;
  try {fd=fs.openSync(tmp,'wx',0o600);fs.writeFileSync(fd,raw);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;this.#verifyRoot();fs.renameSync(tmp,this.#state);
   // Filesystem-specific directory sync may not be available; propagate failure
   // rather than reporting durable completion when durability is unknown.
   const dir=fs.openSync(this.#root,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY);
   try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}
   this.#cache={raw:Buffer.from(raw),state,packages};
  }finally{if(fd!==undefined)fs.closeSync(fd);try{fs.unlinkSync(tmp);}catch(e){if(e.code!=='ENOENT')throw e;}}
 }
 #update(fn){
  // A stale lock intentionally blocks writes. Owner can inspect/recover manually;
  // no automatic lock breaking or concurrent overwrites.
  this.#verifyRoot();fs.mkdirSync(this.#lock,{mode:0o700});const lock=fs.lstatSync(this.#lock);
  try{const packages=new WeakMap(),s=this.#read(true,packages);const r=fn(s,packages);check(same(fs.lstatSync(this.#lock),lock),'store lock changed');this.#write(s,packages);return r;}finally{this.#verifyRoot();check(same(fs.lstatSync(this.#lock),lock),'store lock changed');fs.rmdirSync(this.#lock);}
 }
 inspect(bytes){const p=inspectPackage(bytes);return {manifest:p.manifest,digest:p.digest,resources:p.resources};}
 install(bytes,approval){return this.installBatch([{bytes,approval}])[0];}
 installBatch(items){
  check(Array.isArray(items)&&items.length>0&&items.length<=4,'invalid install batch');
  const values=items.map(({bytes,approval})=>approvedPackage(inspectPackage(bytes),approval));
  return this.#update((s,packages)=>values.map(p=>{
   let a=s.apps.find(x=>x.id===p.manifest.id);
   if(!a){check(s.apps.length<MAX_APPS,'app count cap');a={id:p.manifest.id,enabled:true,active:0,versions:[]};s.apps.push(a);}
   const existing=a.versions.findIndex(v=>packages.get(v).manifest.version===p.manifest.version);
   if(existing!==-1){check(a.versions[existing].approval.digest===p.digest,'immutable version conflict');a.active=existing;a.enabled=true;return p.digest;}
   check(a.versions.length<MAX_VERSIONS,'version retention cap');
   const record={bytes:p.bytes,approval:{digest:p.digest,resources:p.resources}};packages.set(record,p);a.versions.push(record);
   a.active=a.versions.length-1;a.enabled=true;return p.digest;
  }));
 }
 // Verified board placement can only add absent IDs or reuse exact enabled
 // active declarations; never switch versions, revive disabled tools, or
 // overwrite an existing app. Recheck the complete store under its own lock.
 #missingValues(items){
  check(Array.isArray(items)&&items.length>0&&items.length<=4,'invalid exact install batch');
  const unique=new Map();
  for(const {bytes,approval} of items){
   const p=approvedPackage(inspectPackage(bytes),approval),old=unique.get(p.manifest.id);
   check(p.resources.length===0&&p.manifest.toolchain==='data-v1'&&p.bytes.source===p.bytes.artifact&&p.widget.blocks.every(b=>b.type==='text'),'only inert literal tools');
   check(!old||old.digest===p.digest&&canonical(old.bytes)===canonical(p.bytes),'conflicting board app ID');unique.set(p.manifest.id,p);
  }
  return [...unique.values()];
 }
 #missingPlan(state,values,packages=null){
  const missing=[],reused=[];
  for(const p of values){
   const a=state.apps.find(x=>x.id===p.manifest.id);
   if(!a){missing.push(p.manifest.id);continue}
   const record=a.versions[a.active],active=packages?.get(record)??this.#verified(record);
   check(a.enabled&&active.digest===p.digest&&canonical(active.bytes)===canonical(p.bytes),'Existing tool conflicts; no version activation or overwrite.');
   reused.push(p.manifest.id);
  }
  check(state.apps.length+missing.length<=MAX_APPS,'app count cap');
  return {revision:sha256(canonical(state)),missing,reused};
 }
 planMissingBatch(items){return this.#missingPlan(this.#read(),this.#missingValues(items))}
 installMissingBatch(items,revision){
  const values=this.#missingValues(items);check(typeof revision==='string'&&/^[a-f0-9]{64}$/.test(revision),'exact store review required');
  return this.#update((s,packages)=>{
   const plan=this.#missingPlan(s,values,packages);check(plan.revision===revision,'installed tools changed; review again');
   for(const p of values){if(!plan.missing.includes(p.manifest.id))continue;const record={bytes:p.bytes,approval:{digest:p.digest,resources:[]}};packages.set(record,p);s.apps.push({id:p.manifest.id,enabled:true,active:0,versions:[record]})}
   return plan;
  });
 }
 list(){return this.#read().apps.map(a=>({id:a.id,enabled:a.enabled,version:this.#verified(a.versions[a.active]).manifest.version,versions:a.versions.length}));}
 // Only verified enabled metadata, never widget bodies, source, grants or paths.
 library(){return this.#read().apps.filter(a=>a.enabled).map(a=>{const p=this.#verified(a.versions[a.active]);return {id:a.id,title:p.manifest.title,version:p.manifest.version,license:p.manifest.license,digest:p.digest,previewable:p.resources.length===0&&p.widget.blocks.every(b=>b.type==='text')&&Buffer.byteLength(p.manifest.title+'\n'+p.widget.blocks.map(b=>b.text).join('\n'))<=1024};});}

 disable(id){appId(id);this.#update(s=>{const a=s.apps.find(x=>x.id===id);check(a,'unknown app');a.enabled=false;});}
 rollback(id,version,approval){
  appId(id);return this.#update((s,packages)=>{
   const a=s.apps.find(x=>x.id===id);check(a,'unknown app');
   const index=a.versions.findIndex(v=>packages.get(v).manifest.version===version);check(index>=0,'unknown version');
   const p=approvedPackage(packages.get(a.versions[index]),approval);
   a.active=index;a.enabled=true;return p.digest;
  });
 }
 uninstall(id){appId(id);this.#update(s=>{const i=s.apps.findIndex(x=>x.id===id);check(i>=0,'unknown app');s.apps.splice(i,1);});}
 packageByDigest(digest){
  check(typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest),'invalid package digest');
  for(const a of this.#read().apps){if(!a.enabled)continue;for(const r of a.versions){const p=this.#verified(r);if(p.digest===digest){check(p.resources.length===0&&p.manifest.toolchain==='data-v1'&&p.bytes.source===p.bytes.artifact&&p.widget.blocks.every(b=>b.type==='text'),'only zero-grant literal recipes are portable');return structuredClone(p.bytes)}}}
  throw Error('exact installed recipe unavailable');
 }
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
