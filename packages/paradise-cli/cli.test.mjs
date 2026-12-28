import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCLI,runCLI} from './cli.mjs';
const D='a'.repeat(64),T='b'.repeat(32);
function fake({digest=D}={}){
 const calls=[],host={async perform(m){calls.push(m);switch(m.kind){
 case 'workspace-status':return {ok:true,text:'Dark · No agent attached',items:[],projectionSelected:false,appearance:'dark',agentSession:'not-attached',roomSession:'not-attached'};
 case 'publication-list':return {ok:true,text:'Installed',items:[{id:'test-app',version:'1.0.0'}]};
 case 'publication-preview':return {ok:true,text:'Literal \x1b]0;bad\x07 preview',selectedId:m.id,selectedVersion:'1.0.0',selectedDigest:digest};
 case 'publication-project-reviewed':return {ok:true,text:'Projected',selectedId:m.id,selectedDigest:m.expectedDigest};
 case 'template-list':return {ok:true,text:'Templates',templates:[{id:'daily-planner',title:'Planner',description:'Daily work',sections:[{key:'tasks'}]}]};
 case 'template-draft':return {ok:true,text:'Review license and literal preview',reviewDigest:digest,reviewTicket:T};
 case 'template-install':return {ok:true,text:'Installed',installedId:'test-app'};
 default:throw new Error('private key should not leak');}}};
 let out='',err='';const io={host,stdout:{write:s=>out+=s},stderr:{write:s=>err+=s}};
 return {calls,io,out:()=>out,err:()=>err};
}
test('strict grammar rejects unknown commands and no shell, path, secrets or generic flags',()=>{
 for(const args of [['shell','ls'],['run','anything'],['project','../../private','--digest',D],['project','test-app','--yes'],['preview','test-app','--token','secret'],['status','x'],['template','install','daily-planner','--id','test-app','--license','MIT','--digest',D,'--id','dup'],['template','preview','daily-planner','--id','test-app','--license','MIT','--value','constructor=x'],['template','preview','daily-planner','--id','test-app','--license','MIT','--digest',D]])assert.throws(()=>parseCLI(args));
 assert.deepEqual(parseCLI(['template','preview','daily-planner','--id','test-app','--license','MIT','--value','tasks=one; two']).draft.values,{tasks:'one; two'});
});
test('read-only commands use existing host and sanitize terminal controls',async()=>{
 const x=fake();for(const a of [['status'],['session','status'],['list'],['templates'],['preview','test-app']])assert.equal(await runCLI(a,x.io),0);
 assert.ok(!x.out().includes('\x1b'));assert.match(x.out(),/\\u001b/);
 assert.ok(x.calls.every(m=>m.approved===true));assert.deepEqual(x.calls.map(x=>x.kind),['workspace-status','workspace-status','publication-list','template-list','publication-preview']);
 assert.equal(await runCLI(['unknown'],x.io),2);assert.equal(await runCLI(['help'],{}),0);
});
test('project reviewed exact digest, no confirmation or stale digest means no mutation',async()=>{
 const x=fake();
 assert.equal(await runCLI(['project','test-app','--digest',D],x.io),1);assert.equal(x.calls.some(c=>c.kind==='publication-project-reviewed'),false);
 assert.equal(await runCLI(['project','test-app','--digest',D],{...x.io,confirm:async()=>D.slice(0,16)}),3);
 assert.equal(x.calls.some(c=>c.kind==='publication-project-reviewed'),false);
 assert.equal(await runCLI(['project','test-app','--digest','c'.repeat(64)],{...x.io,confirm:async()=>D}),1);
 assert.equal(await runCLI(['project','test-app','--digest',D],{...x.io,confirm:async()=>D}),0);
 assert.deepEqual(x.calls.at(-1),{kind:'publication-project-reviewed',id:'test-app',expectedDigest:D,approved:true});
});
test('template installation forwards one fresh exact ticket and digest only after typed approval',async()=>{
 const x=fake();const args=['template','install','daily-planner','--id','test-app','--license','MIT','--value','tasks=literal; not a command','--digest',D];
 assert.equal(await runCLI(args,{...x.io,confirm:async()=>''}),3);assert.equal(x.calls.some(c=>c.kind==='template-install'),false);
 assert.equal(await runCLI(args,{...x.io,confirm:async()=>D}),0);
 assert.deepEqual(x.calls.at(-1),{kind:'template-install',reviewTicket:T,reviewDigest:D,licenseReviewed:true,approved:true});
 assert.equal(x.calls.at(-2).values.tasks,'literal; not a command');
});
test('raw host errors not printed, malformed responses and oversized argument fail closed',async()=>{
 let err='';const host={perform:async()=>{throw Error('SECRET\\x1b]0;bad')}};
 assert.equal(await runCLI(['list'],{host,stderr:s=>err+=s,stdout:()=>{}}),1);assert.ok(!err.includes('SECRET'));
 assert.equal(await runCLI(['preview','a'.repeat(5000)],{host,stderr:()=>{},stdout:()=>{}}),2);
});
