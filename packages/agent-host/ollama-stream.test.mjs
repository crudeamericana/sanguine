import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {localStreamCandidate} from './ollama-stream.mjs';
import {encodeStreamRequest,StreamReceiver} from './stream-contract.mjs';
const model='synthetic:1',digest='a'.repeat(64),binding={turnId:'1'.repeat(32),epoch:'2'.repeat(32)};
const req=encodeStreamRequest({kind:'prompt-stream',version:1,...binding,text:'Hi',approved:true,grants:[]},binding);
const row=(content,done=false)=>({model,message:{role:'assistant',content},done,...(done?{done_reason:'stop',prompt_eval_count:5,eval_count:2}:{})});
const line=r=>JSON.stringify(r)+'\n';
async function fixture(run,{chat,check}={}){
 const calls=[];let request;
 const s=http.createServer(async(q,r)=>{
  calls.push(q.url);
  if(q.url==='/api/chat'){
   const pieces=[];for await(const c of q)pieces.push(c);request=JSON.parse(Buffer.concat(pieces));
   r.setHeader('content-type','application/x-ndjson');
   if(chat)return chat(r);
   r.end(line(row('Hi '))+line(row('🌊'))+line(row('',true)));return;
  }
  const value=check?.(q.url,calls)??(q.url==='/api/status'?{cloud:{disabled:true}}:q.url==='/api/tags'?{models:[{name:model,digest,size:123}]}:{capabilities:['completion','tools']});
  r.end(JSON.stringify(value));
 });
 await new Promise((resolve,reject)=>s.listen(0,'127.0.0.1',resolve).once('error',reject));
 try{await run({make:(opts={})=>localStreamCandidate({port:s.address().port,model,digest,streamingApproved:true,isCurrent:()=>true,...opts}),calls,request:()=>request})}
 finally{s.closeAllConnections();await new Promise(resolve=>s.close(resolve))}
}
async function collect(a){const receiver=new StreamReceiver(req,binding);for await(const frame of a.stream(req,binding))receiver.feed(frame);return receiver.finish()}
test('local verified stream is explicit Send only, no tools, exact Unicode output and bounded metrics',async()=>fixture(async({make,calls,request})=>{
 const a=make();assert.deepEqual(calls,[]);const result=await collect(a);assert.equal(result.text,'Hi 🌊');
 assert.deepEqual(calls,['/api/status','/api/tags','/api/show','/api/chat','/api/status','/api/tags','/api/show']);
 assert.deepEqual(request(),{model,messages:[{role:'user',content:'Hi'}],stream:true,think:false,keep_alive:0,options:{num_ctx:2048,num_predict:128,temperature:0}});
 assert.ok(a.metrics.firstValidatedDeltaMs>=0);assert.ok(a.metrics.completedMs>=a.metrics.firstValidatedDeltaMs);assert.equal(a.metrics.outputTokens,2);
}));
test('opt-in, stale binding and malformed Send deny all requests',async()=>fixture(async({make,calls})=>{
 assert.throws(()=>make({streamingApproved:false}));await assert.rejects(collect(make({isCurrent:()=>false})));
 await assert.rejects(make().stream(Buffer.from('{}\n'),binding).next());assert.deepEqual(calls,[]);
}));
for(const [label,check] of [
 ['cloud enabled',p=>p==='/api/status'?{cloud:{disabled:false}}:undefined],
 ['changed digest',p=>p==='/api/tags'?{models:[{name:model,digest:'b'.repeat(64),size:1}]}:undefined],
 ['remote metadata',p=>p==='/api/show'?{remote_host:'',capabilities:['completion']}:undefined],
])test('local preflight rejects '+label,async()=>fixture(async({make,calls})=>{await assert.rejects(collect(make()));assert.ok(!calls.includes('/api/chat'))},{check}));
for(const [label,out] of [
 ['missing terminal',line(row('partial'))],
 ['extra row after terminal',line(row('partial'))+line(row('',true))+line(row('bad'))],
 ['foreign model',line({...row('partial'),model:'other'})],
 ['tool output',line({...row('x'),message:{role:'assistant',content:'x',tool_calls:[]}})],
 ['duplicate field',line(row('x')).replace('"done":false','"done":true,"done":false')],
 ['bad UTF8',Buffer.from([0xff,10])],
 ['oversize delta',line(row('a'.repeat(1025)))],
 ['missing usage',line(row('x'))+line({...row('',true),eval_count:null})],
])test('local stream fails closed on '+label,async()=>fixture(async({make})=>{const a=make();assert.equal((await collect(a)).status,'failed');assert.equal(a.metrics,null)},{chat:r=>r.end(out)}));
test('local stream fragmented UTF8, partial before completion, no concurrent turn',async()=>fixture(async({make})=>{
 const a=make(),iter=a.stream(req,binding);await iter.next();const partial=await iter.next();assert.match(partial.value.toString(),/🌊/);assert.equal(a.metrics,null);await assert.rejects(a.stream(req,binding).next());const terminal=await iter.next();assert.match(terminal.value.toString(),/completed/);await iter.next();
},{chat:r=>{const b=Buffer.from(line(row('🌊')));const at=b.indexOf(0xf0);r.write(b.subarray(0,at+2));setTimeout(()=>{r.write(b.subarray(at+2));setTimeout(()=>r.end(line(row('',true))),25)},5)}}));
test('cancel and stale revision prevent completed result and discard metrics',async()=>fixture(async({make})=>{
 let current=true;const a=make({isCurrent:()=>current});const iter=a.stream(req,binding);await iter.next();await iter.next();current=false;const cancelled=await iter.next();assert.match(cancelled.value.toString(),/cancelled/);await iter.next();assert.equal(a.metrics,null);
 const b=make();const i=b.stream(req,binding);await i.next();await i.next();b.cancel();assert.match((await i.next()).value.toString(),/cancelled/);await i.next();assert.equal(b.metrics,null);
}));
test('changed identity after response blocks exact completion',async()=>fixture(async({make})=>{const a=make();assert.equal((await collect(a)).status,'failed');assert.equal(a.metrics,null)},{check:(p,c)=>p==='/api/tags'&&c.includes('/api/chat')?{models:[]}:undefined}));
test('deadline includes stalled provider body and yields no successful metrics',async()=>fixture(async({make})=>{const a=make({deadlineMs:250});assert.equal((await collect(a)).status,'failed');assert.equal(a.metrics,null)},{chat:r=>{r.write(line(row('partial')))}}));
test('redirect denied rather than forwarding prompt to different endpoint',async()=>fixture(async({make,calls})=>{assert.equal((await collect(make())).status,'failed');assert.deepEqual(calls,['/api/status','/api/tags','/api/show','/api/chat'])},{chat:r=>{r.statusCode=307;r.setHeader('Location','http://127.0.0.1:1/never');r.end()}}));
