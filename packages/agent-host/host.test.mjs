import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {AgentHost,fixtureAdapter,loopbackAdapter} from "./host.mjs";
test("default denied, explicit provider and tool grants, provider switch preserves local transcript",async()=>{
 const h=new AgentHost("3/4 ready"); h.register("one",fixtureAdapter("Demo 1"));h.register("two",fixtureAdapter("Demo 2"));
 await assert.rejects(h.prompt("hi",{approved:true}),/denied/);
 assert.throws(()=>h.select("one"),/denied/); h.select("one",{approved:true});
 await assert.rejects(h.prompt("Summarize workspace",{approved:true}),/tool request denied/);
 await assert.rejects(h.prompt("Summarize workspace",{approved:true,grants:["fs.read"]}),/denied/);
 assert.equal(await h.prompt("Summarize workspace",{approved:true,grants:["workspace.summary"]}),"Demo 1: 3/4 ready");
 h.select("two",{approved:true});assert.equal(await h.prompt("hi",{approved:true}),"Demo 2: received hi");
 assert.equal(h.history.length,2);assert.equal(h.history[0].provider,"one");
});
test("unknown tool, repeated tool, oversized prompt and concurrent admission rejected",async()=>{
 const h=new AgentHost("summary");
 h.register("bad",{async turn(){return {tool:"filesystem.read"}}});h.select("bad",{approved:true});
 await assert.rejects(h.prompt("read",{approved:true,grants:["workspace.summary"]}),/denied/);
 h.register("repeat",{async turn(){return {tool:"workspace.summary"}}});h.select("repeat",{approved:true});
 await assert.rejects(h.prompt("read",{approved:true,grants:["workspace.summary"]}),/round limit/);
 await assert.rejects(h.prompt("x".repeat(9000),{approved:true}),/invalid/);
 let release;h.register("slow",{turn:()=>new Promise(r=>release=r)});h.select("slow",{approved:true});
 const work=h.prompt("hello",{approved:true});
 assert.throws(()=>h.select("bad",{approved:true}),/denied/);
 await assert.rejects(h.prompt("other",{approved:true}),/denied/);
 release({text:"ok"});await work;
});
test("actual loopback HTTP protocol, one explicitly granted synthetic tool",async()=>{
 const calls=[];const server=http.createServer(async(req,res)=>{
  assert.equal(req.url,"/v1/chat/completions");assert.equal(req.method,"POST");
  let data="";for await(const c of req)data+=c;const body=JSON.parse(data);calls.push(body);
  const message=body.messages.length===1?{tool_calls:[{id:"tool_1",type:"function",function:{name:"workspace_summary",arguments:"{}"}}]}:{content:"Fixture read: "+body.messages.at(-1).content};
  res.setHeader("content-type","application/json");res.end(JSON.stringify({choices:[{message}]}));
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 try{
  const h=new AgentHost("synthetic approved context");h.register("local",loopbackAdapter({port:server.address().port,model:"synthetic-fixture"}));h.select("local",{approved:true});
  await assert.rejects(h.prompt("private question",{approved:true}),/denied/);
  assert.equal(calls.length,1);assert.equal(calls[0].messages.length,1);
  assert.equal(await h.prompt("read",{approved:true,grants:["workspace.summary"]}),"Fixture read: synthetic approved context");
  assert.equal(calls.length,3);assert.deepEqual(calls[1].messages,[{role:"user",content:"read"}]);
  assert.equal(calls[2].messages.at(-1).content,"synthetic approved context");
 }finally{await new Promise(r=>server.close(r))}
});
test('adversarial pending turn cannot gain grants or dispatch second tool after disconnect', async()=>{
 const h=new AgentHost('synthetic private context');let release,calls=0;h.register('x',{turn(){calls++;return new Promise(r=>release=r)}});h.select('x',{approved:true});
 const grants=[],work=h.prompt('question',{approved:true,grants});grants.push('workspace.summary');release({tool:'workspace.summary'});await assert.rejects(work,/denied/);assert.equal(calls,1);
 const work2=h.prompt('question',{approved:true,grants:['workspace.summary']});h.disconnect();release({tool:'workspace.summary'});await assert.rejects(work2,/disconnected/);assert.equal(calls,2);assert.deepEqual(h.history,[]);
});
