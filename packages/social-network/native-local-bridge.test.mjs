import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,chmod,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {createNativeLocalService,boundedLocalLines} from './native-local-bridge.mjs';
const pass='synthetic test workspace passphrase only',recoveryPass='synthetic separate backup passphrase';
async function approve(service,action){const p=await service.perform({command:'prepare',action});assert.equal(p.ok,true,p.text);return service.perform({command:'confirm',token:p.token,digest:p.digest,approved:true})}
test('actual local user-owned vault, explicit key, user-created content and portable native bridge reopen',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'paradise-native-local-')));await chmod(root,0o700);let service;
 try{
  service=await createNativeLocalService(root);assert.equal((await service.perform({command:'status'})).unlocked,false);
  assert.equal((await service.perform({command:'feed'})).ok,false);
  assert.equal((await service.perform({command:'unlock',passphrase:pass,create:true,approved:true})).ok,true);
  const empty=await service.perform({command:'status'});assert.equal(empty.data.identities.length,0);
  const r=await approve(service,{command:'register',type:'paradise-human'});assert.equal(r.ok,true,r.text);const id=r.data.identities[0].id;
  assert.equal((await service.perform({command:'select',actor:id,approved:true})).ok,true);
  assert.equal((await approve(service,{command:'post',text:'User-entered local note'})).ok,true);
  assert.equal((await approve(service,{command:'repo-create',title:'My local repository',text:'User-created working repository'})).ok,true);
  assert.equal((await approve(service,{command:'create-local-widget',id:'my-local-widget',version:'1.0.0',title:'My widget',text:'My explicit declaration'})).ok,true);
  assert.equal((await approve(service,{command:'room-create',title:'My local room'})).ok,true);
  const prefs=await service.perform({command:'recognition'});assert.equal(prefs.ok,true);
  const backup=await service.perform({command:'backup',passphrase:recoveryPass,approved:true});assert.equal(backup.ok,true);assert.ok(typeof backup.recovery==='string');assert.ok(!JSON.stringify(backup).includes(pass));
  await service.close();service=await createNativeLocalService(root);
  assert.equal((await service.perform({command:'unlock',passphrase:'incorrect local passphrase',create:false,approved:true})).ok,false);
  assert.equal((await service.perform({command:'unlock',passphrase:pass,create:false,approved:true})).ok,true);
  assert.equal((await service.perform({command:'select',actor:id,approved:true})).ok,true);
  const feed=await service.perform({command:'feed'});assert.ok(JSON.stringify(feed).includes('User-entered local note'));
  const widgets=await service.perform({command:'local-widgets'});assert.ok(JSON.stringify(widgets).includes('my-local-widget'));
  assert.ok(JSON.stringify(await service.perform({command:'rooms'})).includes('My local room'));
  assert.equal((await service.perform({command:'recover',recovery:backup.recovery,passphrase:recoveryPass,newPassphrase:pass,approved:true})).ok,false);
  await service.close();service=null;
  const newRoot=await realpath(await mkdtemp(join(tmpdir(),'paradise-native-recovery-')));await chmod(newRoot,0o700);
  let recovered;try{recovered=await createNativeLocalService(newRoot);assert.equal((await recovered.perform({command:'recover',recovery:backup.recovery,passphrase:recoveryPass,newPassphrase:pass,approved:true})).ok,true);const account=await recovered.perform({command:'status'});assert.equal(account.data.identities[0].id,id);assert.equal(account.data.identities[0].registered,false)}finally{await recovered?.close();await rm(newRoot,{recursive:true,force:true})}
 }finally{await service?.close();await rm(root,{recursive:true,force:true})}
});
test('native private stdio child: bounded unlock/lock protocol with no generated fixture identities',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'paradise-stdio-')));await chmod(root,0o700);
 const child=spawn(process.execPath,[fileURLToPath(new URL('./native-local-bridge.mjs',import.meta.url)),root],{stdio:['pipe','pipe','ignore'],env:{PATH:process.env.PATH}});
 const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
 const command=async input=>{child.stdin.write(JSON.stringify(input)+'\n');const l=await lines.next();assert.ok(!l.done);return JSON.parse(l.value)};
 try{assert.equal((await command({command:'status'})).unlocked,false);assert.equal((await command({command:'unlock',passphrase:pass,create:true,approved:true})).ok,true);assert.deepEqual((await command({command:'status'})).data.identities,[]);const childService={perform:command};const reg=await approve(childService,{command:'register',type:'external-human'});assert.equal(reg.ok,true);const id=reg.data.identities[0].id;assert.equal((await command({command:'select',actor:id,approved:true})).ok,true);assert.equal((await approve(childService,{command:'post',text:'User-entered private-pipe test note'})).ok,true);assert.equal((await approve(childService,{command:'create-local-widget',id:'pipe-widget',version:'1.0.0',title:'Pipe widget',text:'User entered content'})).ok,true);assert.ok(JSON.stringify(await command({command:'feed'})).includes('User-entered private-pipe test note'));const art={title:'Pipe profile',signature:'ASCII <3',accent:'#8C1D2C',background:'#151215',layout:'classic',strokes:[{color:'#FFFFFF',width:3,points:[{x:0,y:0},{x:1000,y:1000}]}],reducedMotion:true};const saved=await approve(childService,{command:'living-profile-save',previous:null,visibility:'private',license:'private',origin:null,design:art});assert.ok(saved.ok);assert.deepEqual((await command({command:'living-profile'})).data.design,art);assert.equal((await command({command:'lock'})).unlocked,false);assert.equal((await command({command:'unlock',passphrase:pass,create:false,approved:true})).ok,true);assert.equal((await command({command:'select',actor:id,approved:true})).ok,true);assert.ok(JSON.stringify(await command({command:'local-widgets'})).includes('pipe-widget'));assert.deepEqual((await command({command:'living-profile'})).data.design,art);assert.equal((await command({command:'lock'})).unlocked,false)}
 finally{const exit=new Promise(r=>child.once('exit',r));child.stdin.end();await exit;await rm(root,{recursive:true,force:true})}
});

