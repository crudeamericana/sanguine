import test from 'node:test';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';import {once} from 'node:events';import readline from 'node:readline';import {createDraftMcp} from './draft-mcp.mjs';import {inspectPackage} from '../app-framework/protocol.mjs';
const meta={'io.modelcontextprotocol/protocolVersion':'2026-07-28'};
test('optional external agent MCP exposes only private data-only template and board drafts',async()=>{
 const child=spawn(process.execPath,[new URL('./draft-mcp.mjs',import.meta.url).pathname],{stdio:['pipe','pipe','ignore'],env:{PATH:'/usr/bin:/bin'}}),lines=readline.createInterface({input:child.stdout});let seq=0;
 const send=async(method,params={})=>{const p=once(lines,'line');child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++seq,method,params:{...params,_meta:meta}})+'\n');return JSON.parse((await p)[0])};
 try{
  assert.ok((await send('server/discover')).result.capabilities.tools);
  assert.deepEqual((await send('tools/list')).result.tools.map(x=>x.name),['paradise.templates','paradise.template_draft','paradise.board_proposal']);
  const r=await send('tools/call',{name:'paradise.template_draft',arguments:{templateId:'agent-brief',id:'agent-draft',title:'Agent draft',values:{goal:'Synthetic proposal',context:'Local only',constraints:'Review first'}}});
  const draft=JSON.parse(r.result.content[0].text);assert.equal(draft.installed,false);assert.equal(draft.published,false);assert.deepEqual(draft.resources,[]);assert.equal(inspectPackage(draft.bytes).digest,draft.digest);
  assert.ok((await send('tools/call',{name:'paradise.install',arguments:{}})).error);
  assert.ok((await send('tools/call',{name:'paradise.template_draft',arguments:{templateId:'agent-brief',id:'agent-draft',title:'Agent draft',values:{goal:'x'},resources:['filesystem']}})).error);
 }finally{const ended=once(child,'exit');child.stdin.end();await ended;lines.close()}
});
test('explicit legacy handshake and unknown methods fail closed',()=>{const h=createDraftMcp();const rpc=(id,method,params={})=>h({jsonrpc:'2.0',id,method,params});assert.ok(rpc(1,'tools/list').error);assert.equal(rpc(2,'initialize',{protocolVersion:'2025-11-25'}).result.protocolVersion,'2025-11-25');assert.equal(h({jsonrpc:'2.0',method:'notifications/initialized'}),null);assert.equal(rpc(3,'tools/list').result.tools.length,3);assert.ok(rpc(4,'resources/read').error)});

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

