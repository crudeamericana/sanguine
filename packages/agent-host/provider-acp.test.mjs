import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,rmSync,realpathSync,symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {PassThrough} from "node:stream";
import {EventEmitter} from "node:events";
import {prepareProviderACP,providerACPOptions} from "./provider-acp.mjs";
function fixture(t,provider="antigravity"){
  const root=realpathSync(mkdtempSync(join(tmpdir(),"paradise-provider-acp-")));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const home=join(root,"home"),cwd=join(root,"workspace"),executable=join(root,provider==="grok"?"grok":"agy");
  mkdirSync(home,{mode:0o700});mkdirSync(cwd,{mode:0o700});writeFileSync(executable,"synthetic, never executed",{mode:0o700});
  return {provider,home,cwd,executable,alreadyAuthenticated:true};
}
function fakeChild(){
  const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.exitCode=null;child.kills=[];
  child.kill=s=>{child.kills.push(s);return true};
  child.stdin.on("data",b=>{
    const m=JSON.parse(b);
    const reply=result=>child.stdout.write(JSON.stringify({jsonrpc:"2.0",id:m.id,result})+"\n");
    if(m.method==="initialize")reply({protocolVersion:1,authMethods:[{id:"login"}]});
    if(m.method==="session/new")reply({sessionId:"fixture"});
    if(m.method==="session/prompt"){
      child.stdout.write(JSON.stringify({jsonrpc:"2.0",method:"session/update",params:{sessionId:"fixture",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"synthetic reply"}}}})+"\n");
      reply({stopReason:"end_turn"});
    }
  });
  return child;
}
test("official fixed presets are local agent policy, not enabled BYOS",()=>{
 assert.deepEqual(providerACPOptions().map(x=>x.id),["antigravity","grok"]);
 assert.ok(providerACPOptions().every(x=>x.status==="requires-reviewed-runtime"&&x.auth==="provider-managed"));
});
test("rejects unsafe path, symlink, permissions and missing official login attestation",t=>{
 const f=fixture(t);assert.throws(()=>prepareProviderACP({...f,alreadyAuthenticated:false}),/sign in/);
 const link=join(f.home,"agy");symlinkSync(f.executable,link);
 assert.throws(()=>prepareProviderACP({...f,executable:link}),/canonical/);
 chmodSync(f.cwd,0o755);assert.throws(()=>prepareProviderACP(f),/private/);
 chmodSync(f.cwd,0o700);chmodSync(f.executable,0o777);assert.throws(()=>prepareProviderACP(f),/unsafe/);
});
test("exact consent, one-use, and runtime review default hold",t=>{
 const f=fixture(t),p=prepareProviderACP(f);
 assert.throws(()=>p.launch({approved:true,approvalDigest:"wrong"}),/exact/);
 assert.throws(()=>p.launch({approved:true,approvalDigest:p.review.approvalDigest}),/isolation/);
 assert.throws(()=>p.launch({approved:true,approvalDigest:p.review.approvalDigest}),/exact/);
});
test("expired or replaced executable held without synthetic spawn",t=>{
 const f=fixture(t);let now=0,calls=0;const policy={runtimeReviewed:true,spawnProcess:()=>{calls++},now:()=>now};
 let p=prepareProviderACP(f,policy);now=120001;
 assert.throws(()=>p.launch({approved:true,approvalDigest:p.review.approvalDigest}),/fresh/);
 p=prepareProviderACP(f,policy);writeFileSync(f.executable,"changed");
 assert.throws(()=>p.launch({approved:true,approvalDigest:p.review.approvalDigest}),/changed/);assert.equal(calls,0);
});
for(const provider of ["antigravity","grok"])test("synthetic "+provider+" ACP exact argv, clean environment and owned close",async t=>{
 const f=fixture(t,provider),child=fakeChild();let calls=0;
 const p=prepareProviderACP(f,{runtimeReviewed:true,spawnProcess:(path,args,options)=>{
  calls++;assert.equal(path,f.executable);
  assert.deepEqual(args,provider==="antigravity"?["acp","--process-per-session","--sandbox"]:["--no-auto-update","agent","stdio"]);
  assert.equal(options.cwd,f.cwd);assert.equal(options.shell,false);
  assert.deepEqual(Object.keys(options.env).sort(),["HOME","LANG","PATH"]);
  assert.equal(options.env.HOME,f.home);return child;
 }});
 const adapter=p.launch({approved:true,approvalDigest:p.review.approvalDigest});
 assert.deepEqual(await adapter.turn({prompt:"hello"}),{text:"synthetic reply"});assert.equal(calls,1);
 adapter.close();adapter.close();assert.deepEqual(child.kills,["SIGTERM"]);await assert.rejects(adapter.turn({prompt:"hello"}),/unavailable/);
});
