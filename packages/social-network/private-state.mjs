// Private encrypted aggregate state; collaboration replay and expiry validated by caller.
// No automatic stale-lock recovery; no rollback-resistance or multi-peer consensus.
// Only existing canonical, owner-controlled POSIX roots are accepted.
import {promises as fs, constants as C} from 'node:fs';
import path from 'node:path';
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {verifyEnvelope} from './core.mjs';

const MAGIC=Buffer.from('PDSTA001');
const IV_BYTES=12, TAG_BYTES=16, HEADER=MAGIC.length+IV_BYTES+TAG_BYTES;
export const PRIVATE_STATE_MAX_RECORDS=4096;
export const PRIVATE_STATE_MAX_BYTES=8*1024*1024;
const NAMES=Object.freeze({journal:'private-state.enc',lock:'private-state.lock',temp:'private-state.tmp'});
const KINDS=new Set([
  'identity.register','identity.attest','identity.disclose','identity.link.request','identity.link.accept',
  'identity.link.revoke','identity.delegate.request','identity.delegate.accept','identity.delegate.revoke',
  'identity.request.cancel','identity.rotate.request','identity.rotate.accept','identity.revoke',
  'profile.living','feed.profile','feed.post','feed.reply','feed.repost','feed.follow','feed.like','feed.block','feed.mute',
  'repo.create','repo.draft','repo.review','publish.release','publish.creation','creation.admit','creation.board-admit','profile.media'
]);
function check(ok,msg){if(!ok)throw Error(msg)}
function match(a,b){return Boolean(a&&b&&a.dev===b.dev&&a.ino===b.ino)}
function unchanged(a,b){return match(a,b)&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs&&a.mode===b.mode&&a.uid===b.uid&&a.nlink===b.nlink}
function mode(s,m){return (s.mode&0o7777n)===BigInt(m)}
function safeFile(s,uid){return s.isFile()&&s.uid===uid&&mode(s,0o600)&&s.nlink===1n}
async function statMaybe(file){try{return await fs.lstat(file,{bigint:true})}catch(e){if(e.code==='ENOENT')return null;throw e}}
function validate(e){const checked=verifyEnvelope(e);check(KINDS.has(checked.kind),'unsupported durable social event');return checked}
function nonceKey(e){return e.actor+':'+e.nonce}
// Canonical aggregate JSON independently bounded; per-event canonical core
// still enforces its stricter envelope and Ed25519 limits.
function encode(value){
  let nodes=0,bytes=0;
  function piece(text){bytes+=Buffer.byteLength(text);check(bytes<=PRIVATE_STATE_MAX_BYTES,'private state byte limit');return text}
  function walk(v,depth){
    check(++nodes<=250000&&depth<=32,'private state structure limit');
    if(v===null||typeof v==='boolean')return piece(JSON.stringify(v));
    if(typeof v==='number'){check(Number.isSafeInteger(v)&&!Object.is(v,-0),'private state integer required');return piece(String(v))}
    if(typeof v==='string'){check(v.length<=PRIVATE_STATE_MAX_BYTES&&!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(v),'private state string rejected');return piece(JSON.stringify(v))}
    if(Array.isArray(v)){
      check(v.length<=16384&&Reflect.ownKeys(v).length===v.length+1,'private state array bounds');const children=[];
      for(let i=0;i<v.length;i++){const d=Object.getOwnPropertyDescriptor(v,String(i));check(d&&Object.hasOwn(d,'value'),'private state array value');children.push(walk(d.value,depth+1))}
      piece('[');piece(']');if(children.length>1)piece(','.repeat(children.length-1));return '['+children.join(',')+']';
    }
    check(v&&typeof v==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(v)),'private state plain JSON required');
    const keys=Object.keys(v).sort();check(keys.length<=256&&Reflect.ownKeys(v).length===keys.length,'private state object bounds');
    const children=keys.map(k=>{check(k.length<=128&&!['__proto__','constructor','prototype'].includes(k),'private state unsafe key');const d=Object.getOwnPropertyDescriptor(v,k);check(d&&Object.hasOwn(d,'value'),'private state accessor');return piece(JSON.stringify(k))+piece(':')+walk(d.value,depth+1)});
    piece('{');piece('}');if(children.length>1)piece(','.repeat(children.length-1));return '{'+children.join(',')+'}';
  }
  return Buffer.from(walk(value,0));
}
function validateSnapshot(snapshot){
  if(snapshot===null)return;
  check(snapshot&&typeof snapshot==='object'&&!Array.isArray(snapshot)&&(Object.keys(snapshot).length===4||(Object.keys(snapshot).length===5&&Object.hasOwn(snapshot,'recognition')))&&
    ['version','social','collaboration','receipts'].every(k=>Object.hasOwn(snapshot,k))&&snapshot.version===1,'private state schema');
  check(Array.isArray(snapshot.social)&&snapshot.social.length<=PRIVATE_STATE_MAX_RECORDS&&
    Array.isArray(snapshot.receipts)&&snapshot.receipts.length<=16384&&snapshot.collaboration&&typeof snapshot.collaboration==='object'&&!Array.isArray(snapshot.collaboration)&&
    (!Object.hasOwn(snapshot,'recognition')||snapshot.recognition===null||(typeof snapshot.recognition==='object'&&!Array.isArray(snapshot.recognition))),'private state fields');
  const nonces=new Set();
  for(const row of snapshot.social){const event=validate(row);const nonce=nonceKey(event);check(!nonces.has(nonce),'duplicate social nonce');nonces.add(nonce)}
  const accepted=new Set();
  for(const r of snapshot.receipts){
    check(r&&typeof r==='object'&&!Array.isArray(r)&&r.accepted===true&&typeof r.actor==='string'&&/^[0-9a-f]{64}$/.test(r.actor)&&typeof r.nonce==='string'&&/^[0-9a-f]{32}$/.test(r.nonce)&&typeof r.id==='string'&&/^[0-9a-f]{64}$/.test(r.id)&&typeof r.kind==='string'&&/^[a-z][a-z0-9.-]{0,63}$/.test(r.kind),'private state receipt');
    const keys=['actor','nonce','id','kind','accepted'];if(Object.hasOwn(r,'releaseId')){check(r.kind==='publish.release'&&typeof r.releaseId==='string'&&/^[0-9a-f]{64}$/.test(r.releaseId),'private release receipt');keys.push('releaseId')}
    check(Object.keys(r).length===keys.length&&keys.every(k=>Object.hasOwn(r,k)),'private receipt fields');
    const nonce=r.actor+':'+r.nonce;check(!accepted.has(nonce),'duplicate receipt nonce');accepted.add(nonce);
  }
}
function encrypt(rows,key){
  const data=encode(rows),iv=randomBytes(IV_BYTES);
  try{const cipher=createCipheriv('aes-256-gcm',key,iv,{authTagLength:TAG_BYTES});
    cipher.setAAD(MAGIC);const ciphertext=Buffer.concat([cipher.update(data),cipher.final()]);
    return Buffer.concat([MAGIC,iv,cipher.getAuthTag(),ciphertext]);
  }finally{data.fill(0)}
}
function decrypt(buf,key){
  check(buf.length>=HEADER&&buf.length<=PRIVATE_STATE_MAX_BYTES+HEADER&&buf.subarray(0,MAGIC.length).equals(MAGIC),'private state format rejected');
  let a,b,plain,encoded;
  try{
    const iv=buf.subarray(MAGIC.length,MAGIC.length+IV_BYTES),tag=buf.subarray(MAGIC.length+IV_BYTES,HEADER);
    const decipher=createDecipheriv('aes-256-gcm',key,iv,{authTagLength:TAG_BYTES});decipher.setAAD(MAGIC);decipher.setAuthTag(tag);
    try{a=decipher.update(buf.subarray(HEADER));b=decipher.final()}catch{throw Error('private state authentication failed')}
    plain=Buffer.concat([a,b]);
    const snapshot=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(plain));
    encoded=encode(snapshot);check(encoded.equals(plain),'noncanonical private state');
    validateSnapshot(snapshot);return snapshot;
  }finally{a?.fill(0);b?.fill(0);plain?.fill(0);encoded?.fill(0)}
}