test('binary local framing rejects incomplete, oversized, invalid UTF8 and coalesced/split frames before dispatch',async()=>{
 const read=async chunks=>{const out=[];for await(const row of boundedLocalLines(chunks,32))out.push(row);return out};
 const utf8=Buffer.from('{"x":"❤"}\n{}\n');assert.deepEqual(await read([utf8.subarray(0,7),utf8.subarray(7,8),utf8.subarray(8)]),['{"x":"❤"}','{}']);
 await assert.rejects(read([Buffer.alloc(20,65),Buffer.alloc(13,65)]),/too large/);await assert.rejects(read([Buffer.from('{}')]),/Incomplete/);await assert.rejects(read([Buffer.from([123,255,125,10])]),/utf-8/i);
});

test('actual private stdio child rejects a selected FIFO and closes on oversized unterminated frame without waiting for EOF',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'paradise-frame-qa-')));await chmod(root,0o700);t.after(()=>rm(root,{recursive:true,force:true}));
 const child=spawn(process.execPath,[fileURLToPath(new URL('./native-local-bridge.mjs',import.meta.url)),root],{stdio:['pipe','pipe','ignore'],env:{PATH:process.env.PATH}});child.stdin.on('error',()=>{});
 const exit=new Promise(r=>child.once('exit',(code,signal)=>r({code,signal}))),timer=setTimeout(()=>child.kill('SIGKILL'),5000);
 const lines=createInterface({input:child.stdout})[Symbol.asyncIterator](),command=async input=>{child.stdin.write(JSON.stringify(input)+'\n');const l=await lines.next();assert.equal(l.done,false);return JSON.parse(l.value)};
 try{assert.equal((await command({command:'unlock',passphrase:pass,create:true,approved:true})).ok,true);const registered=await approve({perform:command},{command:'register',type:'external-human'});assert.equal(registered.ok,true);const fifo=join(root,'selected-fifo');execFileSync('mkfifo',[fifo]);assert.equal((await command({command:'prepare',action:{command:'creation-publish',path:fifo,title:'Fixture',description:'Synthetic',filename:'test.txt',version:'1.0.0',kind:'file',postType:'publish',previous:null,license:'CC0-1.0',rightsConfirmed:true}})).ok,false);assert.equal((await command({command:'status'})).unlocked,true);
  child.stdin.write(Buffer.alloc(512*1024+1,65));const result=await exit;assert.deepEqual(result,{code:1,signal:null});
 }finally{clearTimeout(timer);child.kill();await exit;child.stdin.destroy()}
});
