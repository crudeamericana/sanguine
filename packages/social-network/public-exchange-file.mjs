// Explicit offline public snapshot handoff. No listener, federation, or automatic import.
// A trusted native caller selects the private root. Same-OS-user attackers are outside
// this filesystem boundary; do not accept path strings directly from untrusted widgets.
import {open,lstat,realpath,link,unlink} from 'node:fs/promises';
import {constants as F} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {canonical,recordId,MAX_RECORD_BYTES} from './core.mjs';
import {createPublicSnapshotIndex} from './public-snapshot.mjs';
const HEX=/^[a-f0-9]{64}$/;
const fail=()=>{throw Error('offline snapshot file denied')};
const sha=b=>createHash('sha256').update(b).digest('hex');
const uid=()=>{if(typeof process.getuid!=='function'||typeof F.O_NOFOLLOW!=='number'||typeof F.O_DIRECTORY!=='number')fail();return process.getuid()};
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
function name(v){if(typeof v!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\.json$/.test(v))fail();return v}
function fileOkay(s){if(!s.isFile()||s.uid!==uid()||(s.mode&0o777)!==0o600||s.nlink!==1||s.size<1||s.size>MAX_RECORD_BYTES)fail()}
async function directory(root){
 if(typeof root!=='string'||!root.startsWith('/')||resolve(root)!==root||root==='/'||await realpath(root)!==root)fail();
 for(let p=dirname(root);;p=dirname(p)){
  const ancestor=await lstat(p);
  if(!ancestor.isDirectory()||![0,uid()].includes(ancestor.uid)||((ancestor.mode&0o022)!==0&&(ancestor.mode&0o1000)===0))fail();
  if(p==='/')break;
 }
 const a=await lstat(root);
 if(!a.isDirectory()||a.uid!==uid()||(a.mode&0o777)!==0o700)fail();
 const fd=await open(root,F.O_RDONLY|F.O_NOFOLLOW|F.O_DIRECTORY);
 try{const b=await fd.stat();if(!same(a,b)||!b.isDirectory())fail();return {root,fd,stat:a}}catch(e){await fd.close();throw e}
}
async function checkDir(d){const s=await lstat(d.root);if(!same(s,d.stat)||!s.isDirectory()||s.uid!==uid()||(s.mode&0o777)!==0o700||await realpath(d.root)!==d.root)fail()}
function verified(raw){
 const index=createPublicSnapshotIndex(),receipt=index.receive(raw);
 const bytes=Buffer.from(canonical(raw));
 if(bytes.length>MAX_RECORD_BYTES)fail();
 return {bytes,digest:sha(bytes),size:bytes.length,id:receipt.id,release:index.release(raw.payload.card.id),posts:index.posts()};
}
function metadata(v){return {digest:v.digest,size:v.size,id:v.id,release:v.release,posts:v.posts}}
export function prepareSnapshotFile(envelope){return metadata(verified(envelope))}
function approval(v,d){if(typeof d!=='string'||!HEX.test(d)||v.digest!==d)fail()}
export async function exportSnapshotFile({root,filename,envelope,approvedDigest,rightsConfirmed}){
 if(rightsConfirmed!==true)fail();const v=verified(envelope);approval(v,approvedDigest);
 const d=await directory(root);let tmp=null;
 try{
   const dest=join(root,name(filename));await checkDir(d);
   tmp=join(root,'.snapshot-'+randomBytes(16).toString('hex')+'.tmp');
   const fd=await open(tmp,F.O_CREAT|F.O_EXCL|F.O_WRONLY|F.O_NOFOLLOW,0o600);
   try{await fd.chmod(0o600);await fd.writeFile(v.bytes);await fd.sync();fileOkay(await fd.stat())}finally{await fd.close()}
   await checkDir(d);await link(tmp,dest);await unlink(tmp);tmp=null;await checkDir(d);await d.fd.sync();
   const s=await lstat(dest);fileOkay(s);
   return {digest:v.digest,size:v.size,id:v.id,filename};
 }finally{
   if(tmp)try{await unlink(tmp)}catch{}
   // A successfully linked destination is never silently overwritten or removed,
   // even if a later sync/check fails; caller may inspect the exact file again.
   await d.fd.close();
 }
}
async function load(root,filename){
 const d=await directory(root);let fd;
 try{
  const path=join(root,name(filename));await checkDir(d);
  const a=await lstat(path);fileOkay(a);
  fd=await open(path,F.O_RDONLY|F.O_NOFOLLOW|F.O_NONBLOCK);
  const b=await fd.stat();fileOkay(b);if(!same(a,b)||a.size!==b.size)fail();
  const buf=Buffer.alloc(MAX_RECORD_BYTES+1);let count=0;
  while(count<buf.length){const {bytesRead}=await fd.read(buf,count,buf.length-count,count);if(!bytesRead)break;count+=bytesRead}
  const end=await fd.stat(),atPath=await lstat(path);fileOkay(end);fileOkay(atPath);
  if(!same(b,end)||!same(end,atPath)||end.size!==count||count!==b.size||b.mtimeMs!==end.mtimeMs)fail();
  await checkDir(d);
  const raw=JSON.parse(buf.subarray(0,count).toString('utf8')),v=verified(raw);
  if(!v.bytes.equals(buf.subarray(0,count))||recordId(raw)!==v.id)fail();
  return {raw,v};
 }finally{if(fd)await fd.close();await d.fd.close()}
}
export async function inspectSnapshotFile({root,filename}){const {v}=await load(root,filename);return metadata(v)}
export async function importSnapshotFile({root,filename,approvedDigest,index}){
 if(!index||typeof index.receive!=='function')fail();const {raw,v}=await load(root,filename);approval(v,approvedDigest);
 return {...index.receive(raw),digest:v.digest,size:v.size};
}