/**
 * root must already exist, canonical absolute path, exact 0700 current uid.
 * key is a 32-byte Uint8Array supplied by the trusted host, never persisted.
 * Caller must replay social and collaboration semantics and validate retention
 * before exposing state. Store authenticates snapshot; does not establish
 * personhood, expiry, withdrawal, or rollback resistance.
 */
export async function openPrivateState({root,key}={}){
  check(typeof process.getuid==='function'&&Number.isInteger(C.O_NOFOLLOW)&&Number.isInteger(C.O_DIRECTORY),'private POSIX journal unsupported');
  check(typeof root==='string'&&path.isAbsolute(root)&&path.resolve(root)===root&&root!==path.parse(root).root,'canonical root required');
  check(key instanceof Uint8Array&&key.byteLength===32,'32-byte host key required');
  const uid=BigInt(process.getuid()), secret=Buffer.from(key);
  const files=Object.fromEntries(Object.entries(NAMES).map(([k,v])=>[k,path.join(root,v)]));
  let rootHandle,rootStat,lockHandle,lockStat,fileStat=null;
  let rows=null,poisoned=false,closing=false,closed=false,tail=Promise.resolve();
  function usable(){check(!closed&&!closing&&!poisoned,'journal unavailable')}
  async function verifyRoot(){
    const s=await fs.lstat(root,{bigint:true});
    check(s.isDirectory()&&s.uid===uid&&mode(s,0o700)&&match(s,rootStat)&&await fs.realpath(root)===root,'private journal root changed');
    const held=await rootHandle.stat({bigint:true});check(match(held,s),'private journal root changed');
  }
  async function verifyLock(){
    await verifyRoot();
    const s=await statMaybe(files.lock);
    check(s&&safeFile(s,uid)&&unchanged(s,lockStat),'journal lock changed');
  }
  async function verifyFile(){
    const s=await statMaybe(files.journal);
    check(fileStat? s&&safeFile(s,uid)&&unchanged(s,fileStat):s===null,'journal file changed');
  }
  async function unlinkOwned(file,initial){
    const s=await statMaybe(file);
    if(s&&safeFile(s,uid)&&match(s,initial)){await fs.unlink(file);return true}
    return false;
  }
  async function readFile(s){
    check(safeFile(s,uid)&&s.size>=BigInt(HEADER)&&s.size<=BigInt(PRIVATE_STATE_MAX_BYTES+HEADER),'unsafe journal file');
    const f=await fs.open(files.journal,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
    let data;
    try {
      const current=await f.stat({bigint:true});check(safeFile(current,uid)&&unchanged(current,s),'journal file changed');
      const size=Number(current.size);data=Buffer.alloc(size);let offset=0;
      while(offset<size){const {bytesRead}=await f.read(data,offset,size-offset,offset);check(bytesRead>0,'journal truncated');offset+=bytesRead}
      check(unchanged(await f.stat({bigint:true}),s)&&unchanged(await statMaybe(files.journal),s),'journal file changed');
      return decrypt(data,secret);
    }finally{data?.fill(0);await f.close()}
  }
  async function commitState(next){
    // Data validation and bounds before creating a temporary file.
    const encrypted=encrypt(next,secret);
    let tempHandle,tempStat,renamed=false;
    try{
      await verifyLock();await verifyFile();
      check(await statMaybe(files.temp)===null,'unresolved journal temp');
      tempHandle=await fs.open(files.temp,C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);
      tempStat=await tempHandle.stat({bigint:true});check(safeFile(tempStat,uid),'unsafe journal temp');
      await tempHandle.writeFile(encrypted);await tempHandle.sync();
      const complete=await tempHandle.stat({bigint:true});
      check(safeFile(complete,uid)&&complete.size===BigInt(encrypted.length)&&match(complete,tempStat),'journal temporary write rejected');
      await tempHandle.close();tempHandle=null;
      await verifyLock();await verifyFile();
      check(unchanged(await statMaybe(files.temp),complete),'journal temp changed');
      await fs.rename(files.temp,files.journal);renamed=true;
      const installed=await fs.lstat(files.journal,{bigint:true});
      check(safeFile(installed,uid)&&match(installed,complete)&&installed.size===complete.size,'journal replacement rejected');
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
    }finally{encrypted.fill(0)}
  }
  async function release(){
    let error;
    try{
      if(lockStat){
        await verifyLock();
        check(await unlinkOwned(files.lock,lockStat),'journal lock not owned');
        await rootHandle.sync();
      }
    }catch(e){error=e}
    finally{
      if(lockHandle)await lockHandle.close().catch(e=>{error??=e});
      if(rootHandle)await rootHandle.close().catch(e=>{error??=e});
      secret.fill(0);rows=null;closed=true;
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
    catch(e){if(e.code==='EEXIST')throw Error('journal writer already locked; explicit operator recovery required');throw e}
    lockStat=await lockHandle.stat({bigint:true});check(safeFile(lockStat,uid),'unsafe journal lock');
    await lockHandle.sync();await rootHandle.sync();await verifyLock();
    check(await statMaybe(files.temp)===null,'unresolved journal temp; explicit operator recovery required');
    fileStat=await statMaybe(files.journal);
    if(fileStat)rows=await readFile(fileStat);
    else await commitState(null);
  }catch(e){
    // Never remove a lock we did not create or one subsequently replaced.
    if(lockHandle&&!lockStat){
      try{const s=await lockHandle.stat({bigint:true});if(safeFile(s,uid))lockStat=s}catch{}
    }
    await release().catch(()=>{});
    throw e;
  }
  const read=()=>{usable();return structuredClone(rows)};
  // Only a fresh array of opaque IDs/digests; never return the live snapshot.
  const retentionIds=()=>{usable();return rows===null?null:rows.collaboration.retention.map(r=>r.id+':'+r.digest).sort()};
  async function replace(input){
    usable();
    // Canonical copy before queuing; do not invoke untrusted accessors.
    const encoded=encode(input);let snapshot;
    try{snapshot=JSON.parse(encoded.toString('utf8'));check(snapshot!==null,'private state must be snapshot');validateSnapshot(snapshot)}
    finally{encoded.fill(0)}
    const run=tail.then(async()=>{check(!closed&&!poisoned,'private state unavailable');await commitState(snapshot);rows=snapshot});
    tail=run.catch(()=>{});return run;
  }
  let closePromise;
  function close(){
    if(!closePromise){closing=true;closePromise=tail.then(release)}
    return closePromise;
  }
  return Object.freeze({read,replace,close,retentionIds});
}
