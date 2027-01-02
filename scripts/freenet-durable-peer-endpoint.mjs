// Separate operator-only synthetic roles; direct signed TCP rendezvous carries
// public records and encrypted preview bytes, not private keys or plaintext.
// Only approval prompts/results and public pins/ports travel via operator IPC.
import {generateKeyPairSync,createHash,createPublicKey} from 'node:crypto';
import {mkdir,writeFile,lstat,realpath,readFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {createInterface} from 'node:readline';
import {hash,recordId,verifyEnvelope} from '../packages/social-network/core.mjs';
import {inspectPeerCapsule} from '../packages/social-network/creation-peer-exchange.mjs';
import {recipientBinding,makeEncryptedOffer,inspectEncryptedOffer,acceptEncryptedOffer,openEncryptedCapsule} from '../packages/social-network/encrypted-capsule-transport.mjs';
import {peerRawKey,peerPublicKey,createPinnedSender,createPinnedRecipient} from '../packages/social-network/pinned-peer-admission.mjs';
import {createRendezvous} from '../packages/social-network/private-rendezvous.mjs';
import {openPeerVault,encodePeerKey,decodePeerKey} from '../packages/social-network/peer-vault.mjs';
import {fixtures} from './freenet-capsule-fixture.mjs';
import {inspectBoardProof,signedArrangementHistory} from '../packages/social-network/board-transfer.mjs';
import {inspectCreationCapsule} from '../packages/social-network/creation-capsule.mjs';
const check=(ok,m='endpoint denied')=>{if(!ok)throw Error(m)};
const exact=(o,k)=>o&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
const [role,root,vaultRoot]=process.argv.slice(2);check(['sender','recipient'].includes(role));const s=await lstat(root);check(isAbsolute(root)&&await realpath(root)===root&&s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o777)===0o700);
let signing=null,wrong=null,original=null,vault=null,rows=null,poisoned=false,saving=false;let peer=null,peerPin=null,state=null,channel=null,destination=null,pendingChallenge=null,pendingCard=null,challengeId=null,lastCard=null,currentKey=null;const entries=new Map();
const nameOf=x=>{check(['creation','board','cancelled'].includes(x));return x};
const save=(p,v)=>writeFile(p,v,{mode:0o600,flag:'wx'});
async function readCipher(path,cap=65552){check(isAbsolute(path)&&await realpath(path)===path&&path.startsWith(root+'/'));const info=await lstat(path);check(info.isFile()&&info.uid===process.getuid()&&info.size>16&&info.size<=cap&&(info.mode&0o077)===0);return readFile(path)}
const reject=fn=>{try{fn()}catch{return true}return false};
const localPublic=key=>createPublicKey(key).export({format:'der',type:'spki'}).subarray(-32).toString('hex');
function unlocked(){check(vault&&rows&&signing&&!poisoned&&!saving,'peer vault locked/unavailable')}
async function persist(patch={}){
 unlocked();saving=true;
 try{const next={...rows,...patch,admission:state?.snapshot()??rows.admission,revision:rows.revision+1};await vault.replace(next,rows.revision);rows=next}
 catch(e){poisoned=true;throw e}finally{saving=false}
}
async function lock(){
 const ch=channel,v=vault;channel=null;vault=null;poisoned=true;
 try{await ch?.close()}finally{try{await v?.close()}finally{signing=null;wrong=null;original=null;rows=null;peer=null;peerPin=null;state=null;destination=null;pendingChallenge=null;pendingCard=null;challengeId=null;lastCard=null;currentKey=null;entries.clear();poisoned=false;saving=false}}
}
async function restoreEntries(){
 if(role==='sender')for(const r of rows.outbound){
  const ciphertext=await readCipher(join(root,r.name,'ciphertext.bin'));
  check(ciphertext.length===r.offer.descriptor.size&&createHash('sha256').update(ciphertext).digest('hex')===Buffer.from(r.offer.descriptor.digest).toString('hex'),'stored authorized ciphertext mismatch');
  entries.set(r.name,{cap:{digest:r.digest,size:r.size},offer:r.offer,invite:r.invite,ciphertext,authorized:true});
 }
 if(role==='recipient'){
  const current=state.currentCard();if(current)currentKey=decodePeerKey(rows.keys.find(k=>k.card===recordId(current))?.privateKey,'x25519');
  for(const r of rows.accepted.filter(x=>x.confirmed)){
   const k=rows.keys.find(x=>x.card===r.card);check(k);entries.set(r.name,{params:r.params,review:{digest:r.digest,size:r.size},key:decodePeerKey(k.privateKey,'x25519'),raw:null});
  }
 }
}

