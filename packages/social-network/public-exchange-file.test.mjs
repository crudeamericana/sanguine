import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mkdtemp,realpath,chmod,rm,readFile,writeFile,symlink,link,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createFixtureAccounts,createSocialFixture} from './fixture.mjs';
import {exportPublicSnapshot,createPublicSnapshotIndex} from './public-snapshot.mjs';
import {prepareSnapshotFile,exportSnapshotFile,inspectSnapshotFile,importSnapshotFile} from './public-exchange-file.mjs';
async function synthetic(){
 const accounts=createFixtureAccounts(),f=await createSocialFixture({accounts}),a=f.first,b=f.second;
 await f.action(a,{kind:'post',text:'Chosen public offline note'});const postId=f.view(a).feed.items[0].id;
 await f.action(a,{kind:'room-create',title:'Private local room'});
 const room=f.view(a).rooms[0].id;await f.action(a,{kind:'room-message',room,text:'Never export this private content'});
 await f.action(a,{kind:'prepare',title:'Public offline release',text:'Synthetic artifact',share:true});
 const repo=f.view(a).repos.find(x=>x.title==='Public offline release').repo;
 const review=f.repository(b,repo).composer;await f.action(b,{kind:'review',repo,approved:true,approvalDigest:review.approvalDigest});
 await f.action(a,{kind:'publish',repo,approved:true,approvalDigest:review.approvalDigest});
 const releaseId=f.repository(a,repo).state.release;
 return exportPublicSnapshot({graph:f.graph,privateKey:accounts[0].privateKey,releaseId,postIds:[postId],approved:true,rightsConfirmed:true});
}
if(process.argv.includes('--snapshot-file-child')){
 process.once('message',async m=>{
  try{
   if(m.kind==='send'){
    const envelope=await synthetic(),p=prepareSnapshotFile(envelope);
    const result=await exportSnapshotFile({root:m.root,filename:m.filename,envelope,approvedDigest:p.digest,rightsConfirmed:true});
    process.send({ok:true,result},()=>process.disconnect());
   }else if(m.kind==='receive'){
    const p=await inspectSnapshotFile({root:m.root,filename:m.filename}),index=createPublicSnapshotIndex();
    assert.equal(p.digest,m.digest);
    const opts={root:m.root,filename:m.filename,approvedDigest:p.digest,index},first=await importSnapshotFile(opts),second=await importSnapshotFile(opts);
    process.send({ok:true,first,second,release:p.release,posts:p.posts,counts:index.counts()},()=>process.disconnect());
   }else throw Error('unknown fixture action');
  }catch(e){process.send({ok:false,error:e.message},()=>process.disconnect());process.exitCode=1}
 });
}else{
 function child(m){return new Promise((resolve,reject)=>{
  const p=fork(fileURLToPath(import.meta.url),['--snapshot-file-child'],{stdio:['ignore','ignore','ignore','ipc']});
  let value;const timer=setTimeout(()=>{p.kill();reject(Error('snapshot file child timeout'))},10000);
  p.once('message',v=>value=v);p.once('error',e=>{clearTimeout(timer);reject(e)});
  p.once('exit',code=>{clearTimeout(timer);code===0&&value?.ok?resolve(value):reject(Error(value?.error??'child failed'))});
  p.send(m);
 })}
 async function root(t){const p=await realpath(await mkdtemp(join(tmpdir(),'paradise-offline-')));await chmod(p,0o700);t.after(()=>rm(p,{recursive:true,force:true}));return p}
 test('separate processes export and import an explicit exact public snapshot file; fresh restart and replay',async t=>{
  const path=await root(t),filename='release.json';const sent=await child({kind:'send',root:path,filename});
  const raw=await readFile(join(path,filename),'utf8');assert.ok(!raw.includes('Never export this private content'));assert.ok(!raw.includes('room.message'));
  const received=await child({kind:'receive',root:path,filename,digest:sent.result.digest});
  assert.equal(received.first.duplicate,false);assert.equal(received.second.duplicate,true);
  assert.equal(received.release.release.title,'Public offline release');assert.equal(received.posts[0].text,'Chosen public offline note');
  assert.deepEqual(received.counts,{snapshots:1,releases:1,posts:1,scope:'offline-only'});
  const restarted=await child({kind:'receive',root:path,filename,digest:sent.result.digest});
  assert.deepEqual(restarted.release,received.release);assert.deepEqual(restarted.posts,received.posts);
 });
 test('file handoff denies invalid consent, traversal, overwrite, symlink/hardlink and tampered or noncanonical bytes',async t=>{
  const path=await root(t),envelope=await synthetic(),p=prepareSnapshotFile(envelope),filename='good.json';
  const opts={root:path,filename,envelope,approvedDigest:p.digest,rightsConfirmed:true};
  await assert.rejects(exportSnapshotFile({...opts,rightsConfirmed:false}));
  await assert.rejects(exportSnapshotFile({...opts,approvedDigest:'0'.repeat(64)}));
  await assert.rejects(exportSnapshotFile({...opts,filename:'../outside.json'}));
  await exportSnapshotFile(opts);await assert.rejects(exportSnapshotFile(opts));
  const file=join(path,filename),original=await readFile(file);
  const index=createPublicSnapshotIndex();
  await assert.rejects(importSnapshotFile({root:path,filename,approvedDigest:'0'.repeat(64),index}));
  assert.equal(index.counts().snapshots,0);
  await chmod(file,0o644);await assert.rejects(inspectSnapshotFile({root:path,filename}));await chmod(file,0o600);
  await symlink(file,join(path,'alias.json'));await assert.rejects(inspectSnapshotFile({root:path,filename:'alias.json'}));
  await link(file,join(path,'hard.json'));await assert.rejects(inspectSnapshotFile({root:path,filename}));
  const separate=join(path,'different.json');await writeFile(separate,Buffer.concat([original,Buffer.from('\n')]),{mode:0o600});
  await assert.rejects(inspectSnapshotFile({root:path,filename:'different.json'}));
  const changed=JSON.parse(original);changed.payload.card.title='tampered';await writeFile(separate,JSON.stringify(changed),{mode:0o600});
  await assert.rejects(importSnapshotFile({root:path,filename:'different.json',approvedDigest:p.digest,index}));
  assert.equal(index.counts().snapshots,0);assert.deepEqual(await readFile(file),original);
  const exposed=join(path,'exposed');await mkdir(exposed,{mode:0o755});await assert.rejects(exportSnapshotFile({...opts,root:exposed}));
 });
}