test('board proposal is inert on MCP until the owner selects and exactly approves it through the native bridge',async t=>{
 const {mkdtemp,writeFile,readFile,mkdir,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const {canonical}=await import('../app-framework/protocol.mjs');
 const {inspectBoardProposal}=await import('../app-framework/board-actions.mjs');
 const dir=await mkdtemp(join(tmpdir(),'paradise-board-mcp-')),workspace=join(dir,'canvas');
 await mkdir(workspace,{mode:0o700});t.after(()=>rm(dir,{recursive:true,force:true}));
 const host=spawn(process.execPath,[new URL('../phase3-host/native-bridge.mjs',import.meta.url).pathname,join(dir,'host'),join(dir,'store'),workspace],{stdio:['pipe','pipe','pipe']});
 const out=readline.createInterface({input:host.stdout})[Symbol.asyncIterator]();
 const call=async(kind,rest={})=>{host.stdin.write(JSON.stringify({kind,approved:true,...rest})+'\n');const r=await out.next();assert.equal(r.done,false);return JSON.parse(r.value)};
 const apply=(r,extra={})=>call('canvas-board-apply',{reviewTicket:r.reviewTicket,reviewDigest:r.reviewDigest,licenseReviewed:true,...extra});
 const mcp=createDraftMcp();
 const rpc=(name,args)=>mcp({jsonrpc:'2.0',id:1,method:'tools/call',params:{_meta:meta,name,arguments:args}});
 try{
  const stage=await call('canvas-stage',{id:'native-board-tool',version:'1.0.0',title:'Reviewed board tool',text:'inert content'});assert.ok(stage.ok,stage.text);
  assert.ok((await call('canvas-keep',{reviewTicket:stage.reviewTicket,reviewDigest:stage.reviewDigest,licenseReviewed:true})).ok);
  const status=await call('canvas-board-status'),revision=status.boardRevision,path=join(workspace,'canvas-board.txt');
  assert.ok(revision);await assert.rejects(readFile(path),{code:'ENOENT'});
  const actions=[{action:'add',appId:'native-board-tool',rect:{x:200,y:300,w:400,h:400}}];
  const generated=rpc('paradise.board_proposal',{expectedRevision:revision,actions});
  assert.ok(generated.result,JSON.stringify(generated));const bytes=generated.result.content[0].text;
  assert.equal(bytes,canonical(inspectBoardProposal(JSON.parse(bytes)))+'\n');
  assert.ok(rpc('paradise.board_proposal',{expectedRevision:revision,actions,actor:'human'}).error);
  assert.ok(rpc('paradise.board_proposal',{expectedRevision:revision,actions:[{action:'run',shell:'not permitted'}]}).error);
  assert.ok(rpc('paradise.board_proposal',{expectedRevision:revision,actions:Array(17).fill(actions[0])}).error);
  await assert.rejects(readFile(path),{code:'ENOENT'});
  const proposalPath=join(dir,'proposal.json');await writeFile(proposalPath,bytes,{mode:0o600});
  let reviewed=await call('canvas-board-agent-review',{path:proposalPath});assert.ok(reviewed.ok,reviewed.text);
  await assert.rejects(readFile(path),{code:'ENOENT'});
  assert.equal((await apply(reviewed,{reviewDigest:'0'.repeat(64)})).ok,false);
  assert.equal((await apply(reviewed)).ok,false);
  reviewed=await call('canvas-board-agent-review',{path:proposalPath});assert.ok(reviewed.ok,reviewed.text);
  const committed=await apply(reviewed);assert.ok(committed.ok,committed.text);
  assert.equal(committed.boardItems.length,1);assert.deepEqual(committed.boardItems[0].rect,actions[0].rect);
  assert.equal(committed.boardHistory[0].actor,'proposal');assert.equal((await call('canvas-board-agent-review',{path:proposalPath})).ok,false);
  assert.equal((await call('publication-list')).count,1); // proposal cannot install or publish
 }finally{
  const done=once(host,'exit');host.stdin.end();assert.deepEqual(await done,[0,null]);
 }
});

test('complete four-tool portable review is not truncated by the native bridge',async t=>{
 const {mkdtemp,mkdir,readFile,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const dir=await mkdtemp(join(tmpdir(),'paradise-review-size-')),workspace=join(dir,'canvas');
 await mkdir(workspace,{mode:0o700});t.after(()=>rm(dir,{recursive:true,force:true}));
 const host=spawn(process.execPath,[new URL('../phase3-host/native-bridge.mjs',import.meta.url).pathname,join(dir,'host'),join(dir,'store'),workspace],{stdio:['pipe','pipe','pipe']});
 const out=readline.createInterface({input:host.stdout})[Symbol.asyncIterator]();
 const call=async(kind,rest={})=>{host.stdin.write(JSON.stringify({kind,approved:true,...rest})+'\n');const r=await out.next();assert.equal(r.done,false);return JSON.parse(r.value)};
 const apply=(kind,r)=>call(kind,{reviewTicket:r.reviewTicket,reviewDigest:r.reviewDigest,licenseReviewed:true});
 try{
  for(let i=0;i<4;i++){
   const stage=await call('canvas-stage',{id:'large-review-'+i,version:'1.0.0',title:'Review tool '+i,text:'x'.repeat(880)+' END '+i,license:'CC0-1.0'});
   assert.ok(stage.ok,stage.text);assert.ok((await apply('canvas-keep',stage)).ok);
   const view=await call('canvas-board-review',{action:'add',appId:'large-review-'+i});assert.ok(view.ok,view.text);
   assert.ok((await apply('canvas-board-apply',view)).ok);
  }
  const status=await call('canvas-board-status');
  const r=await call('canvas-board-export-review',{ids:status.boardItems.map(x=>x.id),title:'Four tools',description:'Exact large review',author:'Owner',rightsConfirmed:true});
  assert.ok(r.ok,r.text);assert.ok(Buffer.byteLength(r.text)>12000,'fixture actually crosses former transport truncation');
  assert.match(r.text,/After:/);assert.ok(r.text.endsWith(' END 3'));assert.ok(r.reviewTicket&&r.reviewDigest);
  const saved=await apply('canvas-board-apply',r);assert.ok(saved.ok,saved.text);
  assert.equal(JSON.parse(await readFile(saved.exportPath,'utf8')).widgets.length,4);
 }finally{const done=once(host,'exit');host.stdin.end();assert.deepEqual(await done,[0,null])}
});
