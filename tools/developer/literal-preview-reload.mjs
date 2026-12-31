// Developer-only literal preview rebuild/restart. Not a native hot loader or
// production route. No commands, imports supplied by source, watches or grants.
import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {canonical,makePackage,inspectPackage,renderWidget,sha256} from '../../packages/app-framework/protocol.mjs';
const MAX=16384,HEX=/^[a-f0-9]{64}$/;
const fail=()=>{throw Error('developer preview denied')};
const shape=(v,keys)=>v&&Object.getPrototypeOf(v)===Object.prototype&&Reflect.ownKeys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)&&Object.getOwnPropertyDescriptor(v,k).value!==undefined);
function parse(bytes){
 if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>MAX)fail();
 const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),v=JSON.parse(raw);
 if(raw!==canonical(v)+'\n'||!shape(v,['format','id','version','title','license','blocks'])||v.format!=='paradise.dev.literal.v1'||!Array.isArray(v.blocks)||v.blocks.length<1||v.blocks.length>32||
 v.blocks.some(b=>!shape(b,['type','text'])||b.type!=='text'||typeof b.text!=='string'||!b.text.isWellFormed()))fail();
 return v;
}
const clone=v=>JSON.parse(JSON.stringify(v));
const state=(selection=0)=>({schema:1,selection});
function build(bytes){
 const s=parse(bytes);
 const pkg=inspectPackage(makePackage({id:s.id,version:s.version,title:s.title,license:s.license,source:bytes,blocks:s.blocks,resources:[]}));
 if(pkg.resources.length||pkg.manifest.toolchain!=='data-v1')fail();
 return {id:pkg.manifest.id,manifestDigest:pkg.digest,preview:renderWidget(pkg,new Map()),stateSchema:sha256(Buffer.from(canonical({schema:1,blocks:s.blocks.map(b=>b.type)})))};
}
// Explicitly selected source only; no symlinks, directories, devices or huge reads.
export async function readSelectedLiteral(path){
 if(typeof path!=='string'||!path||path.includes('\0'))fail();
 const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const a=await file.stat({bigint:true});if(!a.isFile()||a.size<1n||a.size>BigInt(MAX))fail();
  const out=Buffer.alloc(Number(a.size)+1);let n=0;
  while(n<out.length){const r=await file.read(out,n,out.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead}
  const b=await file.stat({bigint:true});
  if(n!==Number(a.size)||a.dev!==b.dev||a.ino!==b.ino||a.size!==b.size||a.mtimeNs!==b.mtimeNs||a.ctimeNs!==b.ctimeNs)fail();
  return Buffer.from(out.subarray(0,n));
 }finally{await file.close()}
}
export class LiteralPreviewSession{
 #current=null;#revision=0;#selection=0;#pending=null;#closed=false;
 get snapshot(){return this.#current?clone({revision:this.#revision,...this.#current,state:state(this.#selection)}):null}
 get revision(){return this.#revision}
 select(index){if(this.#closed||!this.#current||!Number.isSafeInteger(index)||index<0||index>=this.#current.preview.blocks.length)fail();this.#selection=index;return this.snapshot}
 cancel(){this.#pending?.abort()}
 close(){this.cancel();this.#closed=true;this.#current=null;this.#selection=0}
 async reload(bytes,approval,{signal}={}){
  if(this.#closed||this.#pending||!(bytes instanceof Uint8Array)||bytes.byteLength<1||bytes.byteLength>MAX||
   !shape(approval,['approved','origin','revision','sha256'])||approval.approved!==true||approval.origin!=='developer-selected-local'||approval.revision!==this.#revision||typeof approval.sha256!=='string'||!HEX.test(approval.sha256)||
   (signal!==undefined&&!(signal instanceof AbortSignal)))fail();
  const source=Buffer.from(bytes);if(sha256(source)!==approval.sha256)fail();
  const revision=this.#revision,expected=approval.sha256,controller=new AbortController();this.#pending=controller;
  const stop=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
  try{
   stop.throwIfAborted();await new Promise(resolve=>setImmediate(resolve));stop.throwIfAborted();
   const candidate=build(source); // actual canonical package and renderer, no code execution.
   stop.throwIfAborted();
   if(this.#closed||revision!==this.#revision||sha256(source)!==expected||this.#revision===Number.MAX_SAFE_INTEGER)fail();
   const selection=this.#current?.id===candidate.id&&this.#current.stateSchema===candidate.stateSchema?this.#selection:0;
   this.#current={...candidate,sourceDigest:expected};this.#revision++;this.#selection=selection;
   return this.snapshot;
  }finally{this.#pending=null}
 }
}
