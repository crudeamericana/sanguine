// Local authorized media cache; no network fetch, torrent, or implicit rights inference.
import {open,mkdir,realpath,lstat,readdir,unlink,writeFile,rmdir} from "node:fs/promises";
import {constants} from "node:fs";
import {join,resolve} from "node:path";
import {createHash,createPublicKey,verify} from "node:crypto";
const MAX_FILE=32*1024*1024,MAX_TOTAL=128*1024*1024,HEX=/^[0-9a-f]{64}$/;
const digest=b=>createHash("sha256").update(b).digest("hex");
const types=new Set(["video/mp4","video/webm"]);
export function signedBytes(d){
 if(!d||d.version!==1||![d.postId,d.author,d.sha256].every(x=>typeof x==='string'&&HEX.test(x))||!types.has(d.mime)||!Number.isSafeInteger(d.bytes)||d.bytes<1||d.bytes>MAX_FILE||d.rights!=="owner-authorized")throw Error("invalid media descriptor");
 return Buffer.from("sanguine.media.v1\0"+JSON.stringify([d.postId,d.author,d.sha256,d.mime,d.bytes,d.rights]));
}
export function verifyMediaDescriptor(d){
 const fields=["version","postId","author","sha256","mime","bytes","rights","signature"];
 if(!d||typeof d!=="object"||![Object.prototype,null].includes(Object.getPrototypeOf(d))||Reflect.ownKeys(d).length!==fields.length||!fields.every(k=>Object.hasOwn(d,k)&&Object.getOwnPropertyDescriptor(d,k).enumerable&&Object.hasOwn(Object.getOwnPropertyDescriptor(d,k),"value"))||typeof d.signature!=="string"||!/^[0-9a-f]{128}$/.test(d.signature))throw Error("invalid signed descriptor");
 const message=signedBytes(d);
 const pk=createPublicKey({key:Buffer.concat([Buffer.from("302a300506032b6570032100","hex"),Buffer.from(d.author,"hex")]),type:"spki",format:"der"});
 if(!verify(null,message,pk,Buffer.from(d.signature,"hex")))throw Error("descriptor signature rejected");
}
async function safeFile(path,max,privateCache=false){
 const h=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const before=await h.stat();
  if(!before.isFile()||before.size<1||before.size>max||privateCache&&(before.uid!==process.getuid()||(before.mode&0o077)!==0||before.nlink!==1))throw Error("invalid local file size");
  const data=Buffer.alloc(before.size);let n=0;
  while(n<data.length){const r=await h.read(data,n,data.length-n,n);if(!r.bytesRead)throw Error("file changed");n+=r.bytesRead}
  const after=await h.stat();if(after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs||after.ino!==before.ino||after.dev!==before.dev)throw Error("file changed");
  return data;
 }finally{await h.close()}
}
function typeMatches(b,m){return m==="video/mp4"?b.length>=12&&b.subarray(4,8).toString()==="ftyp":b.length>=4&&b.subarray(0,4).equals(Buffer.from("1a45dfa3","hex"))}
export async function createMediaStore(directory){
 const root=resolve(directory);
 try{await mkdir(root,{mode:0o700})}catch(e){if(e.code!=="EEXIST")throw e}
 const st=await lstat(root);
 if(!st.isDirectory()||st.isSymbolicLink()||await realpath(root)!==root||(st.mode&0o077)!==0||(typeof process.getuid==="function"&&st.uid!==process.getuid()))throw Error("private owner-controlled non-symlink store required");
 async function stableRoot(){const s=await lstat(root);if(!s.isDirectory()||s.dev!==st.dev||s.ino!==st.ino||s.uid!==st.uid||(s.mode&0o077)!==0||await realpath(root)!==root)throw Error("media store root changed")}
 let busy=false;
 async function serial(fn){if(busy)throw Error("media store busy");busy=true;const lock=join(root,".locked");let held=false;try{await stableRoot();await mkdir(lock,{mode:0o700});held=true;await stableRoot();return await fn()}finally{try{if(held){await stableRoot();await rmdir(lock)}}finally{busy=false}}}
 function location(sha){if(typeof sha!=="string"||!HEX.test(sha))throw Error("invalid blob identifier");return join(root,sha)}
 async function usage(){
  await stableRoot();const names=await readdir(root);if(names.length>256)throw Error("store item bound exceeded");
  let total=0;for(const name of names){if(name===".locked")continue;const p=location(name);const s=await lstat(p);if(!s.isFile()||s.isSymbolicLink()||s.size<1||s.size>MAX_FILE||s.uid!==process.getuid()||(s.mode&0o077)!==0||s.nlink!==1)throw Error("invalid cache item");total+=s.size}return total;
 }
 async function retain(b,descriptor){
  if(b.length!==descriptor.bytes||digest(b)!==descriptor.sha256||!typeMatches(b,descriptor.mime))throw Error("media content mismatch");
  await stableRoot();const p=location(descriptor.sha256);
  try{await lstat(p);const old=await safeFile(p,MAX_FILE,true);if(!old.equals(b))throw Error("cache conflict");return {sha256:descriptor.sha256,bytes:b.length,stored:false}}catch(e){if(e.code!=="ENOENT")throw e}
  if(await usage()+b.length>MAX_TOTAL)throw Error("media storage quota exceeded");
  await stableRoot();await writeFile(p,b,{flag:"wx",mode:0o600});
  return {sha256:descriptor.sha256,bytes:b.length,stored:true};
 }
 return Object.freeze({
  async importOwned({source,descriptor,approved=false,rightsConfirmed=false}={}){
   if(approved!==true||rightsConfirmed!==true)throw Error("explicit local import and rights confirmation required");
   verifyMediaDescriptor(descriptor);
   const signed=Object.freeze({...descriptor});
   return serial(async()=>{
    const b=await safeFile(resolve(source),MAX_FILE);
    return retain(b,signed);
   });
  },
  // This trusted host-only boundary receives bytes from an explicitly approved local peer.
  async receivePeer({bytes,descriptor,approvedSignature,rightsConfirmed=false}={}){
   if(rightsConfirmed!==true||approvedSignature!==descriptor?.signature)throw Error("exact peer retention consent required");
   verifyMediaDescriptor(descriptor);
   if(!Buffer.isBuffer(bytes)||bytes.length!==descriptor.bytes||bytes.length>MAX_FILE)throw Error("invalid peer byte length");
   const data=Buffer.from(bytes),signed=Object.freeze({...descriptor});
   return serial(()=>retain(data,signed));
  },
  async readPreview(descriptor,{approved=false}={}){
   if(approved!==true)throw Error("preview permission required");verifyMediaDescriptor(descriptor);const signed=Object.freeze({...descriptor});
   return serial(async()=>{const b=await safeFile(location(signed.sha256),MAX_FILE,true);await stableRoot();if(b.length!==signed.bytes||digest(b)!==signed.sha256||!typeMatches(b,signed.mime))throw Error("cache corrupt");return b});
  },
  async remove(sha,{approved=false}={}){
   if(approved!==true)throw Error("cache removal denied");
   return serial(async()=>{const p=location(sha),s=await lstat(p);if(!s.isFile()||s.isSymbolicLink()||s.uid!==process.getuid()||(s.mode&0o077)!==0||s.nlink!==1)throw Error("invalid cache item");await stableRoot();await unlink(p)});
  }
 });
}
