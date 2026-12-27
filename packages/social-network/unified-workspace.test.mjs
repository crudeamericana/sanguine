import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,realpath,readFile,lstat,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createNativeLocalService,resolveWorkspaceAppStore} from './native-local-bridge.mjs';
import {createWorkspaceHost} from '../phase3-host/host.mjs';
import {AppStore} from '../app-framework/store.mjs';
const pass='synthetic unified workspace passphrase only';
async function approve(s,action){const p=await s.perform({command:'prepare',action});assert.equal(p.ok,true,p.text);return s.perform({command:'confirm',token:p.token,digest:p.digest,approved:true})}
test('owner-created widget becomes available in tools and renders to the shared canvas, survives reopen',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'paradise-unified-'))),social=join(root,'local-social'),store=join(root,'app-store'),tools=join(root,'phase3-tools'),workspace=join(root,'workspace');
 let service,host;
 try{
  for(const p of [social,store,tools,workspace])await mkdir(p,{mode:0o700});
  service=await createNativeLocalService(social,store);
  assert.equal((await service.perform({command:'status'})).unlocked,false);
  assert.equal((await service.perform({command:'unlock',passphrase:pass,create:true,approved:true})).ok,true);
  const reg=await approve(service,{command:'register',type:'external-human'});assert.equal(reg.ok,true);
  assert.equal((await service.perform({command:'select',actor:reg.data.identities[0].id,approved:true})).ok,true);
  const v=await approve(service,{command:'create-local-widget',id:'unified-original',version:'1.0.0',title:'Owner widget',text:'My approved shared canvas content'});assert.equal(v.ok,true,v.text);
  host=await createWorkspaceHost(tools,{appStoreRoot:store,workspaceRoot:workspace});
  const r=await host.perform({kind:'publication-project',id:'unified-original',approved:true});assert.equal(r.ok,true,r.text);
  assert.equal(await readFile(join(workspace,'selected-widget.txt'),'utf8'),'Owner widget\nMy approved shared canvas content');
  await service.close();service=null;await host.close();host=null;
  host=await createWorkspaceHost(tools,{appStoreRoot:store,workspaceRoot:workspace});
  assert.equal(new AppStore(store).list()[0].id,'unified-original');
  assert.equal((await host.perform({kind:'publication-project',id:'unified-original',approved:true})).ok,true);
 }finally{await service?.close();await host?.close();await rm(root,{recursive:true,force:true})}
});
test('shared store is exact sibling only, old nonempty store held intact',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'paradise-unified-legacy-'))),social=join(root,'local-social'),store=join(root,'app-store'),other=join(root,'other');let service;
 try{
  for(const p of [social,store,other])await mkdir(p,{mode:0o700});
  await assert.rejects(resolveWorkspaceAppStore(social,other),/only the owner workspace store/i);
  service=await createNativeLocalService(social);assert.equal((await service.perform({command:'unlock',passphrase:pass,create:true,approved:true})).ok,true);
  const reg=await approve(service,{command:'register',type:'external-human'});assert.equal(reg.ok,true);
  assert.equal((await service.perform({command:'select',actor:reg.data.identities[0].id,approved:true})).ok,true);
  assert.equal((await approve(service,{command:'create-local-widget',id:'legacy-widget',version:'1.0.0',title:'Legacy',text:'Never lost'})).ok,true);
  await service.close();service=null;
  const legacy=join(social,'app-store'),before=await readFile(join(legacy,'state.json'),'utf8');
  await assert.rejects(resolveWorkspaceAppStore(social,store),/reviewed reconciliation/);
  assert.equal(await readFile(join(legacy,'state.json'),'utf8'),before);assert.deepEqual(new AppStore(store).list(),[]);
 }finally{await service?.close();await rm(root,{recursive:true,force:true})}
});
