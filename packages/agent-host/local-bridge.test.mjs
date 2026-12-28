import test from "node:test";import assert from "node:assert/strict";import http from "node:http";import {spawn} from "node:child_process";import readline from "node:readline";import {once} from "node:events";
test("native private-pipe protocol selects existing service, optional provider never calls without consent",async()=>{
 let calls=0;const server=http.createServer(async(q,r)=>{calls++;let s="";for await(const c of q)s+=c;assert.equal(JSON.parse(s).model,"existing:1");r.end(JSON.stringify({choices:[{message:{content:"local pipe response"}}]}))});await new Promise(r=>server.listen(0,"127.0.0.1",r));
 const child=spawn(process.execPath,[new URL("./local-bridge.mjs",import.meta.url).pathname],{stdio:["pipe","pipe","pipe"],env:{PATH:"/usr/bin:/bin"}}),lines=readline.createInterface({input:child.stdout});
 const send=async m=>{const pending=once(lines,"line");child.stdin.write(JSON.stringify(m)+"\n");return JSON.parse((await pending)[0])};
 const port=server.address().port;
 try{
 assert.equal((await send({kind:"heartbeat",approved:true})).heartbeat.state,"disconnected");
 assert.equal((await send({kind:"compatible",port,model:"existing:1",approved:true})).heartbeat.state,"failed");
 const connected=await send({kind:"compatible",port,model:"existing:1",approved:true,serviceControlled:true});assert.equal(connected.ok,true);assert.equal(connected.heartbeat.state,"idle");assert.equal(connected.heartbeat.connected,true);
 const done=await send({kind:"prompt",text:"hi",approved:true});assert.equal(done.text,"local pipe response");assert.equal(done.heartbeat.state,"done");assert.equal(done.heartbeat.activity,"prompt");assert.ok(done.heartbeat.sequence>connected.heartbeat.sequence);assert.deepEqual(Object.keys(done.heartbeat).sort(),["activity","connected","sequence","state"]);assert.deepEqual((await send({kind:"heartbeat",approved:true})).heartbeat,done.heartbeat);assert.equal(calls,1);
 assert.equal((await send({kind:"cloud",model:"test",approved:true})).ok,true);
 assert.equal((await send({kind:"prompt",text:"never send",approved:true})).ok,false);
 assert.equal((await send({kind:"prompt",text:"never send",approved:true,meteredApproved:true})).ok,false);
 assert.equal((await send({kind:"disconnect",approved:true})).heartbeat.state,"disconnected");assert.equal(calls,1);
 }finally{const ended=once(child,"exit");child.stdin.end();await ended;lines.close();await new Promise(r=>server.close(r))}
});

test("hardware, optional provider choices and MCP exact call over real private pipe; no cloud or model download",async()=>{
 let calls=0;const server=http.createServer(async(q,r)=>{let s="";for await(const c of q)s+=c;const m=JSON.parse(s);r.setHeader("content-type","application/json");const result=v=>r.end(JSON.stringify({jsonrpc:"2.0",id:m.id,result:v}));if(m.method==="server/discover")return result({capabilities:{tools:{}}});if(m.method==="tools/list")return result({tools:[{name:"echo",description:"Synthetic only",inputSchema:{type:"object"}}]});if(m.method==="tools/call"){calls++;return result({content:[{type:"text",text:m.params.arguments.text}]})}r.statusCode=400;r.end("{}")});
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 const child=spawn(process.execPath,[new URL("./local-bridge.mjs",import.meta.url).pathname],{stdio:["pipe","pipe","pipe"],env:{PATH:"/usr/bin:/bin"}}),lines=readline.createInterface({input:child.stdout});
 const send=async m=>{const pending=once(lines,"line");child.stdin.write(JSON.stringify({...m,approved:true})+"\n");return JSON.parse((await pending)[0])};
 try{
  const options=await send({kind:"provider-options"});assert.equal(options.ok,true);assert.deepEqual(JSON.parse(options.details).map(x=>x.id),["openai","anthropic","gemini","openrouter"]);assert.ok(JSON.parse(options.details).every(x=>!x.byosEnabled));
  const hw=await send({kind:"hardware"});assert.equal(hw.ok,true);assert.ok(JSON.parse(hw.details).hardware.cpuCount>0);assert.equal(JSON.parse(hw.details).cards.length,3);
  assert.equal((await send({kind:"model-pull-start",ticket:"wrong",digest:"wrong"})).ok,false);
  assert.equal((await send({kind:"cloud",provider:"anthropic",model:"synthetic"})).ok,true);
  assert.equal((await send({kind:"prompt",text:"never send"})).ok,false);
  const port=server.address().port;
  assert.equal((await send({kind:"mcp-connect",port,protocol:"2026-07-28"})).ok,false);
  assert.equal((await send({kind:"mcp-connect",port,protocol:"2026-07-28",serviceControlled:true})).ok,true);
  assert.match((await send({kind:"mcp-list"})).text,/echo/);
  const canceled=await send({kind:"mcp-prepare",name:"echo",args:{text:"cancel me"}});assert.equal(canceled.heartbeat.state,"waiting-approval");assert.equal((await send({kind:"mcp-cancel-review"})).heartbeat.state,"idle");const old=JSON.parse(canceled.details);assert.equal((await send({kind:"mcp-call",ticket:old.ticket,digest:old.digest})).ok,false);assert.equal(calls,0);
  const p=await send({kind:"mcp-prepare",name:"echo",args:{text:"synthetic approved call"}});assert.equal(p.ok,true);assert.equal(p.heartbeat.state,"waiting-approval");assert.equal(calls,0);
  const d=JSON.parse(p.details);assert.equal((await send({kind:"mcp-call",ticket:d.ticket,digest:"wrong"})).ok,false);assert.equal(calls,0);
  const result=await send({kind:"mcp-call",ticket:d.ticket,digest:d.digest});assert.match(result.text,/synthetic approved call/);assert.equal(result.heartbeat.state,"done");assert.equal(result.heartbeat.activity,"tool-call");assert.equal(calls,1);
  assert.equal((await send({kind:"mcp-call",ticket:d.ticket,digest:d.digest})).ok,false);
  assert.equal((await send({kind:"mcp-close"})).ok,true);
  assert.equal((await send({kind:"disconnect"})).ok,true);
 }finally{const ended=once(child,"exit");child.stdin.end();await ended;lines.close();await new Promise(r=>server.close(r))}
});

test("native subscription controls fail closed without a protected helper and never silently use a plan",async()=>{
 const child=spawn(process.execPath,[new URL("./local-bridge.mjs",import.meta.url).pathname],{stdio:["pipe","pipe","pipe"],env:{PATH:"/usr/bin:/bin"}}),lines=readline.createInterface({input:child.stdout});
 const send=async m=>{const pending=once(lines,"line");child.stdin.write(JSON.stringify({...m,approved:true})+"\n");return JSON.parse((await pending)[0])};
 try{
  const p=await send({kind:"provider-agent-options"});assert.equal(p.ok,true);assert.deepEqual(JSON.parse(p.details).map(x=>x.id),["antigravity","grok"]);
  assert.equal((await send({kind:"plan-status"})).ok,false);
  assert.equal((await send({kind:"plan-start",eligibleLocal:true})).ok,false);
  assert.equal((await send({kind:"plan-model-select",model:"fixture"})).ok,false);
  assert.equal((await send({kind:"prompt",text:"no selected plan",planApproved:true})).ok,false);
 }finally{const ended=once(child,"exit");child.stdin.end();await ended;lines.close()}
});
