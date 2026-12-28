// Private, single-writer local journal for authenticated social records.
// No automatic stale-lock recovery; no rollback-resistance or multi-peer consensus.
// Only existing canonical, owner-controlled POSIX roots are accepted.
import {promises as fs, constants as C} from 'node:fs';
import path from 'node:path';
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {canonical, hash, verifyEnvelope, MAX_RECORD_BYTES} from './core.mjs';

const MAGIC=Buffer.from('PDJNL001');
const IV_BYTES=12, TAG_BYTES=16, HEADER=MAGIC.length+IV_BYTES+TAG_BYTES;
export const JOURNAL_MAX_RECORDS=4096;
export const JOURNAL_MAX_BYTES=8*1024*1024;
const NAMES=Object.freeze({journal:'records.enc',lock:'records.lock',temp:'records.tmp'});
const KINDS=new Set([
  'identity.register','identity.attest','identity.disclose','identity.link.request','identity.link.accept',
  'identity.link.revoke','identity.delegate.request','identity.delegate.accept','identity.delegate.revoke',
  'identity.request.cancel','identity.rotate.request','identity.rotate.accept','identity.revoke',
  'profile.living','feed.profile','feed.post','feed.reply','feed.repost','feed.follow','feed.like','feed.block','feed.mute',
  'repo.create','repo.draft','repo.review','publish.release','publish.creation','profile.media'
]);
function check(ok,msg){if(!ok)throw Error(msg)}
function match(a,b){return Boolean(a&&b&&a.dev===b.dev&&a.ino===b.ino)}
function unchanged(a,b){return match(a,b)&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs&&a.mode===b.mode&&a.uid===b.uid&&a.nlink===b.nlink}
function mode(s,m){return (s.mode&0o7777n)===BigInt(m)}
function safeFile(s,uid){return s.isFile()&&s.uid===uid&&mode(s,0o600)&&s.nlink===1n}
async function statMaybe(file){try{return await fs.lstat(file,{bigint:true})}catch(e){if(e.code==='ENOENT')return null;throw e}}
function validate(e){const checked=verifyEnvelope(e);check(KINDS.has(checked.kind),'unsupported durable social event');return checked}
function nonceKey(e){return e.actor+':'+e.nonce}
function encode(rows){
  const pieces=[];let bytes=0;
  check(rows.length<=JOURNAL_MAX_RECORDS,'journal record limit');
  for(const record of rows){
    const line=canonical(record);bytes+=Buffer.byteLength(line)+1;
    check(bytes<=JOURNAL_MAX_BYTES,'journal byte limit');pieces.push(line+'\n');
  }
  return Buffer.from(pieces.join(''));
}
function encrypt(rows,key){
  const data=encode(rows),iv=randomBytes(IV_BYTES);
  try{const cipher=createCipheriv('aes-256-gcm',key,iv,{authTagLength:TAG_BYTES});
    cipher.setAAD(MAGIC);const ciphertext=Buffer.concat([cipher.update(data),cipher.final()]);
    return Buffer.concat([MAGIC,iv,cipher.getAuthTag(),ciphertext]);
  }finally{data.fill(0)}
}
function decrypt(buf,key){
  check(buf.length>=HEADER&&buf.length<=JOURNAL_MAX_BYTES+HEADER&&buf.subarray(0,MAGIC.length).equals(MAGIC),'journal format rejected');
  let a,b,plain;
  try{
    const iv=buf.subarray(MAGIC.length,MAGIC.length+IV_BYTES),tag=buf.subarray(MAGIC.length+IV_BYTES,HEADER);
    const decipher=createDecipheriv('aes-256-gcm',key,iv,{authTagLength:TAG_BYTES});decipher.setAAD(MAGIC);decipher.setAuthTag(tag);
    try{a=decipher.update(buf.subarray(HEADER));b=decipher.final()}catch{throw Error('journal authentication failed')}
    plain=Buffer.concat([a,b]);check(plain.length<=JOURNAL_MAX_BYTES,'journal byte limit');
    if(!plain.length)return [];
    const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(plain);
    check(text.endsWith('\n'),'journal framing rejected');
    const lines=text.slice(0,-1).split('\n');
    check(lines.length<=JOURNAL_MAX_RECORDS,'journal record limit');
    const out=[],nonces=new Set(),ids=new Set();
    for(const line of lines){
      check(line.length>0&&Buffer.byteLength(line)<=MAX_RECORD_BYTES,'journal record bounds');
      const e=validate(JSON.parse(line)),id=hash(e),nonce=nonceKey(e);
      check(canonical(e)===line&&!nonces.has(nonce)&&!ids.has(id),'noncanonical or duplicate journal event');
      nonces.add(nonce);ids.add(id);out.push(e);
    }
    return out;
  }finally{a?.fill(0);b?.fill(0);plain?.fill(0)}
}

