// Explicit local-only handoff of one fully verified release. No upload or network.
import {constants} from 'node:fs';
import {lstat,mkdtemp,open,realpath,link,unlink,rmdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';

const MAX_BYTES=512*1024*1024;
const SHA=/^[a-f0-9]{64}$/;
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
async function ownedDirectory(dir){
 if(typeof dir!=='string'||!isAbsolute(dir)||await realpath(dir)!==dir)throw Error('Canonical private handoff directory required');
 const st=await lstat(dir);
 if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o777)!==0o700)throw Error('Owner-only handoff directory required');
 return st;
}
export async function preflightHandoff(dir){
 const owner=await ownedDirectory(dir);
 const target=join(dir,'Paradise.dmg');
 // Fail closed for existing output, including dangling symlinks; final link also
 // provides atomic no-overwrite semantics if another process wins the race.
 try{await lstat(target);throw Error('Handoff output already exists')}catch(e){if(e.code!=='ENOENT')throw e}
 return {owner,target};
}
export async function retainPackage(source,dir,expected){
 if(!SHA.test(expected))throw Error('Expected exact verified package digest');
 const {owner,target}=await preflightHandoff(dir);
 const input=await open(source,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 let stage,part,output;
 try{
  const st=await input.stat();
  if(!st.isFile()||st.uid!==process.getuid()||st.size<1||st.size>MAX_BYTES)throw Error('Invalid verified package source');
  stage=await mkdtemp(join(dir,'.paradise-handoff-'));
  part=join(stage,'package');
  output=await open(part,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  const hash=createHash('sha256');
  let total=0;
  for await(const chunk of input.createReadStream({autoClose:false})){
   total+=chunk.length;if(total>MAX_BYTES)throw Error('Verified package exceeds handoff bound');
   hash.update(chunk);let written=0;
   while(written<chunk.length){const n=await output.write(chunk,written,chunk.length-written);if(n.bytesWritten<=0)throw Error('Short handoff write');written+=n.bytesWritten}
  }
  if(total!==st.size||hash.digest('hex')!==expected)throw Error('Verified package bytes changed');
  await output.chmod(0o600);await output.sync();await output.close();output=undefined;
  if(!same(owner,await ownedDirectory(dir)))throw Error('Handoff directory changed');
  await link(part,target);
  return {bytes:total,sha256:expected};
 }finally{
  await input.close().catch(()=>{});
  if(output)await output.close().catch(()=>{});
  if(part)await unlink(part).catch(()=>{});
  if(stage)await rmdir(stage).catch(()=>{});
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{if(process.argv.length!==5)throw Error('Invalid arguments');const result=await retainPackage(...process.argv.slice(2));console.log(JSON.stringify(result))}
 catch{console.error('Private package handoff refused; verified package was not exported.');process.exitCode=1}
}
