import test from 'node:test';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';import {once} from 'node:events';import readline from 'node:readline';import {createDraftMcp} from './draft-mcp.mjs';import {inspectPackage} from '../app-framework/protocol.mjs';
const meta={'io.modelcontextprotocol/protocolVersion':'2026-07-28'};
test('optional external agent MCP exposes only private data-only template drafts',async()=>{
 const child=spawn(process.execPath,[new URL('./draft-mcp.mjs',import.meta.url).pathname],{stdio:['pipe','pipe','ignore'],env:{PATH:'/usr/bin:/bin'}}),lines=readline.createInterface({input:child.stdout});let seq=0;
 const send=async(method,params={})=>{const p=once(lines,'line');child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++seq,method,params:{...params,_meta:meta}})+'\n');return JSON.parse((await p)[0])};
 try{
  assert.ok((await send('server/discover')).result.capabilities.tools);
  assert.deepEqual((await send('tools/list')).result.tools.map(x=>x.name),['paradise.templates','paradise.template_draft']);
  const r=await send('tools/call',{name:'paradise.template_draft',arguments:{templateId:'agent-brief',id:'agent-draft',title:'Agent draft',values:{goal:'Synthetic proposal',context:'Local only',constraints:'Review first'}}});
  const draft=JSON.parse(r.result.content[0].text);assert.equal(draft.installed,false);assert.equal(draft.published,false);assert.deepEqual(draft.resources,[]);assert.equal(inspectPackage(draft.bytes).digest,draft.digest);
  assert.ok((await send('tools/call',{name:'paradise.install',arguments:{}})).error);
  assert.ok((await send('tools/call',{name:'paradise.template_draft',arguments:{templateId:'agent-brief',id:'agent-draft',title:'Agent draft',values:{goal:'x'},resources:['filesystem']}})).error);
 }finally{const ended=once(child,'exit');child.stdin.end();await ended;lines.close()}
});
test('explicit legacy handshake and unknown methods fail closed',()=>{const h=createDraftMcp();const rpc=(id,method,params={})=>h({jsonrpc:'2.0',id,method,params});assert.ok(rpc(1,'tools/list').error);assert.equal(rpc(2,'initialize',{protocolVersion:'2025-11-25'}).result.protocolVersion,'2025-11-25');assert.equal(h({jsonrpc:'2.0',method:'notifications/initialized'}),null);assert.equal(rpc(3,'tools/list').result.tools.length,2);assert.ok(rpc(4,'resources/read').error)});

test('owner-reviewed external agent draft file installs exact data-only bytes and can appear on canvas',async()=>{
 const {createWorkspaceHost}=await import('../phase3-host/host.mjs');const {mkdtemp,writeFile,readFile,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');const root=await mkdtemp(join(tmpdir(),'paradise-draft-'));let host;
 try{
  const h=createDraftMcp(),draft=JSON.parse(h({jsonrpc:'2.0',id:1,method:'tools/call',params:{_meta:meta,name:'paradise.template_draft',arguments:{templateId:'agent-brief',id:'local-agent-draft',title:'Approved draft',values:{goal:'Review this proposal',context:'Synthetic only',constraints:'No execution'}}}}).result.content[0].text);
  const path=join(root,'draft.json');await writeFile(path,JSON.stringify(draft),{mode:0o600});const workspaceRoot=join(root,'canvas');host=await createWorkspaceHost(join(root,'tools'),{workspaceRoot,appStoreRoot:join(root,'apps')});
  const call=m=>host.perform({...m,approved:true});let review=await call({kind:'agent-draft-inspect',path});assert.equal(review.reviewDigest,draft.digest);
  await assert.rejects(call({kind:'template-install',reviewTicket:review.reviewTicket,reviewDigest:'wrong',licenseReviewed:true}),/review/);
  review=await call({kind:'agent-draft-inspect',path});assert.equal((await call({kind:'template-install',reviewTicket:review.reviewTicket,reviewDigest:review.reviewDigest,licenseReviewed:true})).installedId,'local-agent-draft');
  await call({kind:'publication-project',id:'local-agent-draft'});assert.match(await readFile(join(workspaceRoot,'selected-widget.txt'),'utf8'),/Review this proposal/);
  await writeFile(path,JSON.stringify({...draft,digest:'bad'}));await assert.rejects(call({kind:'agent-draft-inspect',path}),/draft/);
 }finally{await host?.close();await rm(root,{recursive:true,force:true})}
});
