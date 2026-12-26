// Browser-only key management and canonical contract signing. No network calls.
const encoder=new TextEncoder();
const decoder=new TextDecoder('utf-8',{fatal:true});
const ITERATIONS=600000;
const BACKUP_VERSION='sanguine-recovery-v1';
export function hex(bytes){return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')}
export function bytes(value,n){
  if(!Array.isArray(value)||value.length!==n||value.some(v=>!Number.isInteger(v)||v<0||v>255)) throw new Error('Invalid byte array');
  return Uint8Array.from(value);
}
function passphrase(value){if(typeof value!=='string'||value.length<12||value.length>256)throw new Error('Use a recovery passphrase of 12–256 characters.');return encoder.encode(value);}
function b64url(value){if(typeof value!=='string'||!/^[A-Za-z0-9_-]+$/.test(value))throw new Error('Invalid recovery key');return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));}
async function recoveryKey(password,salt){
  const raw=passphrase(password);
  try {const key=await crypto.subtle.importKey('raw',raw,'PBKDF2',false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:ITERATIONS},key,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);}
  finally{raw.fill(0);}
}
function aad(pub){return encoder.encode(BACKUP_VERSION+':'+hex(pub))}
async function loadPrivate(jwk,pub){
  if(jwk?.kty!=='OKP'||jwk?.crv!=='Ed25519'||typeof jwk.d!=='string'||hex(b64url(jwk.x))!==hex(pub))throw new Error('Recovery public key mismatch');
  const privateKey=await crypto.subtle.importKey('jwk',{kty:'OKP',crv:'Ed25519',x:jwk.x,d:jwk.d,ext:false},'Ed25519',false,['sign']);
  const publicKey=await crypto.subtle.importKey('raw',pub,'Ed25519',false,['verify']);
  const challenge=crypto.getRandomValues(new Uint8Array(32));
  const sig=await crypto.subtle.sign('Ed25519',privateKey,challenge);
  if(!await crypto.subtle.verify('Ed25519',publicKey,sig,challenge))throw new Error('Recovery identity mismatch');
  return {privateKey,publicKey:Array.from(pub)};
}
export async function createIdentity(password){
  // Recovery is explicitly requested at generation. The initially exportable
  // temporary key is never persisted; only the nonextractable reimport remains.
  passphrase(password).fill(0);
  const pair=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
  const pub=new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey));
  const jwk=await crypto.subtle.exportKey('jwk',pair.privateKey);
  const raw=encoder.encode(JSON.stringify(jwk)), salt=crypto.getRandomValues(new Uint8Array(16)), iv=crypto.getRandomValues(new Uint8Array(12));
  try{
    const key=await recoveryKey(password,salt);
    const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(pub)},key,raw));
    const identity=await loadPrivate(jwk,pub);
    return {identity,backup:{version:BACKUP_VERSION,publicKey:Array.from(pub),salt:Array.from(salt),iv:Array.from(iv),ciphertext:Array.from(ciphertext)}};
  }finally{raw.fill(0);jwk.d='';}
}
export async function recoverIdentity(backup,password){
  if(backup?.version!==BACKUP_VERSION)throw new Error('Unknown recovery format');
  const pub=bytes(backup.publicKey,32),salt=bytes(backup.salt,16),iv=bytes(backup.iv,12);
  if(!Array.isArray(backup.ciphertext)||backup.ciphertext.length<16||backup.ciphertext.length>2048)throw new Error('Invalid recovery data');
  const ciphertext=bytes(backup.ciphertext,backup.ciphertext.length);
  const key=await recoveryKey(password,salt);
  const raw=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad(pub)},key,ciphertext));
  let jwk;
  try{jwk=JSON.parse(decoder.decode(raw));return await loadPrivate(jwk,pub);}
  finally{raw.fill(0);if(jwk)jwk.d='';}
}
export function signingBytes(params,author,seq,text){
  const roomBytes=bytes(params.room_id,32),moderator=bytes(params.moderator,32),authorBytes=bytes(author,32);
  if(!Array.isArray(params.writers)||params.writers.length<1||params.writers.length>8)throw new Error('Invalid writer roster');
  const writers=params.writers.map(w=>bytes(w,32));
  const writerHex=writers.map(hex);
  if(writerHex.some((w,i)=>i>0&&writerHex[i-1]>=w)||!writerHex.includes(hex(moderator))||!writerHex.includes(hex(authorBytes)))throw new Error('Invalid writer roster');
  const textBytes=encoder.encode(text);
  if(typeof text!=='string'||!text.trim()||textBytes.length>512||!Number.isInteger(seq)||seq<0||seq>=32)throw new Error('Post is invalid or exceeds 512 UTF-8 bytes.');
  // Rust Event::signing_bytes: domain + room + moderator + roster count + sorted writer keys + author + seq BE + Post kind
  // + text length BE + UTF-8 + no target.
  const domain=encoder.encode('sanguine-board-v1\0');
  const out=new Uint8Array(domain.length+32+32+1+32*writers.length+32+2+1+2+textBytes.length+1);
  let i=0;out.set(domain,i);i+=domain.length;out.set(roomBytes,i);i+=32;out.set(moderator,i);i+=32;out[i++]=writers.length;for(const w of writers){out.set(w,i);i+=32;}out.set(authorBytes,i);i+=32;
  new DataView(out.buffer).setUint16(i,seq);i+=2;out[i++]=0;new DataView(out.buffer).setUint16(i,textBytes.length);i+=2;out.set(textBytes,i);i+=textBytes.length;out[i]=0;
  return out;
}
export async function signPost(identity,params,text){
  const author=Array.from(bytes(identity.publicKey,32)),publicHex=hex(author);
  if(!identity.privateKey||identity.privateKey.extractable!==false)throw new Error('Trusted local identity required.');
  if(!params?.writers?.some(w=>hex(bytes(w,32))===publicHex))throw new Error('Your key is not enrolled in this room.');
  const seq=params.next_slots?.[publicHex];
  if(seq===null||seq===undefined)throw new Error('No available writer slot.');
  const canonical=signingBytes(params,author,seq,text);
  const signature=Array.from(new Uint8Array(await crypto.subtle.sign('Ed25519',identity.privateKey,canonical)));
  return {author,seq,kind:'post',text,target:null,signature};
}
function database(){return new Promise((resolve,reject)=>{
  const req=indexedDB.open('sanguine-local-identity-v1',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('identity');
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(new Error('Close another Sanguine tab.'));
});}
export async function loadIdentity(){
  const db=await database();
  try{return await new Promise((resolve,reject)=>{const tx=db.transaction('identity','readonly'), req=tx.objectStore('identity').get('active');req.onsuccess=()=>resolve(req.result??null);req.onerror=()=>reject(req.error);});}
  finally{db.close();}
}
export async function storeIdentity(identity){
  bytes(identity.publicKey,32);
  if(identity.privateKey?.extractable!==false||identity.privateKey.algorithm?.name!=='Ed25519')throw new Error('Nonextractable Ed25519 key required.');
  const db=await database();
  try{await new Promise((resolve,reject)=>{const tx=db.transaction('identity','readwrite');tx.objectStore('identity').add(identity,'active');tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}
  finally{db.close();}
}