/**
 * root must already exist, canonical absolute path, exact 0700 current uid.
 * key is a 32-byte Uint8Array supplied by the trusted host, never persisted.
 * Caller must apply/replay records through the social state authorization
 * boundary; this layer verifies signatures, framing, uniqueness and durability,
 * not semantic eligibility. Explicitly excludes room and seed replay.
 */
export async function openJournal({root,key}={}){
  check(typeof process.getuid==='function'&&Number.isInteger(C.O_NOFOLLOW)&&Number.isInteger(C.O_DIRECTORY),'private POSIX journal unsupported');
  check(typeof root==='string'&&path.isAbsolute(root)&&path.resolve(root)===root&&root!==path.parse(root).root,'canonical root required');
  check(key instanceof Uint8Array&&key.byteLength===32,'32-byte host key required');
  const uid=BigInt(process.getuid()), secret=Buffer.from(key);
  const files=Object.fromEntries(Object.entries(NAMES).map(([k,v])=>[k,path.join(root,v)]));
  let rootHandle,rootStat,lockHandle,lockStat,fileStat=null;
  let rows=[],records=new Map(),nonces=new Map(),poisoned=false,closing=false,closed=false,tail=Promise.resolve();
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
    check(safeFile(s,uid)&&s.size>=BigInt(HEADER)&&s.size<=BigInt(JOURNAL_MAX_BYTES+HEADER),'unsafe journal file');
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
  async function replace(next){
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
      secret.fill(0);rows=[];records.clear();nonces.clear();closed=true;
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
    else await replace([]);
    for(const row of rows){const recordId=hash(row);records.set(recordId,row);nonces.set(nonceKey(row),recordId)}
  }catch(e){
    // Never remove a lock we did not create or one subsequently replaced.
    if(lockHandle&&!lockStat){
      try{const s=await lockHandle.stat({bigint:true});if(safeFile(s,uid))lockStat=s}catch{}
    }
    await release().catch(()=>{});
    throw e;
  }
  const read=()=>{usable();return structuredClone(rows)};
  async function append(input){
    usable();
    // Validate/copy before queuing, preventing input mutation after submission.
    const event=validate(input),recordId=hash(event),nonce=nonceKey(event);
    const run=tail.then(async()=>{
      check(!closed&&!poisoned,'journal unavailable');
      const prior=nonces.get(nonce);
      if(prior!==undefined){
        try{await verifyLock();await verifyFile();check(await statMaybe(files.temp)===null,'unresolved journal temp')}
        catch(e){poisoned=true;throw e}
        check(prior===recordId&&canonical(records.get(recordId))===canonical(event),'conflicting event nonce');
        return {recordId,duplicate:true};
      }
      check(rows.length<JOURNAL_MAX_RECORDS,'journal record limit');
      const next=[...rows,event];
      await replace(next);
      rows=next;records.set(recordId,event);nonces.set(nonce,recordId);
      return {recordId,duplicate:false};
    });
    tail=run.catch(()=>{});
    return run;
  }
  let closePromise;
  function close(){
    if(!closePromise){closing=true;closePromise=tail.then(release)}
    return closePromise;
  }
  return Object.freeze({read,append,close});
}
