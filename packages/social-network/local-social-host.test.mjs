import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,realpath} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {openVault} from './vault.mjs';
import {openPrivateState} from './private-state.mjs';
import {AppStore} from '../app-framework/store.mjs';
import {createLocalSocialHost} from './local-social-host.mjs';
const pass=()=>Buffer.from('synthetic-only test passphrase, not a real account');
async function fixture(root,create=true,now=Date.now){
 const vault=await openVault({root:path.join(root,'vault'),passphrase:pass(),create});
 const key=vault.stateKey();let privateState;
 try{privateState=await openPrivateState({root:path.join(root,'state'),key})}finally{key.fill(0)}
 const appStore=new AppStore(path.join(root,'widgets'));
 const host=createLocalSocialHost({vault,privateState,appStore,now});
 return {host,vault,privateState,appStore,async close(){await host.close();await privateState.close();await vault.close()}};
}
async function root(){const r=await realpath(await mkdtemp(path.join(tmpdir(),'paradise-host-test-')));await Promise.all(['vault','state','widgets'].map(n=>mkdir(path.join(r,n),{mode:0o700})));return r}
async function apply(host,action){const p=await host.perform({command:'prepare',action});assert.ok(p.ok,p.text);const c=await host.perform({command:'confirm',token:p.token,digest:p.digest,approved:true});assert.ok(c.ok,c.text);return c.data}
test('real vault and encrypted local graph restart; explicit actor, exact consent, own literal widget',async()=>{
 const dir=await root();let f;
 try{
  f=await fixture(dir);
  assert.deepEqual((await f.host.perform({command:'status'})).data.identities,[]);
  assert.equal((await f.host.perform({command:'post',text:'no approval'})).ok,false);
  const registered=await apply(f.host,{command:'register',type:'paradise-human'}),actor=registered.selected;
  assert.match(actor,/^[a-f0-9]{64}$/);
  assert.equal(registered.identities.length,1);
  assert.equal((await f.host.perform({command:'prepare',action:{command:'post',actor,text:'impersonation'}})).ok,false);
  const prepared=await f.host.perform({command:'prepare',action:{command:'post',text:'My local literal note'}});
  assert.equal(prepared.ok,true);assert.equal((await f.host.perform({command:'confirm',token:prepared.token,digest:'0'.repeat(64),approved:true})).ok,false);
  assert.equal((await f.host.perform({command:'confirm',token:prepared.token,digest:prepared.digest,approved:true})).ok,false);
  await apply(f.host,{command:'post',text:'My local literal note'});
  const repo=await apply(f.host,{command:'repo-create',title:'My own project',text:'Private working description, not a publication'});
  assert.equal(typeof repo.id,'string');
  await apply(f.host,{command:'room-create',title:'My local room'});
  const widget=await apply(f.host,{command:'create-local-widget',title:'My widget',text:'<script>literal</script>',id:'my-local-widget',version:'1.0.0'});
  assert.equal(widget.published,false);assert.equal(f.appStore.render('my-local-widget',new Map()).blocks[0].text,'<script>literal</script>');
  assert.deepEqual((await f.host.perform({command:'feed'})).data.items.map(x=>x.text),['My local literal note']);
  await f.close();f=null;
  f=await fixture(dir,false);
  assert.equal((await f.host.perform({command:'status'})).data.selected,null);
  assert.equal((await f.host.perform({command:'feed'})).ok,false);
  assert.equal((await f.host.perform({command:'select',actor,approved:false})).ok,false);
  assert.equal((await f.host.perform({command:'select',actor,approved:true})).ok,true);
  assert.equal((await f.host.perform({command:'feed'})).data.items[0].text,'My local literal note');
  assert.equal((await f.host.perform({command:'repositories'})).data[0].name,'My own project');
  assert.equal((await f.host.perform({command:'rooms'})).data.rooms[0].title,'My local room');
  assert.equal((await f.host.perform({command:'local-widgets'})).data[0].id,'my-local-widget');
 }finally{await f?.close();await rm(dir,{recursive:true,force:true})}
});
test('same-vault reviewer not independent; stale/canceled approvals, unscoped actions fail closed',async()=>{
 const dir=await root();let f,t=100000;
 try{
  f=await fixture(dir,true,()=>t);
  const a=(await apply(f.host,{command:'register',type:'external-human'})).selected;
  const shell=await apply(f.host,{command:'draft',title:'Unofficial work',text:'Work in progress'});
  const b=(await apply(f.host,{command:'register',type:'external-human'})).selected;
  assert.notEqual(a,b);
  assert.equal((await f.host.perform({command:'repository',repo:shell.id})).data,null);
  assert.equal((await f.host.perform({command:'select',actor:a,approved:true})).ok,true);
  assert.equal((await f.host.perform({command:'prepare',action:{command:'repo-draft',repo:shell.id,bundle:'invalid test bytes',description:'draft',reviewer:b,visibility:'public',share:true}})).ok,false);
  const p=await f.host.perform({command:'prepare',action:{command:'post',text:'consent to this only'}});
  t+=120001;
  assert.equal((await f.host.perform({command:'confirm',token:p.token,digest:p.digest,approved:true})).ok,false);
  const q=await f.host.perform({command:'prepare',action:{command:'post',text:'cancel then retry'}});
  await f.host.perform({command:'cancel'});assert.equal((await f.host.perform({command:'confirm',token:q.token,digest:q.digest,approved:true})).ok,false);
  assert.equal((await f.host.perform({command:'prepare',action:{command:'raw-sign',kind:'identity.attest'}})).ok,false);
  assert.equal((await f.host.perform({command:'prepare',action:{command:'register',type:'external-agent'}})).ok,false);
  assert.equal((await f.host.perform({command:'feed'})).data.items.length,0);
  assert.equal((await f.host.perform({command:'select',actor:'0'.repeat(64),approved:true})).ok,false);
  assert.equal((await f.host.perform({command:'status'})).data.selected,a);
 }finally{await f?.close();await rm(dir,{recursive:true,force:true})}
});
