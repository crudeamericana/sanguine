// QA-only synthetic fixture: independent Python client reads the actual local service.
// Never included in the installed application; no user account, key or network.
import {mkdtemp,realpath,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {canonical} from '../../packages/social-network/core.mjs';
import {createNativeLocalService} from '../../packages/social-network/native-local-bridge.mjs';
const root=await realpath(await mkdtemp(join(tmpdir(),'paradise-protocol-fixture-')));
const service=await createNativeLocalService(root);
const call=async x=>{const r=await service.perform(x);if(!r.ok)throw Error('synthetic fixture failed');return r};
try{
 await call({command:'unlock',passphrase:'synthetic fixture passphrase',create:true,approved:true});
 let r=await call({command:'prepare',action:{command:'register',type:'external-human'}});await call({command:'confirm',token:r.token,digest:r.digest,approved:true});
 const p=join(root,'fixture.txt');await writeFile(p,'reviewed synthetic payload',{mode:0o600});
 r=await call({command:'prepare',action:{command:'creation-publish',path:p,title:'Fixture creation',description:'Synthetic reviewed creation',filename:'fixture.txt',version:'1.0.0',kind:'file',postType:'publish',previous:null,license:'CC0-1.0',rightsConfirmed:true}});
 await call({command:'confirm',token:r.token,digest:r.digest,approved:true});
 for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  if(Buffer.byteLength(line)>65536)break;try{const o=JSON.parse(line);if(canonical(o)!==line)throw Error('Noncanonical frame');const out=await service.perform(o);process.stdout.write(JSON.stringify(out)+'\n')}catch{process.stdout.write(JSON.stringify({ok:false,text:'Invalid fixture protocol frame'})+'\n')}
 }
}finally{await service.close();await rm(root,{recursive:true,force:true})}
