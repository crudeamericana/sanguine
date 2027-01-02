// Unshipped peer-vault domain, adapted from the existing trusted local vault.
// No key export to UI/network; no automatic stale-lock recovery.
import {promises as fs, constants as C, lstatSync, realpathSync, fstatSync} from 'node:fs';
import path from 'node:path';
import {createCipheriv,createDecipheriv,randomBytes,scrypt,generateKeyPairSync,createPrivateKey,createPublicKey} from 'node:crypto';
import {canonical,hash,actorId,verifyEnvelope,recordId} from './core.mjs';

const MAGIC=Buffer.from('PDPER001');
const IV_BYTES=12, TAG_BYTES=16, HEADER=MAGIC.length+16+IV_BYTES+TAG_BYTES;
const MAX=16,H=/^[0-9a-f]{64}$/,S=/^[0-9a-f]{32}$/;
const PRIVATE_STATE_MAX_BYTES=64*1024;
const NAMES=Object.freeze({journal:'peer-state.enc',lock:'peer-state.lock',temp:'peer-state.tmp'});

function check(ok,msg){if(!ok)throw Error(msg)}
function match(a,b){return Boolean(a&&b&&a.dev===b.dev&&a.ino===b.ino)}
function unchanged(a,b){return match(a,b)&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs&&a.mode===b.mode&&a.uid===b.uid&&a.nlink===b.nlink}
function mode(s,m){return (s.mode&0o7777n)===BigInt(m)}
function safeFile(s,uid){return s.isFile()&&s.uid===uid&&mode(s,0o600)&&s.nlink===1n}
async function statMaybe(file){try{return await fs.lstat(file,{bigint:true})}catch(e){if(e.code==='ENOENT')return null;throw e}}
function exact(o,keys){check(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k)),'invalid vault schema')}
function passCopy(passphrase){check(passphrase instanceof Uint8Array&&passphrase.byteLength>=16&&passphrase.byteLength<=1024,'passphrase must contain 16–1024 bytes');return Buffer.from(passphrase)}
async function derive(pass,salt){return new Promise((resolve,reject)=>scrypt(pass,salt,32,{N:32768,r:8,p:1,maxmem:64*1024*1024},(error,key)=>error?reject(error):resolve(key)))}
export function encodePeerKey(key){
  const der=key.export({format:'der',type:'pkcs8'});try{return der.toString('base64')}finally{der.fill(0)}
}
export function decodePeerKey(value,type){
  check(typeof value==='string'&&value.length<256,'invalid stored key');const der=Buffer.from(value,'base64');
  try{check(der.toString('base64')===value,'invalid stored key');const key=createPrivateKey({key:der,format:'der',type:'pkcs8'});check(key.asymmetricKeyType===type,'invalid stored key type');return key}finally{der.fill(0)}
}
function pub(key){return createPublicKey(key).export({format:'der',type:'spki'}).subarray(-32).toString('hex')}
function names(value){check(Array.isArray(value)&&value.length<=MAX,'peer state capacity');const names=new Set();for(const row of value){check(typeof row.name==='string'&&/^[a-z][a-z0-9-]{0,31}$/.test(row.name)&&!names.has(row.name),'duplicate/invalid peer name');names.add(row.name)}}
function validateSnapshot(rows){
  exact(rows,['version','revision','role','signing','peer','admission','transport','keys','outbound','accepted']);
  check(rows.version===1&&Number.isSafeInteger(rows.revision)&&rows.revision>=0&&['sender','recipient'].includes(rows.role),'invalid peer state');
  const local=pub(decodePeerKey(rows.signing,'ed25519'));check(rows.peer===null||(typeof rows.peer==='string'&&H.test(rows.peer)&&rows.peer!==local),'invalid pinned peer');
  check((rows.peer===null)===(rows.admission===null),'pin/admission mismatch');
  if(rows.admission){const a=rows.admission;exact(a,['version','role','local','peer','current','sessions','challenges','floor']);check(a.version===1&&a.role===rows.role&&a.local===local&&a.peer===rows.peer&&Number.isSafeInteger(a.floor)&&a.floor>=0,'admission pin mismatch');
    for(const [v,re] of [[a.sessions,S],[a.challenges,H]])check(Array.isArray(v)&&v.length<=MAX&&new Set(v).size===v.length&&v.every(x=>typeof x==='string'&&re.test(x)),'invalid durable replay ledger');
    if(a.current!==null){const c=verifyEnvelope(a.current);check(c.kind==='peer.discovery.card.v1'&&c.publicKey===(rows.role==='sender'?rows.peer:local),'invalid stored discovery card')}
  }
  if(rows.transport!==null){const t=rows.transport;exact(t,['version','local','peer','ids','bytes','floor']);check(t.version===1&&t.local===local&&t.peer===rows.peer&&Array.isArray(t.ids)&&t.ids.length<=64&&new Set(t.ids).size===t.ids.length&&t.ids.every(x=>typeof x==='string'&&H.test(x))&&Number.isSafeInteger(t.bytes)&&t.bytes>=0&&t.bytes<=1024*1024&&Number.isSafeInteger(t.floor)&&t.floor>=0,'invalid durable transport replay state')}
  check(Array.isArray(rows.keys)&&rows.keys.length<=MAX,'peer key capacity');const cards=new Map();
  for(const k of rows.keys){exact(k,['card','privateKey','publicKey']);check(H.test(k.card)&&!cards.has(k.card)&&pub(decodePeerKey(k.privateKey,'x25519'))===k.publicKey,'invalid stored encryption key');cards.set(k.card,k.publicKey)}
  names(rows.outbound);names(rows.accepted);
  check(rows.role==='sender'?rows.keys.length===0&&rows.accepted.length===0:rows.outbound.length===0,'peer role state mismatch');
  if(rows.role==='recipient'&&rows.admission?.current){const c=rows.admission.current;check(cards.get(recordId(c))===Buffer.from(c.payload.binding.encryption).toString('hex'),'current card key unavailable')}
  for(const r of rows.outbound){exact(r,['name','offer','invite','digest','size']);const i=verifyEnvelope(r.invite);check(i.publicKey===local&&i.kind==='peer.capsule.invite.v1'&&i.payload.offer===hash(r.offer)&&i.payload.audience===actorId(rows.peer)&&i.payload.session===Buffer.from(r.offer.descriptor.session).toString('hex')&&H.test(r.digest)&&Number.isSafeInteger(r.size)&&r.size>0&&r.size<=65536&&rows.admission.sessions.includes(i.payload.session),'invalid durable outbound')}
  for(const r of rows.accepted){exact(r,['name','params','digest','size','card','confirmed']);const d=r.params?.descriptor;check(d&&H.test(r.digest)&&Number.isSafeInteger(r.size)&&r.size>0&&r.size<=65536&&typeof r.confirmed==='boolean'&&cards.get(r.card)===Buffer.from(d.recipient_encryption).toString('hex')&&Buffer.from(d.recipient).toString('hex')===local&&Buffer.from(d.sender).toString('hex')===rows.peer&&rows.admission.sessions.includes(Buffer.from(d.session).toString('hex')),'invalid accepted key/session')}
}
function monotonic(before,after){
  const prefix=(old,next,match=(a,b)=>canonical(a)===canonical(b))=>old.length<=next.length&&old.every((x,i)=>match(x,next[i]));
  check(prefix(before.keys,after.keys)&&prefix(before.outbound,after.outbound)&&prefix(before.accepted,after.accepted,(a,b)=>canonical({...a,confirmed:b.confirmed})===canonical(b)&&(!a.confirmed||b.confirmed)),'durable peer records cannot be removed or replaced');
  if(before.transport){const a=before.transport,b=after.transport;check(b&&prefix(a.ids,b.ids)&&b.bytes>=a.bytes&&b.floor>=a.floor,'durable rendezvous rollback denied')}
  if(before.admission){
    const a=before.admission,b=after.admission;check(b&&b.floor>=a.floor&&prefix(a.sessions,b.sessions)&&prefix(a.challenges,b.challenges),'durable replay rollback denied');
    if(a.current)check(b.current&&(recordId(a.current)===recordId(b.current)||(b.current.payload.generation===a.current.payload.generation+1&&b.current.payload.previous===recordId(a.current))),'durable card rollback denied');
    else if(b.current)check(b.current.payload.generation===1&&b.current.payload.previous===null,'first card generation required');
  }
}
function encrypt(rows,key,salt,magic=MAGIC){
  const data=Buffer.from(canonical(rows)),iv=randomBytes(IV_BYTES),aad=Buffer.concat([magic,salt]);
  try{const cipher=createCipheriv('aes-256-gcm',key,iv,{authTagLength:TAG_BYTES});cipher.setAAD(aad);
    const ciphertext=Buffer.concat([cipher.update(data),cipher.final()]);return Buffer.concat([aad,iv,cipher.getAuthTag(),ciphertext]);
  }finally{data.fill(0)}
}
function extractSalt(buf,magic){check(buf.length>=HEADER&&buf.length<=PRIVATE_STATE_MAX_BYTES+HEADER&&buf.subarray(0,magic.length).equals(magic),'vault format rejected');return Buffer.from(buf.subarray(magic.length,magic.length+16))}
function decrypt(buf,key,magic=MAGIC){
  const salt=extractSalt(buf,magic);let a,b,plain,encoded;
  try{const start=magic.length+16,iv=buf.subarray(start,start+IV_BYTES),tag=buf.subarray(start+IV_BYTES,HEADER);
    const decipher=createDecipheriv('aes-256-gcm',key,iv,{authTagLength:TAG_BYTES});decipher.setAAD(buf.subarray(0,start));decipher.setAuthTag(tag);
    try{a=decipher.update(buf.subarray(HEADER));b=decipher.final()}catch{throw Error('vault authentication failed')}
    plain=Buffer.concat([a,b]);const rows=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(plain));encoded=Buffer.from(canonical(rows));check(encoded.equals(plain),'invalid vault encoding');validateSnapshot(rows);return rows;
  }finally{salt.fill(0);a?.fill(0);b?.fill(0);plain?.fill(0);encoded?.fill(0)}
}
function newState(role){return {version:1,revision:0,role,signing:encodePeerKey(generateKeyPairSync('ed25519').privateKey),peer:null,admission:null,transport:null,keys:[],outbound:[],accepted:[]}}
export async function openPeerVault({root,passphrase,role,create=false,approved=false}={}){
  check(approved===true&&['sender','recipient'].includes(role),'explicit peer vault unlock/create required');
  check(typeof process.getuid==='function'&&Number.isInteger(C.O_NOFOLLOW)&&Number.isInteger(C.O_DIRECTORY),'private POSIX vault unsupported');
  check(typeof root==='string'&&path.isAbsolute(root)&&path.resolve(root)===root&&root!==path.parse(root).root,'canonical root required');
  check(typeof create==='boolean','explicit create flag required');
  const uid=BigInt(process.getuid()), pass=passCopy(passphrase);let secret,salt;
  const files=Object.fromEntries(Object.entries(NAMES).map(([k,v])=>[k,path.join(root,v)]));
  let rootHandle,rootStat,lockHandle,lockStat,fileStat=null;
  let rows=null,poisoned=false,closing=false,closed=false,writing=false,tail=Promise.resolve();
  function usable(){check(!closed&&!closing&&!poisoned,'vault unavailable')}
  function verifyRead(){
    usable();check(!writing,'vault mutation active');
    try{
      const rootNow=lstatSync(root,{bigint:true});check(rootNow.isDirectory()&&rootNow.uid===uid&&mode(rootNow,0o700)&&match(rootNow,rootStat)&&realpathSync(root)===root&&match(fstatSync(rootHandle.fd,{bigint:true}),rootNow),'private vault root changed');
      const lockNow=lstatSync(files.lock,{bigint:true});check(safeFile(lockNow,uid)&&unchanged(lockNow,lockStat),'vault lock changed');
      const fileNow=lstatSync(files.journal,{bigint:true});check(safeFile(fileNow,uid)&&unchanged(fileNow,fileStat),'vault file changed');
      try{lstatSync(files.temp);throw Error('unresolved vault temp')}catch(e){if(e.code!=='ENOENT')throw e}
    }catch(e){poisoned=true;throw e}
  }
  async function verifyRoot(){
    const s=await fs.lstat(root,{bigint:true});
    check(s.isDirectory()&&s.uid===uid&&mode(s,0o700)&&match(s,rootStat)&&await fs.realpath(root)===root,'private vault root changed');
    const held=await rootHandle.stat({bigint:true});check(match(held,s),'private vault root changed');
  }
  async function verifyLock(){
    await verifyRoot();
    const s=await statMaybe(files.lock);
    check(s&&safeFile(s,uid)&&unchanged(s,lockStat),'vault lock changed');
  }
  async function verifyFile(){
    const s=await statMaybe(files.journal);
    check(fileStat? s&&safeFile(s,uid)&&unchanged(s,fileStat):s===null,'vault file changed');
  }
  async function unlinkOwned(file,initial){
    const s=await statMaybe(file);
    if(s&&safeFile(s,uid)&&match(s,initial)){await fs.unlink(file);return true}
    return false;
  }
  async function readFile(s){
    check(safeFile(s,uid)&&s.size>=BigInt(HEADER)&&s.size<=BigInt(PRIVATE_STATE_MAX_BYTES+HEADER),'unsafe vault file');
    const f=await fs.open(files.journal,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
    let data;
    try {
      const current=await f.stat({bigint:true});check(safeFile(current,uid)&&unchanged(current,s),'vault file changed');
      const size=Number(current.size);data=Buffer.alloc(size);let offset=0;
      while(offset<size){const {bytesRead}=await f.read(data,offset,size-offset,offset);check(bytesRead>0,'vault truncated');offset+=bytesRead}
      check(unchanged(await f.stat({bigint:true}),s)&&unchanged(await statMaybe(files.journal),s),'vault file changed');
      salt=extractSalt(data,MAGIC);secret=await derive(pass,salt);return decrypt(data,secret);
    }finally{data?.fill(0);await f.close()}
  }
  async function commitState(next){
    // Data validation and bounds before creating a temporary file.
    const encrypted=encrypt(next,secret,salt);
    let tempHandle,tempStat,renamed=false;writing=true;
    try{
      await verifyLock();await verifyFile();
      check(await statMaybe(files.temp)===null,'unresolved vault temp');
      tempHandle=await fs.open(files.temp,C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);
      tempStat=await tempHandle.stat({bigint:true});check(safeFile(tempStat,uid),'unsafe vault temp');
      await tempHandle.writeFile(encrypted);await tempHandle.sync();
      const complete=await tempHandle.stat({bigint:true});
      check(safeFile(complete,uid)&&complete.size===BigInt(encrypted.length)&&match(complete,tempStat),'vault temporary write rejected');
      await tempHandle.close();tempHandle=null;
      await verifyLock();await verifyFile();
      check(unchanged(await statMaybe(files.temp),complete),'vault temp changed');
      await fs.rename(files.temp,files.journal);renamed=true;
      const installed=await fs.lstat(files.journal,{bigint:true});
      check(safeFile(installed,uid)&&match(installed,complete)&&installed.size===complete.size,'vault replacement rejected');
      await verifyLock();await rootHandle.sync();
      fileStat=installed;
    }catch(e){
      // The caller must reopen/replay before using state after any ambiguous
      // filesystem failure, even when cleanup appears to succeed.
      poisoned=true;
      if(tempHandle)await tempHandle.close().catch(()=>{});
      if(!renamed&&tempStat) {
        try{await verifyLock();if(await unlinkOwned(files.temp,tempStat))await rootHandle.sync()}catch{}
      }
      throw e;
    }finally{encrypted.fill(0);writing=false}
  }
  async function release(){
    let error;
    try{
      if(lockStat){
        await verifyLock();
        check(await unlinkOwned(files.lock,lockStat),'vault lock not owned');
        await rootHandle.sync();
      }
    }catch(e){error=e}
    finally{
      if(lockHandle)await lockHandle.close().catch(e=>{error??=e});
      if(rootHandle)await rootHandle.close().catch(e=>{error??=e});
      secret?.fill(0);salt?.fill(0);pass.fill(0);rows=null;closed=true;
    }
    if(error)throw error;
  }
  try{
    check(await fs.realpath(root)===root,'canonical root required');
    rootStat=await fs.lstat(root,{bigint:true});
    check(rootStat.isDirectory()&&rootStat.uid===uid&&mode(rootStat,0o700),'private owner-only root required');
    rootHandle=await fs.open(root,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);
    await verifyRoot();
    // O_EXCL means a concurrent or stale lock never gets overwritten.
    try{lockHandle=await fs.open(files.lock,C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600)}
    catch(e){if(e.code==='EEXIST')throw Error('vault writer already locked; explicit operator recovery required');throw e}
    lockStat=await lockHandle.stat({bigint:true});check(safeFile(lockStat,uid),'unsafe vault lock');
    await lockHandle.sync();await rootHandle.sync();await verifyLock();
    check(await statMaybe(files.temp)===null,'unresolved vault temp; explicit operator recovery required');
    fileStat=await statMaybe(files.journal);
    if(fileStat){check(!create,'vault already exists');rows=await readFile(fileStat);check(rows.role===role,'peer vault role mismatch')}
    else{check(create,'vault does not exist; explicit creation required');const names=await fs.readdir(root);check(names.length===1&&names[0]===NAMES.lock,'new peer vault destination must be empty');salt=randomBytes(16);secret=await derive(pass,salt);rows=newState(role);validateSnapshot(rows);await commitState(rows)}
    pass.fill(0);
  }catch(e){
    // Never remove a lock we did not create or one subsequently replaced.
    if(lockHandle&&!lockStat){
      try{const s=await lockHandle.stat({bigint:true});if(safeFile(s,uid))lockStat=s}catch{}
    }
    await release().catch(()=>{});
    throw e;
  }
  const read=()=>{verifyRead();return structuredClone(rows)};
  async function replace(input,expectedRevision){
    usable();const bytes=Buffer.from(canonical(input));let snapshot;
    try{snapshot=JSON.parse(bytes.toString('utf8'));validateSnapshot(snapshot)}finally{bytes.fill(0)}
    const run=tail.then(async()=>{check(!closed&&!poisoned,'peer vault unavailable');check(rows.revision===expectedRevision&&snapshot.revision===expectedRevision+1&&snapshot.role===rows.role&&snapshot.signing===rows.signing&&(rows.peer===null||snapshot.peer===rows.peer),'stale peer revision or silent identity replacement');monotonic(rows,snapshot);await commitState(snapshot);rows=snapshot;return rows.revision});
    tail=run.catch(()=>{});return run;
  }
  let closePromise;
  function close(){if(!closePromise){closing=true;closePromise=tail.then(release)}return closePromise}
  return Object.freeze({read,replace,close});
}
