// One selected recipient, one short-lived local review session. No external transport.
// Sender/recipient Ed25519 fingerprints must be verified by the native owner out of band.
// Recipient X25519 session secret remains in memory, not persisted. No real identity claim.
import {createPublicKey,generateKeyPairSync,diffieHellman,hkdfSync,createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
import {open,lstat,realpath,link,unlink} from 'node:fs/promises';
import {constants as F} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {actorId,canonical,recordId,verifyEnvelope,signEnvelope,MAX_RECORD_BYTES} from './core.mjs';
const H=/^[a-f0-9]{64}$/,IV=/^[a-f0-9]{24}$/,TAG=/^[a-f0-9]{32}$/,MAX_PLAIN=40*1024,TTL=5*60*1000;
const SPKI=Buffer.from('302a300506032b656e032100','hex');
const fail=()=>{throw Error('private review handoff denied')};
const sha=b=>createHash('sha256').update(b).digest('hex');
function id(x){if(typeof x!=='string'||!H.test(x))fail();return x}
function exact(o,keys){if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)))fail()}
function approved(d,v){if(id(d)!==v)fail()}
function rawKey(key){return key.export({format:'der',type:'spki'}).subarray(-32).toString('hex')}
function xkey(raw){return createPublicKey({type:'spki',format:'der',key:Buffer.concat([SPKI,Buffer.from(id(raw),'hex')])})}
function signer(localKey){
 if(localKey&&typeof localKey.sign==='function'){const actor=id(localKey.actor);return {actor,sign:async(kind,payload)=>{
   const e=verifyEnvelope(await localKey.sign(kind,payload));if(e.actor!==actor||e.kind!==kind||canonical(e.payload)!==canonical(payload))fail();return e;
 }}}
 const pub=createPublicKey(localKey);if(pub.asymmetricKeyType!=='ed25519')fail();
 return {actor:actorId(rawKey(pub)),sign:async(kind,payload)=>signEnvelope(localKey,kind,payload)};
}
function clock(now){if(typeof now!=='function')fail();let floor=0;return ()=>{const t=now();if(!Number.isSafeInteger(t)||t<0||t>Number.MAX_SAFE_INTEGER-TTL)fail();return floor=Math.max(floor,t)}}
function sessionCheck(raw,sender,recipient,time){
 const s=verifyEnvelope(raw),p=s.payload;
 exact(p,['sender','x25519','expiresAt']);
 if(s.kind!=='review.channel.session'||s.actor!==recipient||p.sender!==sender||!Number.isSafeInteger(p.expiresAt)||p.expiresAt<=time||p.expiresAt>time+TTL)fail();
 id(p.x25519);return s;
}
function reviewCheck(raw,sender,recipient,time){
 const e=verifyEnvelope(raw);
 if(!['review.request','review.response'].includes(e.kind)||e.actor!==sender||sender===recipient)fail();
 const p=e.payload;if(!Number.isSafeInteger(p.expiresAt)||p.expiresAt<=time)fail();
 if(e.kind==='review.request'){exact(p,['reviewer','expiresAt','ownerRegistration','reviewerRegistration','repoCreate','draft','approvalDigest']);if(p.reviewer!==recipient)fail()}
 else{exact(p,['requestId','owner','expiresAt','review']);if(p.owner!==recipient)fail()}
 return e;
}
function keyFor(secret,remote,session){const shared=diffieHellman({privateKey:secret,publicKey:xkey(remote)});
 try{return Buffer.from(hkdfSync('sha256',shared,Buffer.from(session,'hex'),Buffer.from('paradise-private-review-channel-v1'),32))}
 finally{shared.fill(0)}}
