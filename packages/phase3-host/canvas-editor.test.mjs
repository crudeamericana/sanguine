import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,readFile,writeFile,rm,symlink,stat} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createWorkspaceHost} from "./host.mjs";
import {makePackage} from "../app-framework/protocol.mjs";
import {inspectPortableLayout} from "../app-framework/portable-layout.mjs";
const call=(h,kind,more={})=>h.perform({kind,approved:true,...more});
const accept=(h,kind,r)=>call(h,kind,{reviewTicket:r.reviewTicket,reviewDigest:r.reviewDigest,licenseReviewed:true});
const draft=(h,version,text,license="UNLICENSED")=>call(h,"canvas-stage",{id:"canvas-demo",version,title:"Demo",text,license});
async function fixture(t){const d=await mkdtemp(join(tmpdir(),"canvas-qa-"));const root=join(d,"host"),workspace=join(d,"workspace");await mkdir(root,{mode:0o700});await mkdir(workspace,{mode:0o700});let h=await createWorkspaceHost(root,{workspaceRoot:workspace});t.after(async()=>{await h.close();await rm(d,{recursive:true,force:true})});return {d,root,workspace,get h(){return h},async reopen(){await h.close();h=await createWorkspaceHost(root,{workspaceRoot:workspace});return h}}}
test("stage, cancel, version promotion, restart, and exact rollback preserve private arrangement",async t=>{
 const f=await fixture(t),p=join(f.workspace,"selected-widget.txt"),l=join(f.workspace,"layout.txt");await writeFile(l,"sanguine-layout-v1:11\n",{mode:0o600});
 let r=await draft(f.h,"1.0.0","first");await assert.rejects(readFile(p),{code:"ENOENT"});await call(f.h,"canvas-cancel");await assert.rejects(accept(f.h,"canvas-promote",r));r=await draft(f.h,"1.0.0","first");assert.equal((await accept(f.h,"canvas-promote",r)).placement,"placed");assert.equal(await readFile(p,"utf8"),"Demo\nfirst");await assert.rejects(accept(f.h,"canvas-promote",r));
 r=await draft(f.h,"2.0.0","second");assert.equal(await readFile(p,"utf8"),"Demo\nfirst");assert.match(r.text,/first/);assert.equal((await accept(f.h,"canvas-promote",r)).placement,"placed");const h=await f.reopen();assert.equal(await readFile(p,"utf8"),"Demo\nsecond");assert.equal((await call(h,"canvas-status")).previousAvailable,true);
 r=await call(h,"canvas-rollback-review");await accept(h,"canvas-rollback",r);assert.equal(await readFile(p,"utf8"),"Demo\nfirst");assert.equal(await readFile(l,"utf8"),"sanguine-layout-v1:11\n");assert.equal((await call(h,"publication-list")).items[0].version,"2.0.0"); // installed library intentionally independent
});
test("stale projection, immutable conflicting version and hostile paths never replace live view",async t=>{
 const f=await fixture(t),p=join(f.workspace,"selected-widget.txt");
 let r=await draft(f.h,"1.0.0","first");await accept(f.h,"canvas-promote",r);r=await draft(f.h,"2.0.0","second");await writeFile(p,"changed",{mode:0o600});await assert.rejects(accept(f.h,"canvas-promote",r),/changed/);assert.equal(await readFile(p,"utf8"),"changed");
 r=await draft(f.h,"1.0.0","conflict");await assert.rejects(accept(f.h,"canvas-promote",r),/immutable version conflict/);assert.equal(await readFile(p,"utf8"),"changed");
 await rm(p);const external=join(f.d,"external");await writeFile(external,"outside",{mode:0o600});await symlink(external,p);await assert.rejects(draft(f.h,"3.0.0","third"));assert.equal(await readFile(external,"utf8"),"outside");
});
test("explicit selected layout export and independent import/remix only transfer reviewed data",async t=>{
 const f=await fixture(t),g=await fixture(t);await writeFile(join(f.workspace,"private-notes.txt"),"SECRET PRIVATE",{mode:0o600});
 let r=await draft(f.h,"1.0.0","share this","CC0-1.0");assert.ok(r.reviewDigest);
 const opts={title:"Starter",description:"A layout",author:"Creator",license:"CC0-1.0",rightsConfirmed:true,layout:{theme:"light",swapped:true,expanded:false},includeCandidate:true};
 r=await call(f.h,"canvas-export-review",opts);assert.doesNotMatch(r.text,/SECRET PRIVATE/);const {exportPath}=await accept(f.h,"canvas-export",r);await assert.rejects(accept(f.h,"canvas-export",r));const file=await readFile(exportPath);assert.equal((await stat(exportPath)).mode&0o777,0o600);assert.equal(inspectPortableLayout(file).recipe.provenance.author,"Creator");
 r=await call(g.h,"canvas-stage-layout",{path:exportPath});assert.match(r.text,/Creator/);assert.equal((await accept(g.h,"canvas-promote",r)).placement,"placed");assert.equal(await readFile(join(g.workspace,"selected-widget.txt"),"utf8"),"Demo\nshare this");assert.equal(await readFile(join(g.workspace,"shared-arrangement.txt"),"utf8"),"sanguine-layout-v1:10\n");await assert.rejects(readFile(join(g.workspace,"layout.txt")),{code:"ENOENT"});
 r=await call(g.h,"canvas-export-review",{...opts,author:"Remixer",includeCandidate:false});const remix=await accept(g.h,"canvas-export",r);assert.equal(inspectPortableLayout(await readFile(remix.exportPath)).recipe.provenance.parents[0].digest,inspectPortableLayout(file).digest);
});
test("selected agent draft is literal, review is one-use, installed version exact",async t=>{
 const f=await fixture(t),bytes=makePackage({id:"agent-demo",version:"1.0.0",title:"Agent",license:"UNLICENSED",blocks:[{type:"text",text:"Private idea"}]});
 const {inspectPackage}=await import("../app-framework/protocol.mjs");
 const path=join(f.d,"draft.json");await writeFile(path,JSON.stringify({bytes,digest:inspectPackage(bytes).digest,installed:false,published:false}),{mode:0o600});
 let r=await call(f.h,"canvas-stage-agent",{path});await assert.rejects(accept(f.h,"canvas-promote",{...r,reviewDigest:"0".repeat(64)}));await assert.rejects(accept(f.h,"canvas-promote",r));r=await call(f.h,"canvas-stage-agent",{path});await accept(f.h,"canvas-promote",r);assert.equal(await readFile(join(f.workspace,"selected-widget.txt"),"utf8"),"Agent\nPrivate idea");
});

