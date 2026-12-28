import test from "node:test";import assert from "node:assert/strict";import {PassThrough} from "node:stream";
import {acpAdapter} from "./acp.mjs";import {AgentHost} from "./host.mjs";
test("ACP v1 real duplex JSON-RPC transport, privilege requests denied",async()=>{
 const input=new PassThrough(),output=new PassThrough(),sent=[];
 let buf="";
 const respond=(m)=>input.write(JSON.stringify(m)+"\n");
 output.on("data",chunk=>{
  buf+=chunk;
  while(buf.includes("\n")){
   const i=buf.indexOf("\n"),m=JSON.parse(buf.slice(0,i));buf=buf.slice(i+1);sent.push(m);
   if(m.method==="initialize"){
    assert.deepEqual(m.params.clientCapabilities,{});
    respond({jsonrpc:"2.0",id:m.id,result:{protocolVersion:1,authMethods:[]}});
   }else if(m.method==="session/new"){
    assert.deepEqual(m.params.mcpServers,[]);
    respond({jsonrpc:"2.0",id:m.id,result:{sessionId:"synthetic-session"}});
   }else if(m.method==="session/prompt"){
    const id=m.id;
    queueMicrotask(()=>{
     respond({jsonrpc:"2.0",id:999,method:"fs/read_text_file",params:{path:"/private/synthetic"}});
     respond({jsonrpc:"2.0",id:998,method:"session/request_permission",params:{}});
     respond({jsonrpc:"2.0",method:"session/update",params:{sessionId:"synthetic-session",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"Synthetic ACP response"}}}});
     respond({jsonrpc:"2.0",id,result:{stopReason:"end_turn"}});
    });
   }
  }
 });
 try{
  const h=new AgentHost("synthetic summary");h.register("acp",acpAdapter({input,output,cwd:"/synthetic"}));h.select("acp",{approved:true});
  assert.equal(await h.prompt("hello",{approved:true}),"Synthetic ACP response");
  assert.equal(sent.find(x=>x.id===999).error.code,-32601);
  assert.equal(sent.find(x=>x.id===998).result.outcome.outcome,"cancelled");
 }finally{input.destroy();output.destroy()}
});
test('ACP disconnect during initialize cancels immediately; concurrent startup and invalid prompts denied',async()=>{
 const input=new PassThrough(),output=new PassThrough();const a=acpAdapter({input,output,cwd:'/synthetic'});let sent=0;output.on('data',()=>sent++);
 await assert.rejects(a.turn({prompt:'x'.repeat(9000)}),/not allowed/);const first=a.turn({prompt:'ok'});await assert.rejects(a.turn({prompt:'second'}),/not allowed/);assert.equal(sent,1);a.cancel();await assert.rejects(first,/disconnected/);assert.equal(input.destroyed,true);assert.equal(output.destroyed,true)
});