function metadata(p){return {recipient:p.recipient,session:p.session,ephemeral:p.ephemeral,iv:p.iv,expiresAt:p.expiresAt}}
function ciphertext(chunks){
 if(!Array.isArray(chunks)||chunks.length<1||chunks.length>8||chunks.some(c=>typeof c!=='string'||c.length<1||c.length>8192))fail();
 const base=chunks.join(''),b=Buffer.from(base,'base64');
 if(b.length<1||b.length>MAX_PLAIN||b.toString('base64')!==base)fail();
 return b;
}
function packetCheck(raw){
 exact(raw,['version','header','ciphertext']);if(raw.version!==1)fail();
 const header=verifyEnvelope(raw.header),p=header.payload;
 exact(p,['recipient','session','ephemeral','iv','expiresAt','tag','cipherDigest','cipherSize']);
 if(header.kind!=='review.channel.packet'||typeof p.iv!=='string'||!IV.test(p.iv)||typeof p.tag!=='string'||!TAG.test(p.tag)||!Number.isSafeInteger(p.expiresAt)||p.expiresAt<0)fail();
 id(p.recipient);id(p.session);id(p.ephemeral);id(p.cipherDigest);
 const bytes=ciphertext(raw.ciphertext);
 if(p.cipherSize!==bytes.length||p.cipherDigest!==sha(bytes))fail();
 const encoded=Buffer.from(canonical(raw));if(encoded.length>MAX_RECORD_BYTES)fail();
 return {packet:JSON.parse(encoded),header,bytes,digest:sha(encoded),size:encoded.length,encoded};
}
export async function sealPrivateReview({localKey,peer,session,review,approvedDigest,now=Date.now}){
 const s=signer(localKey),t=clock(now),recipient=id(peer);if(s.actor===recipient)fail();
 const channel=sessionCheck(session,s.actor,recipient,t()),e=reviewCheck(review,s.actor,recipient,t());
 approved(approvedDigest,recordId(e));
 const data=Buffer.from(canonical(e));if(data.length>MAX_PLAIN)fail();
 const keys=generateKeyPairSync('x25519'),p={recipient,session:recordId(channel),ephemeral:rawKey(keys.publicKey),iv:randomBytes(12).toString('hex'),expiresAt:channel.payload.expiresAt};
 const key=keyFor(keys.privateKey,channel.payload.x25519,p.session);
 try{
  const cipher=createCipheriv('aes-256-gcm',key,Buffer.from(p.iv,'hex'));cipher.setAAD(Buffer.from(canonical(p)));
  const bytes=Buffer.concat([cipher.update(data),cipher.final()]);
  const header=await s.sign('review.channel.packet',{...p,tag:cipher.getAuthTag().toString('hex'),cipherDigest:sha(bytes),cipherSize:bytes.length});
  if(t()>=p.expiresAt)fail();
  const v=packetCheck({version:1,header,ciphertext:bytes.toString('base64').match(/.{1,8192}/g)});
  return {packet:v.packet,digest:v.digest,size:v.size};
 }finally{key.fill(0);data.fill(0)}
}
export function createPrivateReviewRecipient({localKey,peer,now=Date.now}){
 const s=signer(localKey),sender=id(peer),t=clock(now);if(s.actor===sender)fail();
 const sessions=new Map();let busy=false,closed=false;
 function prune(time){for(const [k,v] of sessions)if(v.expiresAt<=time)sessions.delete(k)}
 async function session({expiresAt,approved:consent}={}){
  const time=t();prune(time);
  if(closed||busy||consent!==true||!Number.isSafeInteger(expiresAt)||expiresAt<=time||expiresAt>time+TTL||sessions.size>=8)fail();
  busy=true;try{
   const keys=generateKeyPairSync('x25519'),e=await s.sign('review.channel.session',{sender,x25519:rawKey(keys.publicKey),expiresAt});
   if(closed)fail();sessionCheck(e,sender,s.actor,t());sessions.set(recordId(e),{privateKey:keys.privateKey,expiresAt});return e;
  }finally{busy=false;}
 }
 function openPacket(packet,{approvedDigest}={}){
  if(closed)fail();const time=t();prune(time);const v=packetCheck(packet),p=v.header.payload;
  approved(approvedDigest,v.digest);
  const state=sessions.get(p.session);
  if(!state||v.header.actor!==sender||p.recipient!==s.actor||state.expiresAt!==p.expiresAt||time>=p.expiresAt)fail();
  const key=keyFor(state.privateKey,p.ephemeral,p.session);
  let plaintext;
  try{
   const dec=createDecipheriv('aes-256-gcm',key,Buffer.from(p.iv,'hex'));dec.setAAD(Buffer.from(canonical(metadata(p))));dec.setAuthTag(Buffer.from(p.tag,'hex'));
   plaintext=Buffer.concat([dec.update(v.bytes),dec.final()]);if(plaintext.length>MAX_PLAIN)fail();
   const raw=JSON.parse(plaintext.toString('utf8')),review=reviewCheck(raw,sender,s.actor,time);
   if(!Buffer.from(canonical(review)).equals(plaintext))fail();
   sessions.delete(p.session);return review;
  }finally{key.fill(0);if(plaintext)plaintext.fill(0)}
 }
 return Object.freeze({actor:s.actor,session,open:openPacket,close:()=>{closed=true;sessions.clear()}});
}
export function preparePrivateReviewFile(packet){const v=packetCheck(packet);return {digest:v.digest,size:v.size,recipient:v.header.payload.recipient,sender:v.header.actor,expiresAt:v.header.payload.expiresAt}}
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
export async function writePrivateReviewFile({root,filename,packet,approvedDigest,now=Date.now}){
 const v=packetCheck(packet);approved(approvedDigest,v.digest);const t=clock(now)();if(v.header.payload.expiresAt<=t||v.header.payload.expiresAt>t+TTL)fail();
 const d=await directory(root);let tmp=null;
 try{
   const dest=join(root,name(filename));await checkDir(d);
   tmp=join(root,'.private-review-'+randomBytes(16).toString('hex')+'.tmp');
   const fd=await open(tmp,F.O_CREAT|F.O_EXCL|F.O_WRONLY|F.O_NOFOLLOW,0o600);
   try{await fd.chmod(0o600);await fd.writeFile(v.encoded);await fd.sync();fileOkay(await fd.stat())}finally{await fd.close()}
   await checkDir(d);await link(tmp,dest);await unlink(tmp);tmp=null;await checkDir(d);await d.fd.sync();
   const s=await lstat(dest);fileOkay(s);
   return {digest:v.digest,size:v.size,recipient:v.header.payload.recipient,filename};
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
  const raw=JSON.parse(buf.subarray(0,count).toString('utf8')),v=packetCheck(raw);
  if(!v.encoded.equals(buf.subarray(0,count)))fail();
  return {raw,v};
 }finally{if(fd)await fd.close();await d.fd.close()}
}
export async function inspectPrivateReviewFile({root,filename}){const {v}=await load(root,filename);return {packet:v.packet,...preparePrivateReviewFile(v.packet)}}