test("recover exact interrupted placement journal and refuse ambiguous external edits",async t=>{
 const f=await fixture(t),p=join(f.workspace,"selected-widget.txt"),j=join(f.root,"canvas-history.json");
 let r=await draft(f.h,"1.0.0","first");await accept(f.h,"canvas-promote",r);
 r=await draft(f.h,"2.0.0","second");await accept(f.h,"canvas-promote",r);
 const raw=JSON.parse(await readFile(j,"utf8"));const {canonical}=await import("../app-framework/protocol.mjs");
 // Emulate power loss after display rename and before durable completion marker.
 await writeFile(j,canonical({...raw,status:"pending"})+"\n",{mode:0o600});let h=await f.reopen();
 assert.equal((await call(h,"canvas-status")).previousAvailable,true);assert.equal(JSON.parse(await readFile(j,"utf8")).status,"committed");
 // Emulate an interrupted transaction with neither reviewed exact state present.
 await writeFile(j,canonical({...raw,status:"pending"})+"\n",{mode:0o600});await writeFile(p,"external edit",{mode:0o600});h=await f.reopen();
 await assert.rejects(call(h,"canvas-status"),/incomplete transaction/);await assert.rejects(draft(h,"3.0.0","must not overwrite"),/incomplete transaction/);assert.equal(await readFile(p,"utf8"),"external edit");
});
test("candidate cannot silently export a private license; starter staging and layout-only import are explicit",async t=>{
 const f=await fixture(t);let r=await call(f.h,"canvas-stage-template",{templateId:"daily-planner",id:"starter",version:"1.0.0",license:"UNLICENSED"});
 const opts={title:"Layout",description:"Share shape only",author:"Local claim",license:"CC0-1.0",rightsConfirmed:true,layout:{theme:"dark",swapped:false,expanded:true},includeCandidate:true};
 await assert.rejects(call(f.h,"canvas-export-review",opts),/license must match/);await assert.rejects(accept(f.h,"canvas-promote",r));
 r=await call(f.h,"canvas-export-review",{...opts,includeCandidate:false});let v=await accept(f.h,"canvas-export",r);assert.equal(inspectPortableLayout(await readFile(v.exportPath)).recipe.widget,null);
 r=await call(f.h,"canvas-stage-layout",{path:v.exportPath});assert.equal((await accept(f.h,"canvas-promote",r)).placement,"unchanged");
 await assert.rejects(readFile(join(f.workspace,"selected-widget.txt")),{code:"ENOENT"});assert.equal(await readFile(join(f.workspace,"shared-arrangement.txt"),"utf8"),"sanguine-layout-v1:01\n");
});

