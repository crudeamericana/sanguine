import test from "node:test";import assert from "node:assert/strict";import http from "node:http";
import {discoverOllama,ollamaAdapter} from "./ollama.mjs";import {AgentHost} from "./host.mjs";
const digest="a".repeat(64),model="synthetic:1";
async function server(handler,fn){const s=http.createServer(handler);await new Promise(r=>s.listen(0,"127.0.0.1",r));try{await fn(s.address().port)}finally{await new Promise(r=>s.close(r))}}
function res(r,b){r.setHeader("content-type","application/json");r.end(JSON.stringify(b))}
const rows={models:[{name:model,digest,size:123},{name:"remote:1",digest,size:123,remote_host:"https://example.invalid"},{name:"bad:cloud",digest,size:123}]};
test("local discovery explicit, remote models excluded and cloud disabled required",async()=>{
 let disabled=true;await server((q,r)=>res(r,q.url==="/api/status"?{cloud:{disabled}}:rows),async port=>{
  await assert.rejects(discoverOllama(port),/denied/);
  assert.deepEqual(await discoverOllama(port,{approved:true}),[{name:model,digest,size:123}]);
  disabled=false;await assert.rejects(discoverOllama(port,{approved:true}),/cloud/);
 })
});
test("actual local HTTP protocol, approved model digest and private tool grant",async()=>{
 const calls=[];let current=digest;
 await server(async(q,r)=>{
  if(q.url==="/api/status")return res(r,{cloud:{disabled:true}});
  if(q.url==="/api/tags")return res(r,{models:[{name:model,digest:current,size:123}]});
  if(q.url==="/api/show")return res(r,{capabilities:["completion","tools"]});
  let data="";for await(const c of q)data+=c;const m=JSON.parse(data);calls.push(m);
  res(r,{model,done:true,prompt_eval_count:12,eval_count:3,message:m.messages.length===1?{tool_calls:[{function:{name:"workspace_summary",arguments:{}}}]}:{content:"Read "+m.messages.at(-1).content}});
 },async port=>{
  const a=ollamaAdapter({port,model,digest}),h=new AgentHost("synthetic context");h.register("local",a);h.select("local",{approved:true});
  await assert.rejects(h.prompt("read",{approved:true}),/denied/);assert.equal(calls.length,1);
  assert.equal(await h.prompt("read",{approved:true,grants:["workspace.summary"]}),"Read synthetic context");
  assert.equal(calls.length,3);assert.deepEqual(a.usage,{promptTokens:12,outputTokens:3});assert.deepEqual(calls[1].messages,[{role:"user",content:"read"}]);
  current="b".repeat(64);await assert.rejects(h.prompt("read",{approved:true}),/changed/);
 })
});
test("remote metadata rejected before prompt, redirects refused",async()=>{
 await server((q,r)=>{
  if(q.url==="/api/status")return res(r,{cloud:{disabled:true}});
  if(q.url==="/api/tags")return res(r,rows);
  if(q.url==="/api/show")return res(r,{remote_host:"https://example.invalid",capabilities:["completion"]});
  throw Error("prompt must not be sent");
 },async port=>await assert.rejects(ollamaAdapter({port,model,digest}).turn({prompt:"test"}),/not approved/))
});
test("discovery cannot follow HTTP redirect",async()=>{await server((q,r)=>{r.statusCode=302;r.setHeader("Location","http://127.0.0.1:1/api/status");r.end()},async port=>await assert.rejects(discoverOllama(port,{approved:true})))})
