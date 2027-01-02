// Operator-only separate endpoint role. No private key export or plaintext file.
// This is process isolation on one trusted Mac, not an OS security boundary.
import {generateKeyPairSync} from 'node:crypto';
import {mkdir,writeFile,lstat,realpath,readFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {createInterface} from 'node:readline';
import {hash,recordId} from '../packages/social-network/core.mjs';
import {inspectPeerCapsule} from '../packages/social-network/creation-peer-exchange.mjs';
import {recipientBinding,makeEncryptedOffer,inspectEncryptedOffer,acceptEncryptedOffer,openEncryptedCapsule} from '../packages/social-network/encrypted-capsule-transport.mjs';
import {peerRawKey,peerPublicKey,createPinnedSender,createPinnedRecipient} from '../packages/social-network/pinned-peer-admission.mjs';
import {fixtures} from './freenet-capsule-fixture.mjs';
import {inspectBoardProof,signedArrangementHistory} from '../packages/social-network/board-transfer.mjs';
import {inspectCreationCapsule} from '../packages/social-network/creation-capsule.mjs';
const check=(ok,m='endpoint denied')=>{if(!ok)throw Error(m)};
const [role,root]=process.argv.slice(2);check(['sender','recipient'].includes(role));const s=await lstat(root);check(isAbsolute(root)&&await realpath(root)===root&&s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o777)===0o700);
const signing=generateKeyPairSync('ed25519'),wrong=role==='recipient'?generateKeyPairSync('x25519'):null;
const original=role==='sender'?fixtures():null;let peer=null,state=null;const entries=new Map();let currentKey=null;
const nameOf=x=>{check(['creation','board','cancelled'].includes(x));return x};
const save=(p,v)=>writeFile(p,v,{mode:0o600,flag:'wx'});
async function readCipher(path,cap=65552){check(isAbsolute(path)&&await realpath(path)===path&&path.startsWith(root+'/'));const info=await lstat(path);check(info.isFile()&&info.uid===process.getuid()&&info.size>16&&info.size<=cap&&(info.mode&0o077)===0);return readFile(path)}
const reject=fn=>{try{fn()}catch{return true}return false};
async function command(q){
 if(q.op==='pin'){check(!peer);peer=peerPublicKey(q.peer);const create=role==='sender'?createPinnedSender:createPinnedRecipient;state=create(signing.privateKey,q.peer);return {pinned:true}}
 check(state,'peer must be explicitly pinned');
 if(role==='sender'){
  if(q.op==='challenge'){const c=state.requestDiscovery();return {challenge:c,id:recordId(c)}}
  if(q.op==='admit'){const card=state.admitCard(q.card,q.approvedId);return {admitted:recordId(card),generation:card.payload.generation}}
  if(q.op==='make'){
   const name=nameOf(q.name);check(!entries.has(name));const cap=inspectPeerCapsule(original[name==='cancelled'?'creation':name].bytes),card=state.currentCard();check(card);
   const {offer,ciphertext}=makeEncryptedOffer(cap.bytes,signing.privateKey,card.payload.binding,peer,{approvedDigest:cap.digest});
   const invite=state.invite(offer,hash(offer));const dir=join(root,name);await mkdir(dir,{mode:0o700});await save(join(dir,'ciphertext.bin'),ciphertext);
   entries.set(name,{cap,offer,ciphertext,invite});return {offer,invite};
  }
  if(q.op==='authorize'){
   const e=entries.get(nameOf(q.name));check(e);check(state.authorize(e.invite,e.offer,q.params,q.receipt,e.ciphertext));
   await save(join(root,q.name,'params.json'),JSON.stringify(q.params));return {authorized:true,originalDigest:e.cap.digest,originalSize:e.cap.size};
  }
 }else{
  if(q.op==='advertise'){
   const next=generateKeyPairSync('x25519'),binding=recipientBinding(signing.privateKey,next.publicKey),card=state.advertise(q.challenge,binding,q.approvedId);
   currentKey=next.privateKey;return {card,id:recordId(card)};
  }
  if(q.op==='preview'){
   const name=nameOf(q.name),id=state.reserve(q.invite,q.offer); // one-shot even if invalid ciphertext
   try{
    check(!entries.has(name));const raw=await readCipher(join(root,name,'ciphertext.bin')),review=inspectEncryptedOffer(q.offer,raw,peer,signing.privateKey,currentKey);
    entries.set(name,{id,offer:q.offer,raw,review,key:currentKey});return {review};
   }catch(e){state.cancel(id);throw e}
  }
  if(q.op==='cancel'){
   const e=entries.get(nameOf(q.name));check(e&&!e.params&&state.cancel(e.id));entries.delete(q.name);return {cancelled:true};
  }
  if(q.op==='accept'){
   const e=entries.get(nameOf(q.name));check(e&&!e.params);try{
    const params=acceptEncryptedOffer(e.offer,e.raw,peer,signing.privateKey,e.key,{approvedDigest:q.approvedDigest});
    const receipt=state.approve(e.id,params);e.params=params;return {params,receipt};
   }catch(error){state.cancel(e.id);entries.delete(q.name);throw error}
  }
  if(q.op==='read'){
   const e=entries.get(nameOf(q.name));check(e?.params);const raw=await readCipher(q.path);check(q.path.startsWith(join(root,q.name)+'/')&&raw.equals(e.raw));
   const open=(key,session=e.params.descriptor.session)=>openEncryptedCapsule(e.params,raw,peer,signing.privateKey,key,session);
   const c=open(e.key);check(c.digest===e.review.digest&&c.size===e.review.size);
   const stale=[...e.params.descriptor.session];stale[0]^=1;check(reject(()=>open(wrong.privateKey))&&reject(()=>open(e.key,stale)));
   let detail;if(c.kind==='signed-board'){const v=inspectBoardProof(c.bytes);detail={arrangements:signedArrangementHistory(v).length,origins:v.placements.length,nodes:v.proofCount,firstX:v.board.recipe.widgets[0].rect.x};check(detail.arrangements===2&&detail.origins===2&&detail.nodes===3&&detail.firstX===75)}else{detail={ancestorCount:inspectCreationCapsule(c.bytes).ancestry?.length??0};check(detail.ancestorCount===1)}
   return {kind:c.kind,digest:c.digest,size:c.size,ciphertextSize:raw.length,ciphertextDigest:Buffer.from(e.params.descriptor.digest).toString('hex'),...detail,signatureVerified:true,wrongKeyRejected:true,wrongSessionRejected:true,retained:false,placed:false,executed:false};
  }
 }
 throw Error('unknown role operation');
}
console.log(JSON.stringify({ready:true,role,publicKey:peerRawKey(signing.privateKey)}));
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
 try{check(line.length<=16384);const result=await command(JSON.parse(line));console.log(JSON.stringify(result))}
 catch{console.log(JSON.stringify({denied:true}))}
}
