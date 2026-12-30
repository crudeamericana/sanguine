import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,chmod,rm,realpath,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';

const script=fileURLToPath(new URL('./native-local-bridge.mjs',import.meta.url));
const pass='synthetic local shutdown fixture only';
async function launch(root){
 const child=spawn(process.execPath,[script,root],{stdio:['pipe','pipe','ignore'],env:{PATH:process.env.PATH}});
 child.stdin.on('error',()=>{});
 const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
 const exited=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));
 const timer=setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL')},10000);
 exited.then(()=>clearTimeout(timer));
 const command=async value=>{child.stdin.write(JSON.stringify(value)+'\n');const row=await lines.next();assert.equal(row.done,false);return JSON.parse(row.value)};
 return {child,exited,command};
}
async function approve(command,action){
 const p=await command({command:'prepare',action});assert.equal(p.ok,true,p.text);
 const c=await command({command:'confirm',token:p.token,digest:p.digest,approved:true});assert.equal(c.ok,true,c.text);return c;
}
for(const mode of ['EOF','SIGTERM']){
 test('unlocked real private social child '+mode+' releases only its own vault/state leases and preserves signed data',async()=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'paradise-social-close-')));await chmod(root,0o700);
  const locks=[join(root,'vault','vault.lock'),join(root,'social-state','private-state.lock')];
  let first,second;
  try{
   first=await launch(root);
   assert.equal((await first.command({command:'unlock',passphrase:pass,create:true,approved:true})).ok,true);
   const reg=await approve(first.command,{command:'register',type:'paradise-human'}),actor=reg.data.identities[0].id;
   assert.equal((await first.command({command:'select',actor,approved:true})).ok,true);
   await approve(first.command,{command:'post',text:'Synthetic shutdown proof'});
   for(const lock of locks)assert.ok((await lstat(lock)).isFile(),'live lease exists before shutdown');
   if(mode==='EOF')first.child.stdin.end();else assert.equal(first.child.kill('SIGTERM'),true);
   assert.deepEqual(await first.exited,{code:0,signal:null});
   for(const lock of locks)await assert.rejects(lstat(lock),{code:'ENOENT'});
   second=await launch(root);
   assert.equal((await second.command({command:'unlock',passphrase:pass,create:false,approved:true})).ok,true);
   assert.equal((await second.command({command:'select',actor,approved:true})).ok,true);
   assert.match(JSON.stringify(await second.command({command:'feed'})),/Synthetic shutdown proof/);
   second.child.stdin.end();assert.deepEqual(await second.exited,{code:0,signal:null});
   for(const lock of locks)await assert.rejects(lstat(lock),{code:'ENOENT'});
  }finally{
   for(const p of [first,second])if(p){
    if(p.child.exitCode===null&&p.child.signalCode===null){p.child.stdin.end();p.child.kill('SIGTERM');await p.exited}
   }
   await rm(root,{recursive:true,force:true});
  }
 });
}
test('native normal social close is serialized EOF before bounded launcher signal fallback',()=>{
 const social=readFileSync(new URL('../../native/macos/social-local.swift',import.meta.url),'utf8');
 const launcher=readFileSync(new URL('../../native/macos/launcher.swift',import.meta.url),'utf8');
 const closing=social.slice(social.indexOf('func close(){\n        guard markStopping'),social.indexOf('// Selected input'));
 assert.match(closing,/worker\.async\{/);
 assert.match(closing,/input\.fileHandleForWriting\.close\(\)/);
 assert.doesNotMatch(closing,/stopProcess\(\)|\.terminate\(\)/);
 assert.match(launcher,/while panel\.bridge\.isRunning && Date\(\)<deadline/);
});
