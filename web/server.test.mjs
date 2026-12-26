import test from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createGateway} from './server.mjs';
async function run(adapter,fn){
 const probe=createGateway({origin:'http://127.0.0.1:8780',adapter});
 // Choose a free port and pass explicit Host matching configured public origin.
 await new Promise(r=>probe.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+probe.address().port;
 const request=(path,opts={})=>new Promise((resolve,reject)=>{const req=http.request(url+'/sanguine'+path,{method:opts.method??'GET',headers:{host:'127.0.0.1:8780',...opts.headers}},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>{const text=Buffer.concat(chunks).toString();resolve({status:res.statusCode,headers:{get:k=>res.headers[k]},json:async()=>JSON.parse(text),text:async()=>text});});});req.on('error',reject);req.end(opts.body);});
 try{await fn(request);}finally{await new Promise(r=>probe.close(r));}
}
test('unattached gateway fails closed',()=>run(undefined,async request=>{
 assert.equal((await request('/api/status')).status,503);
 assert.equal((await request('/api/board')).status,503);
 const r=await request('/');
 assert.equal(r.status,200);assert.match(r.headers.get('content-security-policy'),/default-src 'none'/);
 assert.match(await r.text(),/Publish a signed post/);
}));
test('public view allowlist strips private fields; missing adapter submission denied',()=>run({status:async()=>({connected:true,secret:'never'}),read:async()=>({posts:[{id:'a',author:'Alice',text:'<script>x</script>',private:'secret'}]})},async request=>{
 assert.deepEqual(await (await request('/api/status')).json(),{connected:true,writeEnabled:false});
 assert.deepEqual(await (await request('/api/board')).json(),{posts:[{id:'a',author:'Alice',text:'<script>x</script>'}]});
 assert.equal((await request('/api/posts',{method:'POST',headers:{origin:'http://127.0.0.1:8780','content-type':'application/json'},body:'{}'})).status,503);
}));
test('signed adapter is authoritative; cross-origin and malformed bodies refused',()=>run({status:async()=>({connected:true}),submit:async e=>e.signature==='fixture'?{accepted:true,id:'a'}:{accepted:false}},async request=>{
 const opts={method:'POST',headers:{origin:'http://127.0.0.1:8780','content-type':'application/json'}};
 assert.equal((await request('/api/posts',{...opts,headers:{...opts.headers,origin:'https://evil.example'},body:'{"signature":"fixture"}'})).status,403);
 assert.equal((await request('/api/posts',{...opts,body:'{}'})).status,422);
 assert.equal((await request('/api/posts',{...opts,body:'[]'})).status,400);
 assert.equal((await request('/api/posts',{...opts,body:JSON.stringify({large:'x'.repeat(16384)})})).status,413);
 assert.equal((await request('/api/posts',{...opts,body:'{"signature":"fixture"}'})).status,201);
}));
test('invalid backend views and unknown host fail closed',()=>run({status:async()=>({connected:true}),read:async()=>({posts:[{id:'a',author:'x',text:[]}]})},async request=>{
 assert.equal((await request('/api/board')).status,502);
 assert.equal((await request('/api/status',{headers:{host:'evil.example'}})).status,421);
}));

test('room params: unavailable adapter returns 503 and projection excludes secrets',async()=>{
 await run(undefined,async request=>assert.equal((await request('/api/params')).status,503));
 const key=Array(32).fill(7),keyHex=Buffer.from(key).toString('hex');
 await run({params:async()=>({room_id:key,moderator:key,writers:[key],next_slots:{[keyHex]:0},secret:'not public'})},async request=>{
  const r=await request('/api/params');assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{room_id:key,moderator:key,writers:[key],next_slots:{[keyHex]:0}});
 });
 await run({params:async()=>({room_id:key,moderator:key,writers:[key],next_slots:{[keyHex]:32}})},async request=>assert.equal((await request('/api/params')).status,502));
});
