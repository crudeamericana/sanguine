// Trusted host-only local signing vault. Never expose this handle or state key to widgets.
// Encrypted portable recovery preserves keys, not graph data. No automatic stale-lock recovery.
import {promises as fs, constants as C, lstatSync, realpathSync, fstatSync} from 'node:fs';
import path from 'node:path';
import {createCipheriv,createDecipheriv,randomBytes,scrypt,generateKeyPairSync,createPrivateKey,createPublicKey} from 'node:crypto';
import {canonical,actorId,signEnvelope} from './core.mjs';
import {inspectPackage,approvedPackage} from '../app-framework/protocol.mjs';
import {exportPublication} from '../community-index/publication.mjs';

const MAGIC=Buffer.from('PDVLT001'), RECOVERY=Buffer.from('PDREC001');
const IV_BYTES=12, TAG_BYTES=16, HEADER=MAGIC.length+16+IV_BYTES+TAG_BYTES;
const MAX_IDENTITIES=32;
const PRIVATE_STATE_MAX_BYTES=64*1024;
const NAMES=Object.freeze({journal:'vault.enc',lock:'vault.lock',temp:'vault.tmp'});
const TYPES=new Set(['paradise-human','paradise-primary-agent','external-human','external-agent']);
function check(ok,msg){if(!ok)throw Error(msg)}
function match(a,b){return Boolean(a&&b&&a.dev===b.dev&&a.ino===b.ino)}
function unchanged(a,b){return match(a,b)&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs&&a.mode===b.mode&&a.uid===b.uid&&a.nlink===b.nlink}
function mode(s,m){return (s.mode&0o7777n)===BigInt(m)}
function safeFile(s,uid){return s.isFile()&&s.uid===uid&&mode(s,0o600)&&s.nlink===1n}
async function statMaybe(file){try{return await fs.lstat(file,{bigint:true})}catch(e){if(e.code==='ENOENT')return null;throw e}}
function exact(o,keys){check(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k)),'invalid vault schema')}
function passCopy(passphrase){check(passphrase instanceof Uint8Array&&passphrase.byteLength>=16&&passphrase.byteLength<=1024,'passphrase must contain 16–1024 bytes');return Buffer.from(passphrase)}
async function derive(pass,salt){return new Promise((resolve,reject)=>scrypt(pass,salt,32,{N:32768,r:8,p:1,maxmem:64*1024*1024},(error,key)=>error?reject(error):resolve(key)))}
function privateKey(row){
  check(typeof row.privateKey==='string'&&row.privateKey.length<256,'invalid stored key');
  const der=Buffer.from(row.privateKey,'base64');
  try{check(der.toString('base64')===row.privateKey,'invalid stored key');const key=createPrivateKey({key:der,format:'der',type:'pkcs8'});check(key.asymmetricKeyType==='ed25519','invalid stored key');return key}finally{der.fill(0)}
}
function publicInfo(key,type){const publicKey=createPublicKey(key).export({format:'der',type:'spki'}).subarray(-32).toString('hex');return {id:actorId(publicKey),publicKey,type}}
function validateSnapshot(rows){
  exact(rows,['version','stateKey','identities']);check(rows.version===1&&typeof rows.stateKey==='string'&&/^[0-9a-f]{64}$/.test(rows.stateKey)&&Array.isArray(rows.identities)&&rows.identities.length<=MAX_IDENTITIES,'invalid vault state');
  const ids=new Set();
  for(const row of rows.identities){exact(row,['id','publicKey','type','privateKey']);check(TYPES.has(row.type),'invalid stored type');const info=publicInfo(privateKey(row),row.type);check(info.id===row.id&&info.publicKey===row.publicKey&&!ids.has(row.id),'invalid key binding');ids.add(row.id)}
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
function newState(){const key=randomBytes(32);try{return {version:1,stateKey:key.toString('hex'),identities:[]}}finally{key.fill(0)}}
async function accessVault({root,passphrase,create=false,restored=null,recoveryOnly=false}={}){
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
    if(fileStat){check(!create,'vault already exists');rows=await readFile(fileStat)}
    else{check(create,'vault does not exist; explicit creation required');if(recoveryOnly){const names=await fs.readdir(root);check(names.length===1&&names[0]===NAMES.lock,'recovery destination must be empty')};salt=randomBytes(16);secret=await derive(pass,salt);rows=restored??newState();validateSnapshot(rows);await commitState(rows)}
    pass.fill(0);
  }catch(e){
    // Never remove a lock we did not create or one subsequently replaced.
    if(lockHandle&&!lockStat){
      try{const s=await lockHandle.stat({bigint:true});if(safeFile(s,uid))lockStat=s}catch{}
    }
    await release().catch(()=>{});
    throw e;
  }
  const list=()=>{verifyRead();return rows.identities.map(({id,publicKey,type})=>({id,publicKey,type}))};
  const stateKey=()=>{verifyRead();return Buffer.from(rows.stateKey,'hex')};
  async function createIdentity(type){
    usable();check(TYPES.has(type),'unsupported identity type');
    const run=tail.then(async()=>{
      check(!closed&&!poisoned,'vault unavailable');check(rows.identities.length<MAX_IDENTITIES,'vault identity limit');
      const {privateKey:key}=generateKeyPairSync('ed25519'),info=publicInfo(key,type),der=key.export({format:'der',type:'pkcs8'});
      let next;try{next={...rows,identities:[...rows.identities,{...info,privateKey:der.toString('base64')}]}}finally{der.fill(0)}
      validateSnapshot(next);await commitState(next);rows=next;return {...info};
    });tail=run.catch(()=>{});return run;
  }
  function sign(actor,kind,payload,nonce){
    verifyRead();const row=rows.identities.find(r=>r.id===actor);check(row,'unknown vault identity');
    if(kind==='identity.register')check(payload?.type===row.type,'registration type mismatch');
    return signEnvelope(privateKey(row),kind,payload,nonce);
  }
  // Trusted host only: user-reviewed, resource-free, literal root publication.
  // The social actor is a key fingerprint; publication authors use raw key hex.
  function signArtifact(actor,bytes,{licenseText,attribution,approval,licenseReviewed,parent=null}={}){
    verifyRead();const row=rows.identities.find(r=>r.id===actor);check(row,'unknown vault identity');
    check(licenseReviewed===true&&parent===null,'explicit root license review required; lineage signing unsupported');
    const p=approvedPackage(inspectPackage(bytes),approval);
    check(p.manifest.source.kind==='declarative'&&p.manifest.toolchain==='data-v1'&&p.resources.length===0&&
      p.widget.blocks.every(b=>b.type==='text')&&p.bytes.source===p.bytes.artifact,'only literal resource-free declarative source may be signed');
    return exportPublication(p.bytes,{author:row.publicKey,parent:null,licenseText,attribution,approval,privateKey:privateKey(row),licenseReviewed:true});
  }
  async function exportRecovery({passphrase,approved}={}){
    usable();check(approved===true,'explicit recovery export approval required');
    const recoveryPass=passCopy(passphrase),recoverySalt=randomBytes(16);
    const run=tail.then(async()=>{
      let recoveryKey;
      try{check(!closed&&!poisoned,'vault unavailable');
        try{await verifyLock();await verifyFile();check(await statMaybe(files.temp)===null,'unresolved vault temp')}
        catch(e){poisoned=true;throw e}
        recoveryKey=await derive(recoveryPass,recoverySalt);return encrypt(rows,recoveryKey,recoverySalt,RECOVERY);
      }finally{recoveryPass.fill(0);recoverySalt.fill(0);recoveryKey?.fill(0)}
    });tail=run.catch(()=>{});return run;
  }
  let closePromise;
  function close(){
    if(!closePromise){closing=true;closePromise=tail.then(release)}
    return closePromise;
  }
  return Object.freeze({list,stateKey,createIdentity,sign,signArtifact,exportRecovery,close});
}

export function openVault({root,passphrase,create=false}={}) {return accessVault({root,passphrase,create})}
export async function recoverVault({root,recovery,passphrase,newPassphrase,approved}={}){
  check(approved===true,'explicit recovery import approval required');
  check(recovery instanceof Uint8Array&&recovery.byteLength<=PRIVATE_STATE_MAX_BYTES+HEADER,'invalid recovery package');
  const bytes=Buffer.from(recovery),pass=passCopy(passphrase);let salt,key;
  try{salt=extractSalt(bytes,RECOVERY);key=await derive(pass,salt);const restored=decrypt(bytes,key,RECOVERY);return await accessVault({root,passphrase:newPassphrase,create:true,restored,recoveryOnly:true})}
  finally{bytes.fill(0);pass.fill(0);salt?.fill(0);key?.fill(0)}
}