async function inbound(op,data,body){
 unlocked();
 if(role==='recipient'&&op==='challenge'){
  check(exact(data,['challenge'])&&!pendingChallenge);const c=verifyEnvelope(data.challenge);check(c.publicKey===peerPin&&c.kind==='peer.discovery.challenge.v1');pendingChallenge=c;return {pending:true};
 }
 if(role==='sender'&&op==='card'){
  check(exact(data,['card'])&&challengeId&&!pendingCard);const c=verifyEnvelope(data.card);check(c.publicKey===peerPin&&c.kind==='peer.discovery.card.v1'&&c.payload.challenge===challengeId);pendingCard=c;return {pending:true};
 }
 if(role==='recipient'&&op==='preview'){
  check(exact(data,['name','offer','invite']));const name=nameOf(data.name),id=state.reserve(data.invite,data.offer);
  try{
   await persist(); // consume durable session before any private preview
   check(!entries.has(name));const review=inspectEncryptedOffer(data.offer,body,peer,signing,currentKey);
   entries.set(name,{id,offer:data.offer,raw:Buffer.from(body),review,key:currentKey,card:recordId(state.currentCard())});return {previewReady:true};
  }catch(e){state.cancel(id);throw e}
 }
 if(role==='sender'&&op==='consent'){
  check(exact(data,['name','params','receipt']));const e=entries.get(nameOf(data.name));check(e&&!e.authorized);check(state.authorize(e.invite,e.offer,data.params,data.receipt,e.ciphertext));
  await persist({outbound:[...rows.outbound,{name:data.name,offer:e.offer,invite:e.invite,digest:e.cap.digest,size:e.cap.size}]});
  const dir=join(root,data.name);await mkdir(dir,{mode:0o700});await save(join(dir,'ciphertext.bin'),e.ciphertext);await save(join(dir,'params.json'),JSON.stringify(data.params));e.authorized=true;return {authorized:true};
 }
 throw Error('invalid role operation');
}
async function command(q){
 if(q.op==='unlock'){
  check(!vault&&q.approved===true&&typeof q.create==='boolean'&&typeof q.passphrase==='string'&&/^[a-f0-9]{64}$/.test(q.passphrase));const pass=Buffer.from(q.passphrase,'hex');
  try{vault=await openPeerVault({root:vaultRoot,passphrase:pass,role,create:q.create,approved:true});rows=vault.read();signing=decodePeerKey(rows.signing,'ed25519');wrong=role==='recipient'?generateKeyPairSync('x25519'):null;original=role==='sender'?fixtures():null;return {unlocked:true,publicKey:peerRawKey(signing),revision:rows.revision,pin:rows.peer}}
  catch(e){await lock();throw e}finally{pass.fill(0)}
 }
 if(q.op==='lock'){check(vault);await lock();return {locked:true}}
 unlocked();
 if(q.op==='pin'){
  check(!peer&&(rows.peer===null||rows.peer===q.peer),'silent pin replacement denied');peer=peerPublicKey(q.peer);peerPin=q.peer;const create=role==='sender'?createPinnedSender:createPinnedRecipient;
  try{state=create(signing,q.peer,{restore:rows.admission});if(rows.peer===null)await persist({peer:q.peer});else await restoreEntries();
   channel=await createRendezvous({signing,peer:peerPin,onRequest:inbound,restore:rows.transport,onAdmission:transport=>persist({transport})});return {pinned:true,port:channel.port,generation:state.currentCard()?.payload.generation??0}
  }catch(e){await lock();throw e}
 }
 if(q.op==='connect'){check(channel&&destination===null&&Number.isInteger(q.port)&&q.port>=1024&&q.port<=65535&&q.port!==channel.port);destination=q.port;return {connected:true}}
 check(state&&destination,'explicit peer pin and loopback port required');
 if(q.op==='stats')return {...channel.stats(),revision:rows.revision};
 if(role==='sender'){
  if(q.op==='challenge'){
   check(!challengeId&&!pendingCard);const c=state.requestDiscovery();challengeId=recordId(c);
   check((await channel.call(destination,'challenge',{challenge:c})).pending);return {sent:true,id:challengeId};
  }
  if(q.op==='pending-card'){check(pendingCard);return {id:recordId(pendingCard),generation:pendingCard.payload.generation}}
  if(q.op==='admit'){check(pendingCard);const card=state.admitCard(pendingCard,q.approvedId);await persist();pendingCard=null;challengeId=null;return {admitted:recordId(card),generation:card.payload.generation}}
  if(q.op==='offer'){
   const name=nameOf(q.name);check(!entries.has(name));const cap=inspectPeerCapsule(original[name==='cancelled'?'creation':name].bytes),card=state.currentCard();check(card);
   const {offer,ciphertext}=makeEncryptedOffer(cap.bytes,signing,card.payload.binding,peer,{approvedDigest:cap.digest});
   const invite=state.invite(offer,hash(offer));await persist();entries.set(name,{cap,offer,ciphertext,invite,authorized:false});
   check((await channel.call(destination,'preview',{name,offer,invite},ciphertext)).previewReady);return {offered:true};
  }
  if(q.op==='retry'){const name=nameOf(q.name),e=entries.get(name);check(e);await channel.call(destination,'preview',{name,offer:e.offer,invite:e.invite},e.ciphertext);return {unexpected:true}}
  if(q.op==='status'){const e=entries.get(nameOf(q.name));check(e);return {authorized:e.authorized,...(e.authorized?{originalDigest:e.cap.digest,originalSize:e.cap.size,expiresAt:e.invite.payload.expiresAt}:{})}}
 }else{
  if(q.op==='pending-challenge'){check(pendingChallenge);return {id:recordId(pendingChallenge)}}
  if(q.op==='advertise'){
   check(pendingChallenge);const next=generateKeyPairSync('x25519'),binding=recipientBinding(signing,next.publicKey),card=state.advertise(pendingChallenge,binding,q.approvedId);
   currentKey=next.privateKey;await persist({keys:[...rows.keys,{card:recordId(card),privateKey:encodePeerKey(currentKey),publicKey:localPublic(currentKey)}]});pendingChallenge=null;lastCard=card;check((await channel.call(destination,'card',{card})).pending);return {id:recordId(card)};
  }
  if(q.op==='retry-card'){check(lastCard);await channel.call(destination,'card',{card:lastCard});return {unexpected:true}}
  if(q.op==='review'){const e=entries.get(nameOf(q.name));check(e&&!e.params);return {review:e.review}}
  if(q.op==='cancel'){const e=entries.get(nameOf(q.name));check(e&&!e.params&&state.cancel(e.id));await persist();entries.delete(q.name);return {cancelled:true}}
  if(q.op==='accept'){
   const e=entries.get(nameOf(q.name));check(e&&!e.params);try{
    const params=acceptEncryptedOffer(e.offer,e.raw,peer,signing,e.key,{approvedDigest:q.approvedDigest}),receipt=state.approve(e.id,params);
    const accepted={name:q.name,params,digest:e.review.digest,size:e.review.size,card:e.card,confirmed:false};
    await persist({accepted:[...rows.accepted,accepted]});
    check((await channel.call(destination,'consent',{name:q.name,params,receipt})).authorized);
    await persist({accepted:rows.accepted.map(r=>r.name===q.name?{...r,confirmed:true}:r)});e.params=params;return {accepted:true};
   }catch(error){state.cancel(e.id);entries.delete(q.name);throw error}
  }
  if(q.op==='read'){
   const e=entries.get(nameOf(q.name));check(e?.params&&q.path.startsWith(join(root,q.name)+'/'));const raw=await readCipher(q.path);check(e.raw===null||raw.equals(e.raw));
   const open=(key,session=e.params.descriptor.session)=>openEncryptedCapsule(e.params,raw,peer,signing,key,session);
   const c=open(e.key);check(c.digest===e.review.digest&&c.size===e.review.size);
   const stale=[...e.params.descriptor.session];stale[0]^=1;check(reject(()=>open(wrong.privateKey))&&reject(()=>open(e.key,stale)));
   let detail;if(c.kind==='signed-board'){const v=inspectBoardProof(c.bytes);detail={arrangements:signedArrangementHistory(v).length,origins:v.placements.length,nodes:v.proofCount,firstX:v.board.recipe.widgets[0].rect.x};check(detail.arrangements===2&&detail.origins===2&&detail.nodes===3&&detail.firstX===75)}else{detail={ancestorCount:inspectCreationCapsule(c.bytes).ancestry?.length??0};check(detail.ancestorCount===1)}
   return {kind:c.kind,digest:c.digest,size:c.size,ciphertextSize:raw.length,ciphertextDigest:Buffer.from(e.params.descriptor.digest).toString('hex'),...detail,signatureVerified:true,wrongKeyRejected:true,wrongSessionRejected:true,retained:false,placed:false,executed:false};
  }
 }
 throw Error('unknown role operation');
}
console.log(JSON.stringify({ready:true,role,locked:true}));
try{
 for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  try{check(line.length<=2048);const result=await command(JSON.parse(line));console.log(JSON.stringify(result))}
  catch{console.log(JSON.stringify({denied:true}))}
 }
}finally{await lock()}
