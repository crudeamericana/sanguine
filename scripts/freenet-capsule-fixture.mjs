// Disposable synthetic proof fixtures only. Original creator keys and transport
// keys are independently generated in memory and never persisted or emitted.
import {generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {mkdir,writeFile,readFile,realpath,lstat} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {signEnvelope,actorId} from '../packages/social-network/core.mjs';
import {makePackage} from '../packages/app-framework/protocol.mjs';
import {createPortableLayout,remixPortableLayout} from '../packages/app-framework/portable-layout.mjs';
import {createPortableBoard} from '../packages/app-framework/portable-board.mjs';
import {inspectCreation} from '../packages/social-network/creation-artifact.mjs';
import {makeCreationCapsule,makeCreationChainCapsule,inspectCreationCapsule} from '../packages/social-network/creation-capsule.mjs';
import {makeBoardProof,makeSignedBoardPublication,makeSignedBoardRemix,inspectBoardProof,signedArrangementHistory} from '../packages/social-network/board-transfer.mjs';
import {inspectPeerCapsule} from '../packages/social-network/creation-peer-exchange.mjs';
const key=()=>generateKeyPairSync('ed25519'),pub=k=>k.publicKey.export({format:'der',type:'spki'}).subarray(-32),H=/^[0-9a-f]{64}$/;
const check=(v,m='invalid fixture')=>{if(!v)throw Error(m)};
function creation(n,parent=null){
 const fields={title:'Freenet tool '+n,description:'Synthetic isolated transport '+n,author:'Original fixture '+n,license:'CC0-1.0',rightsConfirmed:true,layout:{theme:'dark',swapped:false,expanded:false},widget:makePackage({id:'freenet-tool-'+n,version:'1.0.0',title:'Literal '+n,license:'CC0-1.0',blocks:[{type:'text',text:'Synthetic isolated Freenet tool '+n}]})};
 const portable=parent?remixPortableLayout(parent.portable.bytes,fields):createPortableLayout(fields),artifact=Buffer.from(portable.bytes),proof=signEnvelope(key().privateKey,'publish.creation',{postType:'publish',descriptor:inspectCreation({kind:'layout',bytes:artifact,title:fields.title,description:fields.description,filename:'tool.json',previous:parent?.cap.creationId??null,license:'CC0-1.0',rightsConfirmed:true})});
 return {portable,artifact,proof,cap:parent?makeCreationChainCapsule(proof,artifact,[{proof:parent.proof,artifact:parent.artifact}]):makeCreationCapsule(proof,artifact)};
}
export function fixtures(){
 const a=creation('a'),b=creation('b',a),c=creation('c'),caps=[b.cap,c.cap],id=i=>(i+1).toString(16).padStart(32,'0');
 const recipe=createPortableBoard({format:'paradise.layout.v3',title:'Freenet fixture board',description:'Independent signed authors',author:'Arrangement fixture',license:'CC0-1.0',rightsConfirmed:true,provenance:{kind:'unsigned-local-claim',parents:[]},widgets:caps.map((c,i)=>({id:id(i),size:'compact',rect:{x:50+i*300,y:50,w:250,h:250},digest:c.widgetDigest,widget:c.portable.recipe.widget}))});
 const origins=caps.map((c,i)=>({slotId:id(i),capsule:c.bytes})),base=makeBoardProof(recipe.bytes,origins);
 const publish=v=>makeSignedBoardPublication(signEnvelope(key().privateKey,'publish.creation',{postType:'publish',descriptor:inspectCreation({kind:'board',bytes:v.bytes,title:v.board.recipe.title,description:v.board.recipe.description,filename:'board.json',previous:v.signedSource?.creationId??null,license:'CC0-1.0',rightsConfirmed:true})}),v.bytes);
 const prior=publish(base),child=structuredClone(base.board.recipe);child.widgets[0].rect.x=75;
 const remix=makeSignedBoardRemix(prior.bytes,makeBoardProof(createPortableBoard(child).bytes,origins).bytes,[]);return {creation:b.cap,board:publish(remix)};
}
export function capsuleParams(raw,sender,recipient){
 const c=inspectPeerCapsule(raw),session=randomBytes(16),a=pub(sender),b=pub(recipient),size=Buffer.alloc(4);size.writeUInt32BE(c.size);
 check(!a.equals(b)&&c.publisher!==actorId(a.toString('hex'))&&c.publisher!==actorId(b.toString('hex')),'independent transport/creator keys required');
 const descriptor={session:[...session],sender:[...a],recipient:[...b],kind:c.kind,creation_id:[...Buffer.from(c.creationId,'hex')],publisher:[...Buffer.from(c.publisher,'hex')],digest:[...Buffer.from(c.digest,'hex')],size:c.size,rights_confirmed:true};
 const signed=Buffer.concat([Buffer.from('paradise-freenet-capsule-v1\0'),session,a,b,Buffer.from([c.kind==='signed-board'?2:1]),Buffer.from(c.creationId,'hex'),Buffer.from(c.publisher,'hex'),Buffer.from(c.digest,'hex'),size,Buffer.from([1])]);
 const offer=sign(null,Buffer.concat([Buffer.from('offer\0'),signed]),sender.privateKey),accept=sign(null,Buffer.concat([Buffer.from('accept\0'),signed,offer]),recipient.privateKey);
 return {descriptor,offer_signature:[...offer],accept_signature:[...accept]};
}
async function privateDirectory(root){check(isAbsolute(root)&&await realpath(root)===root);const s=await lstat(root);check(s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o777)===0o700);}
async function prepare(root){
 await privateDirectory(root);const a=key(),b=key(),f=fixtures();
 for(const [name,cap] of Object.entries(f)){
  const path=join(root,name);await mkdir(path,{mode:0o700});const c=inspectPeerCapsule(cap.bytes),params=capsuleParams(cap.bytes,a,b);
  const expected={kind:c.kind,creationId:c.creationId,publisher:c.publisher,digest:c.digest,size:c.size,sender:actorId(pub(a).toString('hex')),recipient:actorId(pub(b).toString('hex'))};
  await writeFile(join(path,'capsule.json'),c.bytes,{mode:0o600,flag:'wx'});await writeFile(join(path,'params.json'),JSON.stringify(params),{mode:0o600,flag:'wx'});await writeFile(join(path,'expected.json'),JSON.stringify(expected),{mode:0o600,flag:'wx'});
 }
}
async function verify(file,expectedPath){
 check(isAbsolute(file)&&await realpath(file)===file&&isAbsolute(expectedPath)&&await realpath(expectedPath)===expectedPath);const s=await lstat(file);check(s.isFile()&&s.size>0&&s.size<=65536);
 const es=await lstat(expectedPath);check(es.isFile()&&es.size>0&&es.size<=4096);const raw=await readFile(file),e=JSON.parse(await readFile(expectedPath,'utf8')),c=inspectPeerCapsule(raw);
 check(['kind','creationId','publisher','digest','size'].every(k=>c[k]===e[k])&&H.test(e.sender)&&H.test(e.recipient)&&e.sender!==e.recipient&&e.publisher!==e.sender&&e.publisher!==e.recipient);
 let detail;if(c.kind==='signed-board'){const v=inspectBoardProof(raw);detail={arrangements:signedArrangementHistory(v).length,origins:v.placements.length,nodes:v.proofCount,firstX:v.board.recipe.widgets[0].rect.x};check(detail.arrangements===2&&detail.origins===2&&detail.nodes===3&&detail.firstX===75);}else {detail={ancestorCount:inspectCreationCapsule(raw).ancestry?.length??0};check(detail.ancestorCount===1);}
 return {...e,...detail,signatureVerified:true,verifiedPersonhood:false,retained:false,placed:false,executed:false};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const [op,...args]=process.argv.slice(2);try{if(op==='prepare'&&args.length===1)await prepare(args[0]);else if(op==='verify'&&args.length===2)console.log(JSON.stringify(await verify(...args)));else throw Error('invalid fixture command');}catch(e){console.error(e.message);process.exitCode=1;}}
