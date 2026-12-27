import test from 'node:test';
import assert from 'node:assert/strict';
import {scanHardware,recommendModels,createModelPullController} from './hardware.mjs';
const GiB=1024**3, localDigest='d'.repeat(64);
const good={platform:'darwin',arch:'arm64',totalMemoryBytes:32*GiB,availableMemoryBytes:20*GiB,diskFreeBytes:40*GiB,diskScope:'fixture'};
function fixture({hardware=good,frames='{"status":"pulling","total":1400000000,"completed":1000}\n{"status":"success"}\n'}={}){
 let t=10000,installed=[],calls=[];
 const controller=createModelPullController({port:11434,now:()=>t,scan:async()=>hardware,
  discover:async(port,{approved})=>{assert.equal(port,11434);assert.equal(approved,true);return installed},
  request:async(url,opts)=>{calls.push({url,opts});installed=[{name:'qwen3:1.7b',digest:localDigest,size:1400000000}];return new Response(frames)}});
 return {controller,calls,advance:n=>{t+=n},install:v=>{installed=v}};
}
test('actual hardware scanner exposes only sanitized local estimates',async()=>{
 const h=await scanHardware();assert.ok(Number.isSafeInteger(h.cpuCount)&&h.cpuCount>0);assert.ok(h.totalMemoryBytes>0);
 assert.equal(h.accelerationVerified,false);assert.ok(!('hostname'in h)&&!('modelDirectory'in h)&&!('username'in h));
 assert.ok(recommendModels(h).every(m=>m.estimated&&m.source.startsWith('https://ollama.com/library/')));
});
test('conservative recommendation rejects unknown and inadequate hardware',()=>{
 assert.equal(recommendModels(good).filter(x=>x.recommended).length,3);
 const low=recommendModels({...good,totalMemoryBytes:7*GiB,availableMemoryBytes:4*GiB});
 assert.deepEqual(low.filter(x=>x.recommended).map(x=>x.id),['qwen3:1.7b']);
 assert.ok(recommendModels({...good,diskFreeBytes:null}).every(x=>!x.recommended));
});
test('curated pull exact consent, one-use ticket and local post-pull digest (no network)',async()=>{
 const f=fixture(),c=f.controller;
 await assert.rejects(c.prepare('qwen3:1.7b'),/approval/);
 await assert.rejects(c.prepare('remote:cloud',{approved:true}),/uncurated/);
 const p=await c.prepare('qwen3:1.7b',{approved:true});
 assert.equal(p.downloadBytes,1400000000);assert.equal(f.calls.length,0);
 await assert.rejects(c.pull({...p,approved:false}),/approval/);
 await assert.rejects(c.pull({ticket:p.ticket,digest:'0'.repeat(64),approved:true}),/mismatched/);
 const r=await c.pull({ticket:p.ticket,digest:p.digest,approved:true});
 assert.deepEqual(r,{modelId:'qwen3:1.7b',digest:localDigest,sizeBytes:1400000000,readyForExplicitConnection:true});
 assert.equal(f.calls[0].url,'http://127.0.0.1:11434/api/pull');
 assert.equal(f.calls[0].opts.redirect,'error');
 assert.deepEqual(JSON.parse(f.calls[0].opts.body),{model:'qwen3:1.7b',insecure:false,stream:true});
 await assert.rejects(c.pull({...p,approved:true}),/stale/);assert.equal(f.calls.length,1);
 await assert.rejects(c.prepare('qwen3:1.7b',{approved:true}),/already installed/);
});
test('expiry, canceled preparation and disk bounds never submit download',async()=>{
 const f=fixture(),c=f.controller,p=await c.prepare('qwen3:1.7b',{approved:true});
 f.advance(300001);await assert.rejects(c.pull({...p,approved:true}),/stale/);
 const fresh=await c.prepare('qwen3:1.7b',{approved:true});c.cancel();await assert.rejects(c.pull({...fresh,approved:true}),/stale/);assert.equal(f.calls.length,0);
 const low=fixture({hardware:{...good,diskFreeBytes:1000}});await assert.rejects(low.controller.prepare('qwen3:1.7b',{approved:true}),/estimates/);assert.equal(low.calls.length,0);
});
test('invalid progress, oversize and no completion fail closed (no download)',async()=>{
 for(const frames of ['{"status":"pulling","total":7000000000,"completed":1}\n','{"status":"pulling","total":1400000000,"completed":1}\n','{"error":"synthetic fail","status":"failed"}\n']){
  const f=fixture({frames}),p=await f.controller.prepare('qwen3:1.7b',{approved:true});
  await assert.rejects(f.controller.pull({...p,approved:true}));assert.equal(f.controller.progress().state,'failed');
 }
});
