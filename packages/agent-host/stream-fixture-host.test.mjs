import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {encodeStreamRequest,StreamReceiver} from './stream-contract.mjs';
const script=fileURLToPath(new URL('./stream-fixture-host.mjs',import.meta.url));
const binding={turnId:'a'.repeat(32),epoch:'b'.repeat(32)},request={kind:'prompt-stream',version:1,...binding,text:'explicit synthetic Send',approved:true,grants:[]};
const wire=()=>encodeStreamRequest(request,binding);
const launch=(args=['--turn',binding.turnId,binding.epoch])=>spawn(process.execPath,[script,...args],{stdio:['pipe','pipe','pipe'],env:{PATH:'/usr/bin:/bin'}});
async function capture(child){const chunks=[];for await(const part of child.stdout)chunks.push(part);return Buffer.concat(chunks)}
test('actual dedicated fixture child writes only after complete Send and EOF, yields partial before terminal',async()=>{
 const child=launch(),closed=once(child,'close'),r=new StreamReceiver(wire(),binding),events=[];
 child.stdout.on('data',chunk=>events.push(...r.feed(chunk).map(x=>x.kind)));
 child.stdin.write(wire()); // no EOF: child may not issue any response
 await new Promise(resolve=>setTimeout(resolve,100));assert.deepEqual(events,[]);
 child.stdin.end();
 const [status]=await closed;assert.equal(status,0);assert.deepEqual(events,['started','delta','delta','delta','completed']);
 assert.equal(r.finish().text,'Synthetic response — test only.');
});
test('child rejects unapproved, extra bytes, stale epoch and oversized input without output',async()=>{
 for(const [args,input] of [[undefined,Buffer.from(JSON.stringify({...request,approved:false})+'\n')],[undefined,Buffer.concat([wire(),wire()])],[['--turn',binding.turnId,'c'.repeat(32)],wire()],[undefined,Buffer.alloc(12001,65)]]){
  const child=launch(args),closed=once(child,'close');child.stdin.on('error',()=>{});child.stdin.end(input);
  const output=await capture(child);const [code]=await closed;assert.equal(output.length,0);assert.notEqual(code,0);
 }
});
test('actual stopped fixture child cannot complete or commit partial bytes',async()=>{
 const child=launch(),closed=once(child,'close'),r=new StreamReceiver(wire(),binding);child.stdin.end(wire());
 let partial=false;for await(const bytes of child.stdout){
  const events=r.feed(bytes);if(events.some(x=>x.kind==='delta')){partial=true;r.cancel();child.kill('SIGTERM');break}
 }
 const [code,signal]=await closed;assert.equal(partial,true);assert.ok(code!==0||signal);assert.equal(r.finish().status,'cancelled');
});
test('QA idle bridge provides no ordinary provider route',async()=>{
 const child=launch(['--idle']),closed=once(child,'close');child.stdin.end(Buffer.from('{"kind":"prompt","approved":true}\n'));assert.equal((await capture(child)).length,0);assert.notEqual((await closed)[0],0);
});