test("actual native bridge JSON-lines entrypoint stages privately, promotes and reopens rollback",async t=>{
 const f=await fixture(t);await f.h.close();const {spawn}=await import("node:child_process");const {createInterface}=await import("node:readline");const {once}=await import("node:events");
 const bridge=new URL("./native-bridge.mjs",import.meta.url);
 async function session(){
  const child=spawn(process.execPath,[bridge.pathname,f.root,join(f.d,"bridge-store"),f.workspace],{stdio:["pipe","pipe","pipe"]});const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  return {async send(kind,more={}){child.stdin.write(JSON.stringify({kind,approved:true,...more})+"\n");const r=await lines.next();assert.equal(r.done,false);return JSON.parse(r.value)},async close(){const done=once(child,"exit");child.stdin.end();assert.deepEqual(await done,[0,null])}}
 }
 let s=await session();const a=await s.send("canvas-stage",{id:"native-test",version:"1.0.0",title:"Native",text:"first"});assert.equal(a.ok,true);await assert.rejects(readFile(join(f.workspace,"selected-widget.txt")),{code:"ENOENT"});
 const confirm=(s,kind,a)=>s.send(kind,{reviewTicket:a.reviewTicket,reviewDigest:a.reviewDigest,licenseReviewed:true});
 assert.equal((await confirm(s,"canvas-promote",a)).placement,"placed");await s.close();
 s=await session();assert.equal((await s.send("canvas-status")).previousAvailable,true);const r=await s.send("canvas-rollback-review");assert.equal((await confirm(s,"canvas-rollback",r)).ok,true);await s.close();
 await assert.rejects(readFile(join(f.workspace,"selected-widget.txt")),{code:"ENOENT"});
});

test("Keep in tools uses the same exact review without altering the canvas",async t=>{
 const f=await fixture(t);const r=await draft(f.h,"1.0.0","kept only");assert.equal((await accept(f.h,"canvas-keep",r)).placement,"kept");assert.equal((await call(f.h,"publication-list")).count,1);
 await assert.rejects(readFile(join(f.workspace,"selected-widget.txt")),{code:"ENOENT"});await assert.rejects(accept(f.h,"canvas-promote",r));
});

