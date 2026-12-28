import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,rm,mkdir,symlink} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {openOperatorHost,runOperator} from "./main.mjs";
import {PassThrough} from "node:stream";
import {EventEmitter} from "node:events";
import {runCLI} from "./cli.mjs";
import {AppStore} from "../app-framework/store.mjs";
import {makePackage,inspectPackage} from "../app-framework/protocol.mjs";
const main=fileURLToPath(new URL("./main.mjs",import.meta.url));
const pkg=(version,text)=>makePackage({id:"cli-tool",version,title:"CLI tool",license:"UNLICENSED",blocks:[{type:"text",text}]});
test("actual CLI process reads owner workspace; only fresh explicit review changes literal projection",async t=>{
 const root=await mkdtemp(join(tmpdir(),"paradise-cli-"));t.after(()=>rm(root,{recursive:true,force:true}));
 const store=new AppStore(join(root,"app-store")),a=pkg("1.0.0","Initial"),b=pkg("1.1.0","Revised"),p=inspectPackage(a),q=inspectPackage(b);
 store.install(a,{digest:p.digest,resources:[]});
 const run=(args,input="")=>spawnSync(process.execPath,[main,...args],{encoding:"utf8",input,env:{PATH:"/usr/bin:/bin",PARADISE_HOME:root},timeout:5000});
 assert.equal(run(["status"]).status,0);assert.match(run(["status"]).stdout,/Installed declarations: 1/);
 assert.match(run(["session","status"]).stdout,/not attached/);assert.match(run(["list"]).stdout,/cli-tool  1\.0\.0/);
 assert.match(run(["preview","cli-tool"]).stdout,new RegExp(p.digest));assert.equal(run(["project","cli-tool","--digest",p.digest],p.digest+"\n").status,1);
 const projection=join(root,"workspace","selected-widget.txt");await assert.rejects(readFile(projection),{code:"ENOENT"});
 const host=await openOperatorHost(root);
 try{
  assert.equal(run(["status"]).status,1);
  const io={host,stdout:()=>{},stderr:()=>{},confirm:async()=>p.digest};
  assert.equal(await runCLI(["project","cli-tool","--digest",p.digest],io),0);
  assert.equal(await readFile(projection,"utf8"),"CLI tool\nInitial");
  store.install(b,{digest:q.digest,resources:[]});
  assert.equal(await runCLI(["project","cli-tool","--digest",p.digest],io),1);
  assert.equal(await readFile(projection,"utf8"),"CLI tool\nInitial");
  let calls=0;
  assert.equal(await runCLI(["project","cli-tool","--digest",q.digest],{...io,confirm:async()=>{calls++;store.rollback("cli-tool","1.0.0",{digest:p.digest,resources:[]});return q.digest}}),1);
  assert.equal(calls,1);assert.equal(await readFile(projection,"utf8"),"CLI tool\nInitial");
  store.install(b,{digest:q.digest,resources:[]});
  assert.equal(await runCLI(["project","cli-tool","--digest",q.digest],{...io,confirm:async()=>q.digest}),0);
  assert.equal(await readFile(projection,"utf8"),"CLI tool\nRevised");
  const args=["daily-planner","--id","cli-starter","--license","UNLICENSED","--value","priorities=Owner literal task"];
  let output="";assert.equal(await runCLI(["template","preview",...args],{...io,stdout:s=>output+=s}),0);
  const digest=output.match(/Exact digest: ([a-f0-9]{64})/)?.[1];assert.ok(digest);
  assert.equal(await runCLI(["template","install",...args,"--digest",digest],{...io,confirm:async()=>digest}),0);
  assert.equal(store.list().find(x=>x.id==="cli-starter")?.version,"1.0.0");
  assert.match(store.projection("cli-starter").text,/Owner literal task/);
 }finally{await host.close()}
 assert.match(run(["list"]).stdout,/1\.1\.0/);assert.equal(run(["help"]).status,0);assert.equal(run(["exec","anything"]).status,2);
});
test("reject noncanonical root and symlink children before operator host opens",async t=>{
 const root=await mkdtemp(join(tmpdir(),"paradise-cli-"));t.after(()=>rm(root,{recursive:true,force:true}));
 const privateTarget=join(root,"private-target");await mkdir(privateTarget,{mode:0o700});await symlink(privateTarget,join(root,"app-store"));
 await assert.rejects(openOperatorHost(root),/Owner-only workspace/);await assert.rejects(openOperatorHost(root+"/.."),/Canonical/);
});

test("operator interruption, EOF and timeout abandon consent and release the canonical workspace lease",async t=>{
 const root=await mkdtemp(join(tmpdir(),"paradise-cli-signal-"));t.after(()=>rm(root,{recursive:true,force:true}));
 const store=new AppStore(join(root,"app-store")),a=pkg("1.0.0","Never projected"),p=inspectPackage(a);
 store.install(a,{digest:p.digest,resources:[]});
 const args=["project","cli-tool","--digest",p.digest],projection=join(root,"workspace","selected-widget.txt");
 async function scenario(kind){
  const stdin=new PassThrough(),stdout=new PassThrough(),stderr=new PassThrough(),signals=new EventEmitter();
  stdin.isTTY=true;stdin.setRawMode=()=>stdin;stdout.isTTY=true;stdout.columns=80;stderr.resume();
  let seen="";let readyResolve;const ready=new Promise(resolve=>{readyResolve=resolve});
  stdout.on("data",chunk=>{seen+=chunk.toString();if(seen.includes("Type the full reviewed"))readyResolve()});
  const work=runOperator(args,{root,stdin,stdout,stderr,signalSource:signals,confirmationTimeoutMs:kind==="timeout"?30:2000});
  let timer;try{await Promise.race([ready,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("confirmation prompt not reached")),1500)})])}finally{clearTimeout(timer)}
  if(kind==="SIGINT")signals.emit("SIGINT");
  if(kind==="SIGTERM")signals.emit("SIGTERM");
  if(kind==="ctrl-c")stdin.write("\x03");
  if(kind==="eof")stdin.end();
  const status=await work;
  assert.equal(status,kind==="SIGTERM"?143:kind==="SIGINT"||kind==="ctrl-c"?130:3);
  assert.equal(signals.listenerCount("SIGINT"),0);assert.equal(signals.listenerCount("SIGTERM"),0);
  await assert.rejects(readFile(projection),{code:"ENOENT"});
  // A clean second canonical host proves the previous lease was released.
  const h=await openOperatorHost(root);await h.close();
  stdin.destroy();stdout.destroy();stderr.destroy();
 }
 for(const kind of ["SIGINT","SIGTERM","ctrl-c","eof","timeout"])await scenario(kind);
});
