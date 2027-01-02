// Recipient keys and plaintext remain in this private endpoint process memory;
// public params/ciphertext only ever go to the separate Freenet nodes.
import {generateKeyPairSync} from 'node:crypto';
import {mkdir,writeFile,lstat,realpath,readFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {createInterface} from 'node:readline';
import {inspectPeerCapsule} from '../packages/social-network/creation-peer-exchange.mjs';
import {recipientBinding,makeEncryptedOffer,acceptEncryptedOffer,openEncryptedCapsule} from '../packages/social-network/encrypted-capsule-transport.mjs';
import {fixtures} from './freenet-capsule-fixture.mjs';
import {inspectBoardProof,signedArrangementHistory} from '../packages/social-network/board-transfer.mjs';
import {inspectCreationCapsule} from '../packages/social-network/creation-capsule.mjs';
const check=(ok,m='invalid fixture')=>{if(!ok)throw Error(m)};
const [root]=process.argv.slice(2),s=await lstat(root);check(isAbsolute(root)&&await realpath(root)===root&&s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o777)===0o700);
const sender=generateKeyPairSync('ed25519'),recipient=generateKeyPairSync('ed25519'),enc=generateKeyPairSync('x25519'),wrong=generateKeyPairSync('x25519'),binding=recipientBinding(recipient.privateKey,enc.publicKey),entries=new Map();
const save=(path,data)=>writeFile(path,data,{mode:0o600,flag:'wx'});
for(const [name,cap] of Object.entries(fixtures())){
 const c=inspectPeerCapsule(cap.bytes),{offer,ciphertext}=makeEncryptedOffer(c.bytes,sender.privateKey,binding,recipient.publicKey,{approvedDigest:c.digest});
 const params=acceptEncryptedOffer(offer,ciphertext,sender.publicKey,recipient.privateKey,enc.privateKey,{approvedDigest:c.digest});
 const dir=join(root,name);await mkdir(dir,{mode:0o700});await save(join(dir,'ciphertext.bin'),ciphertext);await save(join(dir,'params.json'),JSON.stringify(params));
 check(!ciphertext.includes(Buffer.from('paradise.'))&&!ciphertext.includes(c.bytes)); // supplementary check, not cryptographic proof
 entries.set(name,{c,params,ciphertext});
}
console.log(JSON.stringify({ready:true}));
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
 try{
  check(line.length<=2048);const request=JSON.parse(line);check(Object.keys(request).sort().join(',')==='name,path');const e=entries.get(request.name);check(e);
  const path=request.path;check(isAbsolute(path)&&await realpath(path)===path&&path.startsWith(root+'/'+request.name+'/'));const info=await lstat(path);check(info.isFile()&&info.uid===process.getuid()&&info.size===e.ciphertext.length&&(info.mode&0o077)===0);
  const raw=await readFile(path);check(raw.equals(e.ciphertext),'exact ciphertext mismatch');
  const open=(key,session=e.params.descriptor.session,p=e.params)=>openEncryptedCapsule(p,raw,sender.publicKey,recipient.privateKey,key,session);
  const c=open(enc.privateKey);check(c.bytes.equals(e.c.bytes)&&c.digest===e.c.digest);
  const reject=fn=>{try{fn()}catch{return true}return false};
  const stale=[...e.params.descriptor.session];stale[0]^=1;
  check(reject(()=>open(wrong.privateKey))&&reject(()=>open(enc.privateKey,stale)));
  let detail;if(c.kind==='signed-board'){const v=inspectBoardProof(c.bytes);detail={arrangements:signedArrangementHistory(v).length,origins:v.placements.length,nodes:v.proofCount,firstX:v.board.recipe.widgets[0].rect.x};check(detail.arrangements===2&&detail.origins===2&&detail.nodes===3&&detail.firstX===75)}else{detail={ancestorCount:inspectCreationCapsule(c.bytes).ancestry?.length??0};check(detail.ancestorCount===1)}
  console.log(JSON.stringify({kind:c.kind,digest:c.digest,size:c.size,ciphertextSize:raw.length,ciphertextDigest:Buffer.from(e.params.descriptor.digest).toString('hex'),...detail,signatureVerified:true,wrongKeyRejected:true,wrongSessionRejected:true,retained:false,placed:false,executed:false}));
 }catch{console.log(JSON.stringify({error:'encrypted proof rejected'}));process.exitCode=1;break}
}