test("Canvas refuses linked projection and bounded export quota without altering existing contents",async t=>{
 const f=await fixture(t),p=join(f.workspace,"selected-widget.txt"),other=join(f.d,"other");const {link}=await import("node:fs/promises");
 await writeFile(other,"outside",{mode:0o600});await link(other,p);await assert.rejects(draft(f.h,"1.0.0","new"),/invalid private canvas file/);assert.equal(await readFile(other,"utf8"),"outside");await rm(p);
 const opts={title:"Layout",description:"Fixture",author:"Owner",license:"CC0-1.0",rightsConfirmed:true,layout:{theme:"dark",swapped:false,expanded:true},includeCandidate:false};
 for(let i=0;i<128;i++)await writeFile(join(f.root,"layout-"+"0".repeat(64)+"-"+i.toString(16).padStart(12,"0")+".json"),"retained",{mode:0o600});
 const r=await call(f.h,"canvas-export-review",opts);await assert.rejects(accept(f.h,"canvas-export",r),/quota/);assert.equal(await readFile(join(f.root,"layout-"+"0".repeat(64)+"-"+"0".repeat(12)+".json"),"utf8"),"retained");
});

test("native workspace frame limit closes oversized input before newline",async t=>{
 const f=await fixture(t);await f.h.close();const {spawn}=await import("node:child_process"),{once}=await import("node:events");const bridge=new URL("./native-bridge.mjs",import.meta.url);
 const child=spawn(process.execPath,[bridge.pathname,f.root,join(f.d,"frame-store"),f.workspace],{stdio:["pipe","pipe","pipe"]});let out="";child.stdout.on("data",b=>out+=b);child.stdin.on("error",()=>{});const ended=once(child,"exit");child.stdin.write("x".repeat(12001));let timer;try{const result=await Promise.race([ended,new Promise((_,reject)=>{timer=setTimeout(()=>{child.kill();reject(Error("oversized frame did not close"))},5000)})]);assert.deepEqual(result,[0,null]);assert.equal(out,"")}finally{clearTimeout(timer);child.stdin.end()}
 const h=await f.reopen();assert.equal((await call(h,"canvas-status")).ok,true);
});

test("replaced workspace lease refuses mutation and does not remove the replacement",async t=>{
 const f=await fixture(t),{rename}=await import("node:fs/promises");const lock=join(f.root,"host.lock"),saved=join(f.root,"original-lock");await rename(lock,saved);await mkdir(lock,{mode:0o700});await assert.rejects(draft(f.h,"1.0.0","new"),/lease changed/);await assert.rejects(f.h.close(),/lease changed/);assert.equal((await stat(lock)).isDirectory(),true);
});

test("native board preserves original reviewed literal without migrating it into spatial objects",async t=>{
 const f=await fixture(t),original=join(f.workspace,"approved-widget.txt"),selected=join(f.workspace,"selected-widget.txt"),board=join(f.workspace,"canvas-board.txt");
 await writeFile(original,"Bundled reviewed sample",{mode:0o600});
 let v=await call(f.h,"canvas-board-status");assert.equal(v.boardActive,false);assert.equal(v.boardLegacyText,"Bundled reviewed sample");assert.deepEqual(v.boardItems,[]);await assert.rejects(readFile(board),{code:"ENOENT"});
 const r=await draft(f.h,"1.0.0","private selected");
 assert.equal((await accept(f.h,"canvas-promote",r)).placement,"placed");
 v=await call(f.h,"canvas-board-status");assert.equal(v.boardLegacyText,"Demo\nprivate selected");
 v=await accept(f.h,"canvas-board-apply",await call(f.h,"canvas-board-review",{action:"add",appId:"canvas-demo"}));
 assert.equal(v.boardActive,true);assert.equal(v.boardLegacyText,undefined);assert.equal(v.boardItems.length,1);
 v=await accept(f.h,"canvas-board-apply",await call(f.h,"canvas-board-review",{action:"legacy"}));assert.equal(v.boardActive,false);assert.equal(v.boardLegacyText,"Demo\nprivate selected");
 await writeFile(selected,"\u202einvalid literal",{mode:0o600});v=await call(f.h,"canvas-board-status");assert.equal(v.boardLegacyHeld,true);assert.equal(v.boardLegacyText,undefined);
 await rm(selected);await symlink(original,selected);v=await call(f.h,"canvas-board-status");assert.equal(v.boardLegacyHeld,true);assert.equal(v.boardLegacyText,undefined);
});
