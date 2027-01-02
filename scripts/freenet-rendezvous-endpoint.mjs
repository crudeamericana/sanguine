// Separate operator-only synthetic roles; direct signed TCP rendezvous carries
// public records and encrypted preview bytes, not private keys or plaintext.
// Only approval prompts/results and public pins/ports travel via operator IPC.
import {generateKeyPairSync} from 'node:crypto';
import {mkdir,writeFile,lstat,realpath,readFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {createInterface} from 'node:readline';
import {hash,recordId,verifyEnvelope} from '../packages/social-network/core.mjs';
import {inspectPeerCapsule} from '../packages/social-network/creation-peer-exchange.mjs';
import {recipientBinding,makeEncryptedOffer,inspectEncryptedOffer,acceptEncryptedOffer,openEncryptedCapsule} from '../packages/social-network/encrypted-capsule-transport.mjs';
import {peerRawKey,peerPublicKey,createPinnedSender,createPinnedRecipient} from '../packages/social-network/pinned-peer-admission.mjs';
import {createRendezvous} from '../packages/social-network/private-rendezvous.mjs';
import {fixtures} from './freenet-capsule-fixture.mjs';
import {inspectBoardProof,signedArrangementHistory} from '../packages/social-network/board-transfer.mjs';
import {inspectCreationCapsule} from '../packages/social-network/creation-capsule.mjs';
const check=(ok,m='endpoint denied')=>{if(!ok)throw Error(m)};
const exact=(o,k)=>o&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
const [role,root]=process.argv.slice(2);check(['sender','recipient'].includes(role));const s=await lstat(root);check(isAbsolute(root)&&await realpath(root)===root&&s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o777)===0o700);
const signing=generateKeyPairSync('ed25519'),wrong=role==='recipient'?generateKeyPairSync('x25519'):null;
const original=role==='sender'?fixtures():null;let peer=null,peerPin=null,state=null,channel=null,destination=null,pendingChallenge=null,pendingCard=null,challengeId=null,lastCard=null,currentKey=null;const entries=new Map();
const nameOf=x=>{check(['creation','board','cancelled'].includes(x));return x};
const save=(p,v)=>writeFile(p,v,{mode:0o600,flag:'wx'});
async function readCipher(path,cap=65552){check(isAbsolute(path)&&await realpath(path)===path&&path.startsWith(root+'/'));const info=await lstat(path);check(info.isFile()&&info.uid===process.getuid()&&info.size>16&&info.size<=cap&&(info.mode&0o077)===0);return readFile(path)}
const reject=fn=>{try{fn()}catch{return true}return false};
async function inbound(op,data,body){
 if(role==='recipient'&&op==='challenge'){
  check(exact(data,['challenge'])&&!pendingChallenge);const c=verifyEnvelope(data.challenge);check(c.publicKey===peerPin&&c.kind==='peer.discovery.challenge.v1');pendingChallenge=c;return {pending:true};
 }
 if(role==='sender'&&op==='card'){
  check(exact(data,['card'])&&challengeId&&!pendingCard);const c=verifyEnvelope(data.card);check(c.publicKey===peerPin&&c.kind==='peer.discovery.card.v1'&&c.payload.challenge===challengeId);pendingCard=c;return {pending:true};
 }
 if(role==='recipient'&&op==='preview'){
  check(exact(data,['name','offer','invite']));const name=nameOf(data.name),id=state.reserve(data.invite,data.offer);
  try{
   check(!entries.has(name));const review=inspectEncryptedOffer(data.offer,body,peer,signing.privateKey,currentKey);
   entries.set(name,{id,offer:data.offer,raw:Buffer.from(body),review,key:currentKey});return {previewReady:true};
  }catch(e){state.cancel(id);throw e}
 }
 if(role==='sender'&&op==='consent'){
  check(exact(data,['name','params','receipt']));const e=entries.get(nameOf(data.name));check(e&&!e.authorized);check(state.authorize(e.invite,e.offer,data.params,data.receipt,e.ciphertext));
  const dir=join(root,data.name);await mkdir(dir,{mode:0o700});await save(join(dir,'ciphertext.bin'),e.ciphertext);await save(join(dir,'params.json'),JSON.stringify(data.params));e.authorized=true;return {authorized:true};
 }
 throw Error('invalid role operation');
}
async function command(q){
 if(q.op==='pin'){
  check(!peer);peer=peerPublicKey(q.peer);peerPin=q.peer;const create=role==='sender'?createPinnedSender:createPinnedRecipient;state=create(signing.privateKey,q.peer);
  channel=await createRendezvous({signing:signing.privateKey,peer:peerPin,onRequest:inbound});return {pinned:true,port:channel.port};
 }
 if(q.op==='connect'){check(channel&&destination===null&&Number.isInteger(q.port)&&q.port>=1024&&q.port<=65535&&q.port!==channel.port);destination=q.port;return {connected:true}}
 check(state&&destination,'explicit peer pin and loopback port required');
 if(q.op==='stats')return channel.stats();
 if(role==='sender'){
  if(q.op==='challenge'){
   check(!challengeId&&!pendingCard);const c=state.requestDiscovery();challengeId=recordId(c);
   check((await channel.call(destination,'challenge',{challenge:c})).pending);return {sent:true,id:challengeId};
  }
  if(q.op==='pending-card'){check(pendingCard);return {id:recordId(pendingCard),generation:pendingCard.payload.generation}}
  if(q.op==='admit'){check(pendingCard);const card=state.admitCard(pendingCard,q.approvedId);pendingCard=null;challengeId=null;return {admitted:recordId(card),generation:card.payload.generation}}
  if(q.op==='offer'){
   const name=nameOf(q.name);check(!entries.has(name));const cap=inspectPeerCapsule(original[name==='cancelled'?'creation':name].bytes),card=state.currentCard();check(card);
   const {offer,ciphertext}=makeEncryptedOffer(cap.bytes,signing.privateKey,card.payload.binding,peer,{approvedDigest:cap.digest});
   const invite=state.invite(offer,hash(offer));entries.set(name,{cap,offer,ciphertext,invite,authorized:false});
   check((await channel.call(destination,'preview',{name,offer,invite},ciphertext)).previewReady);return {offered:true};
  }
  if(q.op==='retry'){const name=nameOf(q.name),e=entries.get(name);check(e);await channel.call(destination,'preview',{name,offer:e.offer,invite:e.invite},e.ciphertext);return {unexpected:true}}
  if(q.op==='status'){const e=entries.get(nameOf(q.name));check(e);return {authorized:e.authorized,...(e.authorized?{originalDigest:e.cap.digest,originalSize:e.cap.size}:{})}}
 }else{
  if(q.op==='pending-challenge'){check(pendingChallenge);return {id:recordId(pendingChallenge)}}
  if(q.op==='advertise'){
   check(pendingChallenge);const next=generateKeyPairSync('x25519'),binding=recipientBinding(signing.privateKey,next.publicKey),card=state.advertise(pendingChallenge,binding,q.approvedId);
   currentKey=next.privateKey;pendingChallenge=null;lastCard=card;check((await channel.call(destination,'card',{card})).pending);return {id:recordId(card)};
  }
  if(q.op==='retry-card'){check(lastCard);await channel.call(destination,'card',{card:lastCard});return {unexpected:true}}
  if(q.op==='review'){const e=entries.get(nameOf(q.name));check(e&&!e.params);return {review:e.review}}
  if(q.op==='cancel'){const e=entries.get(nameOf(q.name));check(e&&!e.params&&state.cancel(e.id));entries.delete(q.name);return {cancelled:true}}
  if(q.op==='accept'){
   const e=entries.get(nameOf(q.name));check(e&&!e.params);try{
    const params=acceptEncryptedOffer(e.offer,e.raw,peer,signing.privateKey,e.key,{approvedDigest:q.approvedDigest}),receipt=state.approve(e.id,params);
    check((await channel.call(destination,'consent',{name:q.name,params,receipt})).authorized);e.params=params;return {accepted:true};
   }catch(error){state.cancel(e.id);entries.delete(q.name);throw error}
  }
  if(q.op==='read'){
   const e=entries.get(nameOf(q.name));check(e?.params&&q.path.startsWith(join(root,q.name)+'/'));const raw=await readCipher(q.path);check(raw.equals(e.raw));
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
try{
 for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  try{check(line.length<=2048);const result=await command(JSON.parse(line));console.log(JSON.stringify(result))}
  catch{console.log(JSON.stringify({denied:true}))}
 }
}finally{await channel?.close()}
