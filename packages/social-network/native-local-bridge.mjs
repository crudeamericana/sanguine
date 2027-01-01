// Trusted native product process. No listeners, fixtures, ambient identities or model bundles.
// The only credential transport is the private parent-child stdin pipe.
import {openVault,recoverVault} from './vault.mjs';
import {openPrivateState} from './private-state.mjs';
import {createLocalSocialHost} from './local-social-host.mjs';
import {createReviewSessionHost} from './review-session-host.mjs';
import {createCreationStore} from './creation-artifact.mjs';
import {canonical} from './core.mjs';
import {createProtocolEndpoint} from './protocol-endpoint.mjs';
import {AppStore} from '../app-framework/store.mjs';
import {lstat,realpath,mkdir} from 'node:fs/promises';
import {join,isAbsolute,dirname,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
const LIMIT=512*1024;
// Byte-bounded framing before UTF-8 decode. EOF without LF and oversized
// unterminated frames are rejected, rather than accumulated by readline.
export async function* boundedLocalLines(input,limit=LIMIT){
 if(!Number.isSafeInteger(limit)||limit<1||limit>LIMIT)throw Error('Invalid local frame limit');
 let scratch,length=0;const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
 for await(const chunk of input){
  if(!Buffer.isBuffer(chunk))throw Error('Binary local input required');
  let from=0;
  while(from<chunk.length){
   const newline=chunk.indexOf(10,from),end=newline===-1?chunk.length:newline;
   const n=end-from;if(length+n>limit)throw Error('Local frame too large');
   if(newline===-1||length){
    scratch??=Buffer.alloc(limit);
    chunk.copy(scratch,length,from,end);length+=n;
    if(newline===-1)break;
    const line=decoder.decode(scratch.subarray(0,length));scratch.fill(0,0,length);length=0;yield line;
   }else yield decoder.decode(chunk.subarray(from,end));
   from=end+1;
  }
 }
 if(length)throw Error('Incomplete local frame');
}

const ok=(text,data={})=>({ok:true,text,...data});
function exact(o,fields){if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).length!==fields.length||!fields.every(k=>Object.hasOwn(o,k)))throw Error('Unexpected local request')}
function secret(s){if(typeof s!=='string'||Buffer.byteLength(s)<16||Buffer.byteLength(s)>1024)throw Error('Use a passphrase of at least 16 UTF-8 bytes');return Buffer.from(s,'utf8')}
async function privateRoot(root){if(typeof root!=='string'||!isAbsolute(root)||await realpath(root)!==root)throw Error('Local private root required');const s=await lstat(root);if(!s.isDirectory()||s.isSymbolicLink()||(s.mode&0o777)!==0o700||s.uid!==process.getuid())throw Error('Local owner-only root required');return root}
async function ensureChild(root,name){const p=join(root,name);try{await mkdir(p,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}return privateRoot(p)}
export async function resolveWorkspaceAppStore(root,sharedRoot=null){
 await privateRoot(root);
 if(sharedRoot===null)return ensureChild(root,'app-store');
 if(sharedRoot!==join(dirname(root),'app-store'))throw Error('Only the owner workspace store is allowed');
 await privateRoot(sharedRoot);
 // Previous candidate stores remain intact. Never silently shadow or merge a
 // nonempty store: owner must review and reconcile exact packages separately.
 try{
  const previous=await privateRoot(join(root,'app-store'));
  if(new AppStore(previous).list().length)throw Error('Existing separate widget store requires reviewed reconciliation');
 }catch(e){if(e.code!=='ENOENT')throw e}
 return sharedRoot;
}
export async function createNativeLocalService(root,sharedRoot=null){
 await privateRoot(root);const appRoot=await resolveWorkspaceAppStore(root,sharedRoot),vaultRoot=await ensureChild(root,'vault'),stateRoot=await ensureChild(root,'social-state'),creationRoot=await ensureChild(root,'creations'),exportRoot=await ensureChild(root,'creation-exports');
 let vault=null,privateState=null,host=null,endpoint=null,queue=Promise.resolve();
 async function lock(){try{await host?.close?.()}finally{host=null;endpoint=null;try{await privateState?.close()}finally{privateState=null;await vault?.close();vault=null}}}
 async function unlock(passphrase,create){
  if(host)throw Error('Lock the current workspace first');
  let key,pass;try{pass=secret(passphrase);vault=await openVault({root:vaultRoot,passphrase:pass,create});key=vault.stateKey();privateState=await openPrivateState({root:stateRoot,key});host=createReviewSessionHost({vault,host:await createLocalSocialHost({vault,privateState,appStore:new AppStore(appRoot),creationStore:createCreationStore(creationRoot),exportRoot,canvasExportRoot:sharedRoot!==null&&basename(root)==='local-social'?join(dirname(root),'phase3-tools'):null})});endpoint=createProtocolEndpoint({host,authorizedScopes:['community.read']});return ok('Local workspace unlocked. No external account or verified personhood.',{unlocked:true})}
  catch(e){await lock().catch(()=>{});throw Error('Unable to open local workspace. Check passphrase and private storage.')}
  finally{key?.fill(0);pass?.fill(0)}
 }
 async function command(input){
  if(input?.kind==='protocol-hello'||input?.format==='paradise.local.v1'){if(!endpoint)throw Error('Unlock and select local identity first');return endpoint.perform(input)}
  if(!input||typeof input.command!=='string')throw Error('Local command required');
  switch(input.command){
   case 'status':exact(input,['command']);return host?{...await host.perform(input),unlocked:true}:ok('Local workspace locked',{unlocked:false});
   case 'unlock':exact(input,['command','passphrase','create','approved']);if(input.approved!==true||typeof input.create!=='boolean')throw Error('Explicit local unlock approval required');return unlock(input.passphrase,input.create);
   case 'lock':exact(input,['command']);await lock();return ok('Local workspace locked',{unlocked:false});
   case 'backup':{exact(input,['command','passphrase','approved']);if(!host||input.approved!==true)throw Error('Unlock and explicitly approve encrypted backup');const pass=secret(input.passphrase);let bytes;try{bytes=await vault.exportRecovery({passphrase:pass,approved:true})}finally{pass.fill(0)}const data=Buffer.from(bytes);if(data.length<1||data.length>LIMIT/2)throw Error('Encrypted backup exceeds local limit');return ok('Encrypted identity recovery package ready. Private workspace data is not included.',{recovery:data.toString('base64')})}
   case 'recover':{exact(input,['command','recovery','passphrase','newPassphrase','approved']);if(host||input.approved!==true||typeof input.recovery!=='string'||input.recovery.length>LIMIT/2)throw Error('Explicit empty-vault recovery required');const bytes=Buffer.from(input.recovery,'base64');if(bytes.toString('base64')!==input.recovery)throw Error('Invalid recovery package');const old=secret(input.passphrase),next=secret(input.newPassphrase);try{const recovered=await recoverVault({root:vaultRoot,recovery:bytes,passphrase:old,newPassphrase:next,approved:true});await recovered.close();return unlock(input.newPassphrase,false)}catch{throw Error('Recovery refused. Existing vaults are never overwritten.')}finally{old.fill(0);next.fill(0)}}
   default:if(!host)throw Error('Unlock local workspace first');return await host.perform(input);
  }
 }
 function perform(input){const work=queue.then(async()=>{try{return await command(input)}catch(e){return {ok:false,text:String(e.message).slice(0,400)}}});queue=work.catch(()=>{});return work}
 return Object.freeze({perform,close:async()=>{await queue;await lock()}});
}
async function main(){
 const root=process.argv[2];
 if(![3,4].includes(process.argv.length))throw Error('Trusted local root required');
 const service=await createNativeLocalService(root,process.argv[3]??null);
 // Stop accepting new frames on shell shutdown, but let the already accepted
 // command and the exact private service queue finish. SIGTERM is not a
 // permission to abandon a vault/private-state lease or unlink a foreign lock.
 let stopping=false;
 const stop=()=>{if(stopping)return;stopping=true;process.stdin.destroy()};
 process.on('SIGTERM',stop);process.on('SIGINT',stop);
 // A closed parent response pipe is also a shutdown, not a reason to exit
 // before the private service closes. Other output failures retain failure.
 process.stdout.on('error',error=>{if(error.code!=='EPIPE')process.exitCode=1;stop()});
 try{
  for await(const line of boundedLocalLines(process.stdin)){
   if(stopping)break;
   let reply;
   try{
    const input=JSON.parse(line);
    if((input?.kind==='protocol-hello'||input?.format==='paradise.local.v1')&&canonical(input)!==line)throw Error('Noncanonical protocol frame');
    reply=await service.perform(input);
    if(Buffer.byteLength(JSON.stringify(reply))>LIMIT)reply={ok:false,text:'Local response too large'}
   }catch{reply={ok:false,text:'Invalid local request'}}
   if(stopping)break;
   process.stdout.write(JSON.stringify(reply)+'\n');
  }
 }catch(error){if(!stopping)throw error}
 finally{
  try{await service.close()}finally{process.removeListener('SIGTERM',stop);process.removeListener('SIGINT',stop)}
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{process.exitCode=1});
