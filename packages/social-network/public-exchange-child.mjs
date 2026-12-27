// Synthetic explicit offline exchange; no network listeners or credentials.
import {createFixtureAccounts,createSocialFixture} from './fixture.mjs';
import {exportPublicSnapshot,createPublicSnapshotIndex} from './public-snapshot.mjs';
process.once('message',async msg=>{
 try{
 if(msg.kind==='send'){
  const accounts=createFixtureAccounts(),f=await createSocialFixture({accounts}),a=f.first,b=f.second;
  await f.action(a,{kind:'post',text:'Explicitly shared synthetic note'});const postId=f.view(a).feed.items[0].id;
  await f.action(b,{kind:'post',text:'Other author not selected'});
  await f.action(a,{kind:'room-create',title:'Private room not disclosed'});
  const room=f.view(a).rooms[0].id;await f.action(a,{kind:'room-message',room,text:'Private room marker not disclosed'});
  await f.action(a,{kind:'prepare',title:'Unpublished draft marker',text:'Private draft content marker',share:true});
  await f.action(a,{kind:'prepare',title:'Published synthetic release',text:'Only approved public release',share:true});
  const repo=f.view(a).repos.find(x=>x.title==='Published synthetic release').repo;
  const review=f.repository(b,repo).composer;await f.action(b,{kind:'review',repo,approved:true,approvalDigest:review.approvalDigest});
  await f.action(a,{kind:'publish',repo,approved:true,approvalDigest:review.approvalDigest});const releaseId=f.repository(a,repo).state.release;
  const snapshot=exportPublicSnapshot({graph:f.graph,privateKey:accounts[0].privateKey,releaseId,postIds:[postId],approved:true,rightsConfirmed:true});
  process.send({ok:true,snapshot,releaseId,postId},()=>process.disconnect());
 }else if(msg.kind==='receive'){
  const index=createPublicSnapshotIndex(),first=index.receive(msg.snapshot),duplicate=index.receive(msg.snapshot);
  process.send({ok:true,first,duplicate,release:index.release(msg.releaseId),posts:index.posts(),counts:index.counts()},()=>process.disconnect());
 }else throw Error('unknown fixture role');
 }catch(e){process.send({ok:false,error:String(e.message).slice(0,180)},()=>process.disconnect());process.exitCode=1}
});
