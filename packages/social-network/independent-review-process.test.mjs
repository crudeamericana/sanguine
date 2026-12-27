import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,chmod,rm,realpath,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
const pass='independent synthetic local vault passphrase only';
function child(root){
 const p=spawn(process.execPath,[fileURLToPath(new URL('./native-local-bridge.mjs',import.meta.url)),root],{stdio:['pipe','pipe','ignore'],env:{PATH:process.env.PATH}});
 const lines=createInterface({input:p.stdout})[Symbol.asyncIterator]();
 const perform=async x=>{p.stdin.write(JSON.stringify(x)+'\n');const l=await lines.next();assert.ok(!l.done,'local child exited');return JSON.parse(l.value)};
 const close=async()=>{const exit=new Promise(r=>p.once('exit',r));p.stdin.end();await exit};
 return{perform,close}
}
async function okay(c,x){const r=await c.perform(x);assert.equal(r.ok,true,r.text);return r}
async function approve(c,action){const p=await okay(c,{command:'prepare',action});return okay(c,{command:'confirm',token:p.token,digest:p.digest,approved:true})}
test('two actual independent local vault processes encrypt selected review request/response and owner deliberately publishes',async()=>{
 const aroot=await realpath(await mkdtemp(join(tmpdir(),'paradise-owner-'))),broot=await realpath(await mkdtemp(join(tmpdir(),'paradise-reviewer-')));await chmod(aroot,0o700);await chmod(broot,0o700);const handoff=await realpath(await mkdtemp(join(tmpdir(),'paradise-review-files-')));await chmod(handoff,0o700);
 let a=child(aroot),b=child(broot);
 try{
  for(const c of [a,b]){await okay(c,{command:'unlock',passphrase:pass,create:true,approved:true});assert.deepEqual((await okay(c,{command:'status'})).data.identities,[])}
  const ar=await approve(a,{command:'register',type:'paradise-human'}),br=await approve(b,{command:'register',type:'external-human'}),owner=ar.data.identities[0].id,reviewer=br.data.identities[0].id;
  assert.notEqual(owner,reviewer);await okay(a,{command:'select',actor:owner,approved:true});await okay(b,{command:'select',actor:reviewer,approved:true});
  const ac=(await approve(a,{command:'registration-export'})).data.registration,bc=(await approve(b,{command:'registration-export'})).data.registration;
  await approve(a,{command:'registration-import',registration:bc,expectedActor:reviewer});await approve(b,{command:'registration-import',registration:ac,expectedActor:owner});
  const repo=(await approve(a,{command:'repo-create',title:'Independent local repository',text:'User-owned working project'})).data.id;
  const draft=(await approve(a,{command:'repo-draft-local',repo,reviewer,id:'reviewed-local-widget',version:'1.0.0',title:'Reviewed local widget',text:'Private review sentinel — owner selected',description:'A literal local creation',license:'MIT',licenseText:'MIT License synthetic original fixture notice',attribution:'Local author test',visibility:'public',share:true,licenseReviewed:true})).data.id;
  assert.equal((await okay(a,{command:'feed'})).data.items.length,0);
  const offer=(await approve(a,{command:'review-request-export',repo,draft,reviewer,expiresAt:Date.now()+120000})).data;
  assert.equal(offer.kind,'review.request');assert.ok(!JSON.stringify(offer).includes('Private review sentinel'));
  const s=(await okay(b,{command:'review-channel-session',peer:owner,expiresAt:Date.now()+60000,approved:true})).data.session;
  const packet=(await okay(a,{command:'review-channel-seal',peer:reviewer,session:s,approvedDigest:offer.id,approved:true})).data;
  assert.ok(!JSON.stringify(packet).includes('Private review sentinel'));assert.ok(!Object.hasOwn(packet,'packet'));
  await okay(a,{command:'review-file-write',root:handoff,filename:'request.json',approvedDigest:packet.digest,approved:true});
  assert.ok(!(await readFile(join(handoff,'request.json'),'utf8')).includes('Private review sentinel'));
  const inspected=(await okay(b,{command:'review-file-read',root:handoff,filename:'request.json',approved:true})).data;assert.equal(inspected.digest,packet.digest);
  assert.equal((await b.perform({command:'review-channel-open',approvedDigest:'0'.repeat(64),approved:true})).ok,false);
  await okay(b,{command:'review-channel-open',approvedDigest:inspected.digest,approved:true});
  const review=(await okay(b,{command:'review-request-inspect'})).data;
  assert.equal(review.composer.repo,repo);assert.equal(review.composer.draft,draft);assert.ok(!Object.hasOwn(review.composer,'bundle'));
  const response=(await approve(b,{command:'review-request-approve',approvedDigest:review.composer.approvalDigest})).data;
  assert.equal(response.kind,'review.response');assert.ok(!Object.hasOwn(response,'response'));
  const back=(await okay(a,{command:'review-channel-session',peer:reviewer,expiresAt:Date.now()+60000,approved:true})).data.session;
  const sealed=(await okay(b,{command:'review-channel-seal',peer:owner,session:back,approvedDigest:response.id,approved:true})).data;
  await okay(b,{command:'review-file-write',root:handoff,filename:'response.json',approvedDigest:sealed.digest,approved:true});
  const returned=(await okay(a,{command:'review-file-read',root:handoff,filename:'response.json',approved:true})).data;assert.equal(returned.digest,sealed.digest);
  await okay(a,{command:'review-channel-open',approvedDigest:returned.digest,approved:true});
  const imported=(await approve(a,{command:'review-response-import'})).data;assert.equal(imported.kind,'repo.review');
  assert.equal((await okay(a,{command:'feed'})).data.items.length,0);
  const release=(await approve(a,{command:'publish',repo,draft,review:imported.id,approvalDigest:review.composer.approvalDigest,visibility:'public',share:true})).data.releaseId;
  const feed=(await okay(a,{command:'feed'})).data.items;assert.equal(feed.length,1);assert.equal(feed[0].type,'publish');assert.equal(feed[0].release.id,release);
  await a.close();a=child(aroot);await okay(a,{command:'unlock',passphrase:pass,create:false,approved:true});await okay(a,{command:'select',actor:owner,approved:true});assert.equal((await okay(a,{command:'feed'})).data.items[0].release.id,release);
 }finally{await a?.close();await b?.close();await rm(aroot,{recursive:true,force:true});await rm(broot,{recursive:true,force:true});await rm(handoff,{recursive:true,force:true})}
});
