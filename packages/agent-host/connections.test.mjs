import test from "node:test";import assert from "node:assert/strict";import http from "node:http";import {PassThrough} from "node:stream";
import {createConnections} from "./connections.mjs";
test("existing compatible endpoint requires explicit owner trust; no automatic install",async()=>{
 const server=http.createServer(async(q,r)=>{let s="";for await(const c of q)s+=c;const body=JSON.parse(s);assert.equal(body.model,"installed:1");assert.equal(body.messages.length,1);r.end(JSON.stringify({choices:[{message:{content:"existing service reply"}}]}))});
 await new Promise(r=>server.listen(0,"127.0.0.1",r));try{
 const c=createConnections("synthetic"),port=server.address().port;
 assert.throws(()=>c.connectCompatible({port,model:"installed:1",approved:true}),/trust/);
 c.connectCompatible({port,model:"installed:1",approved:true,serviceControlled:true});
 assert.equal(await c.send("hello",{approved:true}),"existing service reply");
 c.disconnect();await assert.rejects(c.send("hello",{approved:true}),/denied/);
 }finally{await new Promise(r=>server.close(r))}
});
test("BYOK exact endpoint and per-turn metered consent; no real key or remote request",async()=>{
 let count=0,credentialReads=0;const c=createConnections("synthetic");
 const withSecret=async fn=>{credentialReads++;return fn("synthetic-only-key")};
 const transport=async(url,opt)=>{count++;assert.equal(url,"https://api.openai.com/v1/chat/completions");assert.equal(opt.redirect,"error");assert.equal(opt.headers.authorization,"Bearer synthetic-only-key");const body=JSON.parse(opt.body);assert.equal(body.messages.length,1);assert.equal(body.tools,undefined);return new Response(JSON.stringify({choices:[{message:{content:"synthetic cloud wire reply"}}]}))};
 assert.throws(()=>c.connectBYOK({provider:"other",model:"test",approved:true,withSecret,transport}),/provider/);
 c.connectBYOK({provider:"openai",model:"test",approved:true,withSecret,transport});
 await assert.rejects(c.send("hello",{approved:true}),/metered/);assert.equal(credentialReads,0);
 assert.equal(await c.send("hello",{approved:true,meteredApproved:true}),"synthetic cloud wire reply");assert.equal(count,1);
 await assert.rejects(c.send("hello",{approved:true,meteredApproved:true,grants:["workspace.summary"]}),/grants/);
 assert.equal(count,1);assert.ok(!JSON.stringify(c.history()).includes("synthetic-only-key"));
});
test("ACP existing stream explicit isolation and no grant",async()=>{
 const input=new PassThrough(),output=new PassThrough(),c=createConnections("synthetic");let denied=false;
 assert.throws(()=>c.connectACP({input,output,cwd:"/synthetic",approved:true}),/isolated/);
 output.on("data",chunk=>{const m=JSON.parse(chunk.toString());if(m.id===700){denied=m.error?.code===-32601;return}if(m.method==="initialize")input.write(JSON.stringify({jsonrpc:"2.0",id:m.id,result:{protocolVersion:1,authMethods:[]}})+"\n");
 else if(m.method==="session/new")input.write(JSON.stringify({jsonrpc:"2.0",id:m.id,result:{sessionId:"fixture"}})+"\n");
 else if(m.method==="session/prompt"){input.write(JSON.stringify({jsonrpc:"2.0",id:700,method:"fs/read_text_file",params:{path:"/synthetic"}})+"\n");input.write(JSON.stringify({jsonrpc:"2.0",method:"session/update",params:{sessionId:"fixture",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"existing ACP fixture"}}}})+"\n");input.write(JSON.stringify({jsonrpc:"2.0",id:m.id,result:{stopReason:"end_turn"}})+"\n")}
 });
 c.connectACP({input,output,cwd:"/synthetic",approved:true,isolated:true});
 await assert.rejects(c.send("hello",{approved:true,grants:["workspace.summary"]}),/grants/);
 assert.equal(await c.send("hello",{approved:true}),"existing ACP fixture");assert.equal(denied,true);
 input.destroy();output.destroy();
});

test("actual private Unix ACP transport connects and disconnects user-owned fixture",async t=>{
 const {mkdtemp,chmod,rm,mkdir}=await import("node:fs/promises"),{tmpdir}=await import("node:os"),{join}=await import("node:path"),{createServer}=await import("node:net");
 const d=await mkdtemp(join(tmpdir(),"p-acp-"));const path=join(d,"a.sock"),cwd=join(d,"session");await mkdir(cwd,{mode:0o700});
 let closed=false;const server=createServer(socket=>{socket.on("close",()=>{closed=true});let buf="";socket.on("data",chunk=>{buf+=chunk;while(buf.includes("\n")){const i=buf.indexOf("\n"),m=JSON.parse(buf.slice(0,i));buf=buf.slice(i+1);const send=x=>socket.write(JSON.stringify(x)+"\n");
 if(m.method==="initialize")send({jsonrpc:"2.0",id:m.id,result:{protocolVersion:1,authMethods:[]}});else if(m.method==="session/new")send({jsonrpc:"2.0",id:m.id,result:{sessionId:"local"}});else if(m.method==="session/prompt"){send({jsonrpc:"2.0",method:"session/update",params:{sessionId:"local",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"actual socket fixture"}}}});send({jsonrpc:"2.0",id:m.id,result:{stopReason:"end_turn"}})}
 }})});await new Promise(r=>server.listen(path,r));await chmod(path,0o600);
 const c=createConnections("synthetic");try{
 await assert.rejects(c.connectUnixACP({socketPath:path,cwd,approved:true}),/trust/);
 await c.connectUnixACP({socketPath:path,cwd,approved:true,serviceControlled:true});
 assert.equal(await c.send("hello",{approved:true}),"actual socket fixture");c.disconnect();
 for(let i=0;i<20&&!closed;i++)await new Promise(r=>setTimeout(r,10));assert.equal(closed,true);
 }finally{c.disconnect();await new Promise(r=>server.close(r));await rm(d,{recursive:true,force:true})}
});
test('asynchronous model discovery cannot reselect after disconnect or a newer selection', async()=>{
 let ready,release;const started=new Promise(r=>ready=r),blocked=new Promise(r=>release=r),digest='a'.repeat(64);
 const server=http.createServer(async(q,r)=>{if(q.url==='/api/status'){ready();await blocked;r.end(JSON.stringify({cloud:{disabled:true}}))}else{r.end(JSON.stringify({models:[{name:'fixture',digest,size:1}]}))}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const c=createConnections('synthetic');
 try{const work=c.connectOllama({port:server.address().port,model:'fixture',digest,approved:true});await started;c.disconnect();release();await assert.rejects(work,/selection changed/);await assert.rejects(c.send('never',{approved:true}),/denied/)}finally{release();await new Promise(r=>server.close(r))}
});
test('repeated connection selection does not retain obsolete provider slots or require app restart',()=>{
 const c=createConnections('fixture');for(let i=0;i<160;i++){c.connectCompatible({port:9999,model:'user-local',approved:true,serviceControlled:true});c.disconnect()}assert.equal(c.history().length,0)
});
