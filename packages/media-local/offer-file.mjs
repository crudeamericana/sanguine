// Trusted local host only. No widget access, public listeners, or discovery.
import {mkdir,lstat,realpath,open,unlink} from "node:fs/promises";
import {constants} from "node:fs";
import {join,resolve} from "node:path";
import {randomBytes} from "node:crypto";
import {verifyMediaDescriptor} from "./store.mjs";
import {startLoopbackOffer,acceptLoopbackOffer} from "./peer-loopback.mjs";

const ID=/^[0-9a-f]{32}$/,TOKEN=/^[0-9a-f]{64}$/,MAX_RECORD=4096,TTL=9000;
const fail=()=>Error("invalid or unavailable private local offer");
function approval(d,approvedSignature,rightsConfirmed){
 verifyMediaDescriptor(d);
 if(rightsConfirmed!==true||approvedSignature!==d.signature)throw Error("explicit exact media consent required");
}
function publicView({id,descriptor,expiresAt}){return Object.freeze({id,descriptor:Object.freeze({...descriptor}),expiresAt})}
function privateOwner(s){return typeof process.getuid==="function"&&s.uid===process.getuid()&&(s.mode&0o077)===0}

export async function createLocalOfferController({source,destination,root}={}){
 if(typeof root!=="string"||!root)throw Error("private offer directory required");
 const directory=resolve(root);
 try{await mkdir(directory,{mode:0o700})}catch(e){if(e.code!=="EEXIST")throw e}
 async function checkRoot(){
  const s=await lstat(directory);
  if(!s.isDirectory()||!privateOwner(s)||await realpath(directory)!==directory)throw Error("private owner-controlled offer directory required");
  return s;
 }
 const identity=await checkRoot();
 async function stableRoot(){const s=await checkRoot();if(s.dev!==identity.dev||s.ino!==identity.ino)throw fail()}
 function pathFor(id){if(typeof id!=="string"||!ID.test(id))throw fail();return join(directory,id+".offer")}
 let active=null,starting=false,closed=false,receiving=null;
 async function forget(id){await stableRoot();try{await unlink(pathFor(id))}catch(e){if(e.code!=="ENOENT")throw e}}
 async function read(id){
  await stableRoot();
  let h;
  try{
   h=await open(pathFor(id),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
   const s=await h.stat();
   if(!s.isFile()||!privateOwner(s)||s.nlink!==1||s.size<1||s.size>MAX_RECORD)throw fail();
   const b=Buffer.alloc(s.size);
   for(let n=0;n<b.length;){const {bytesRead}=await h.read(b,n,b.length-n,n);if(!bytesRead)throw fail();n+=bytesRead}
   const after=await h.stat();if(after.size!==s.size||after.mtimeMs!==s.mtimeMs||after.ctimeMs!==s.ctimeMs)throw fail();
   const record=JSON.parse(b.toString("utf8"));
   if(Object.keys(record).sort().join(",")!=="descriptor,expiresAt,id,port,token,version"||record.version!==1||record.id!==id||
      !Number.isInteger(record.port)||record.port<1||record.port>65535||typeof record.token!=="string"||!TOKEN.test(record.token)||
      !Number.isSafeInteger(record.expiresAt)||record.expiresAt<=Date.now()||record.expiresAt>Date.now()+TTL)throw fail();
   verifyMediaDescriptor(record.descriptor);
   return record;
  }catch{throw fail()}finally{await h?.close()}
 }
 async function retire(entry,stop){
  if(stop)entry.transport.stop();
  clearTimeout(entry.timer);
  if(active===entry)active=null;
  await forget(entry.id);
 }
 return Object.freeze({
  async start({descriptor,approvedSignature,rightsConfirmed=false}={}){
   if(closed||starting||active)throw Error("local offer controller unavailable");
   approval(descriptor,approvedSignature,rightsConfirmed);
   descriptor=Object.freeze({...descriptor});
   starting=true;
   let transport,id,created=false;
   try{
    await stableRoot();
    transport=await startLoopbackOffer({source,descriptor,approvedSignature,rightsConfirmed});
    if(closed)throw Error("controller closed");
    id=randomBytes(16).toString("hex");
    const expiresAt=Date.now()+TTL,record={version:1,id,expiresAt,...transport.offer};
    const h=await open(pathFor(id),constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600);
    created=true;
    try{await h.writeFile(JSON.stringify(record));await h.sync()}finally{await h.close()}
    if(closed)throw Error("controller closed");
    const entry={id,transport,timer:null};
    active=entry;
    entry.timer=setTimeout(()=>{void retire(entry,true).catch(()=>{})},Math.max(0,expiresAt-Date.now()));
    entry.timer.unref?.();
    return publicView(record);
   }catch(e){transport?.stop();if(created)await forget(id);throw e}finally{starting=false}
  },
  async inspect(id){if(closed)throw fail();return publicView(await read(id))},
  async accept({id,approvedSignature,rightsConfirmed=false}={}){
   if(closed||receiving)throw Error("local offer controller unavailable");
   const cancellation=new AbortController();
   receiving=cancellation;
   try{
    const record=await read(id);
    approval(record.descriptor,approvedSignature,rightsConfirmed);
    if(closed||record.expiresAt<=Date.now())throw fail();
    const receipt=await acceptLoopbackOffer({destination,offer:record,approvedSignature,rightsConfirmed,signal:cancellation.signal});
    // Sender owns deletion of offer files. One-use transport rejects replay regardless of file lifetime.
    return receipt;
   }finally{receiving=null}
  },
  status(id){
   if(!active||id!==active.id)throw fail();
   return {id,state:active.transport.status()};
  },
  async stop(id){if(!active||id!==active.id)throw fail();await retire(active,true)},
  async close(){closed=true;receiving?.abort();if(active)await retire(active,true)}
 });
}
