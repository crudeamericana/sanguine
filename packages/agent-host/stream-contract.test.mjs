import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {STREAM_LIMITS as L,encodeStreamRequest,decodeStreamRequest,encodeStreamFrame,decodeStreamFrame,completedProof,StreamReceiver} from './stream-contract.mjs';
import {syntheticStream} from './stream-fixture.mjs';
const bind={turnId:'a'.repeat(32),epoch:'b'.repeat(32)};
const request=(extra={})=>({kind:'prompt-stream',version:1,...bind,text:'explicit user Send',approved:true,grants:[],...extra});
const req=()=>encodeStreamRequest(request(),bind);
const raw=v=>Buffer.from(JSON.stringify(v)+'\n');
const f=(seq,kind,extra={})=>encodeStreamFrame({version:1,...bind,seq,kind,...extra},bind);
const done=(seq,text)=>f(seq,'completed',completedProof(text));
const rx=(opts)=>new StreamReceiver(req(),bind,opts);
const feed=(r,...frames)=>r.feed(Buffer.concat(frames));
const frameKind=(b)=>decodeStreamFrame(b,bind).kind;

test('approved Send is exact typed text-only, correct trusted turn/epoch, immutable decode',()=>{
 const r=decodeStreamRequest(req(),bind);assert.deepEqual(r,request());assert.ok(Object.isFrozen(r)&&Object.isFrozen(r.grants));
 for(const extra of [{approved:false},{grants:['workspace.summary']},{key:'secret'},{kind:'prompt'},{version:2},{turnId:'c'.repeat(32)},{epoch:'c'.repeat(32)},{text:'   '},{text:'\ud800'},{text:'é'.repeat(4097)}]){
  assert.throws(()=>encodeStreamRequest(request(extra),bind),/Agent stream/);assert.throws(()=>decodeStreamRequest(raw(request(extra)),bind),/Agent stream/);
 }
 assert.throws(()=>decodeStreamRequest(req(),{...bind,epoch:'c'.repeat(32)}),/stale/);
 assert.throws(()=>new StreamReceiver(raw(request({approved:false})),bind),/approved/);
});
test('canonical request rejects duplicate fields, alternate escaping, whitespace, missing LF and malformed UTF8',()=>{
 const s=req().toString();
 for(const b of [s.replace('"approved":true','"approved":false,"approved":true'),s.replace('"kind"',' "kind"'),s.replace('explicit','\\u0065xplicit'),s.replace('\n','\r\n'),s.slice(0,-1),'\uFEFF'+s,s+s])assert.throws(()=>decodeStreamRequest(Buffer.from(b),bind),/Agent stream/);
 assert.throws(()=>decodeStreamRequest(Buffer.concat([Buffer.from([0xc0,0xaf]),Buffer.from('\n')]),bind),/UTF-8/);
 assert.throws(()=>decodeStreamRequest(Buffer.alloc(L.requestBytes+1),bind),/size/);
});
test('frame closed schema/canonical encoding rejects arbitrary details and foreign revision',()=>{
 const valid=f(0,'started');assert.equal(frameKind(valid),'started');
 for(const o of [{version:2},{kind:'tool-call'},{epoch:'c'.repeat(32)},{seq:1.2},{seq:256},{key:'no'},{details:'raw error'}])assert.throws(()=>encodeStreamFrame({version:1,...bind,seq:0,kind:'started',...o},bind),/Agent stream/);
 assert.throws(()=>decodeStreamFrame(Buffer.from(valid.toString().replace('"seq":0','"seq":1,"seq":0')),bind),/noncanonical/);
 assert.throws(()=>f(1,'failed',{code:'raw secret'}),/failure code/);
 assert.throws(()=>f(1,'delta',{text:'é'.repeat(513)}),/invalid text/);
 assert.throws(()=>f(1,'delta',{text:'\ud800'}),/invalid text/);
});
test('receiver reconstructs arbitrary fragmented UTF8, multiple frames and exact terminal at clean EOF only',()=>{
 const r=rx(),wire=Buffer.concat([f(0,'started'),f(1,'delta',{text:'Hello ' }),f(2,'delta',{text:'🌴é'}),done(3,'Hello 🌴é')]);const events=[];
 for(const byte of wire)events.push(...r.feed(Uint8Array.of(byte)));
 assert.deepEqual(events.map(x=>x.kind),['started','delta','delta','completed']);
 assert.deepEqual(r.finish(),{...bind,status:'completed',text:'Hello 🌴é',...completedProof('Hello 🌴é')});
 assert.throws(()=>r.finish(),/already finished/);assert.throws(()=>r.feed(f(0,'started')),/closed/);
 const merged=rx();assert.equal(merged.feed(wire).length,4);assert.equal(merged.finish().text,'Hello 🌴é');
});
test('no successful final output without exact terminal and EOF',()=>{
 const r=rx();feed(r,f(0,'started'),f(1,'delta',{text:'partial'}));assert.throws(()=>r.finish(),/missing terminal/);
 const r2=rx();feed(r2,f(0,'started'),f(1,'delta',{text:'x'}));assert.throws(()=>r2.feed(done(2,'y')),/proof mismatch/);assert.throws(()=>r2.finish(),/invalid/);
 const r3=rx();feed(r3,f(0,'started'),f(1,'delta',{text:'x'}));assert.throws(()=>r3.feed(f(2,'completed',{bytes:2,sha256:completedProof('x').sha256})),/proof mismatch/);
 const r4=rx();feed(r4,f(0,'started'),f(1,'delta',{text:'x'}));r4.feed(done(2,'x').subarray(0,-1));assert.throws(()=>r4.finish(),/unfinished/);
});
test('terminal followed by duplicate, extra frame or trailing byte poisons receiver',()=>{
 for(const suffix of [done(2,'x'),f(3,'delta',{text:'late'}),Buffer.from(' ')]){
  const r=rx();assert.throws(()=>feed(r,f(0,'started'),f(1,'delta',{text:'x'}),done(2,'x'),suffix),/after terminal/);assert.throws(()=>r.finish(),/invalid/);
 }
 const r=rx();feed(r,f(0,'started'),f(1,'delta',{text:'x'}),done(2,'x'));assert.throws(()=>r.feed(Buffer.from('x')),/after terminal/);assert.throws(()=>r.finish(),/invalid/);
});
test('missing start, sequence gap/replay/reordering and crossed session fail closed',()=>{
 const foreign={...bind,epoch:'c'.repeat(32)};
 for(const frames of [[f(0,'delta',{text:'x'})],[f(1,'started')],[f(0,'started'),f(1,'started')],[f(0,'started'),f(2,'delta',{text:'x'})],[f(0,'started'),f(1,'delta',{text:'x'}),f(1,'delta',{text:'x'})],[f(0,'started'),encodeStreamFrame({version:1,...foreign,seq:1,kind:'delta',text:'x'},foreign)]]){
  const r=rx();assert.throws(()=>feed(r,...frames),/Agent stream/);assert.throws(()=>r.finish(),/invalid/);
 }
});
test('frame bytes, aggregate text, malformed input and total frame count bounded',()=>{
 const r=rx();r.feed(f(0,'started'));for(let i=1;i<=8;i++)r.feed(f(i,'delta',{text:'é'.repeat(512)}));
 assert.throws(()=>r.feed(f(9,'delta',{text:'a'})),/aggregate/);assert.throws(()=>r.finish(),/invalid/);
 const r2=rx();assert.throws(()=>r2.feed(Buffer.alloc(L.frameBytes+1,65)),/frame exceeds/);
 const r3=rx();assert.throws(()=>r3.feed(Buffer.alloc(L.frameBytes*L.frames+1)),/wire byte budget/);
 const r4=rx();r4.feed(f(0,'started'));assert.throws(()=>r4.feed(Buffer.from([0xff,10])),/UTF-8/);
 const r5=rx();r5.feed(f(0,'started'));for(let i=1;i<255;i++)r5.feed(f(i,'delta',{text:'x'}));r5.feed(done(255,'x'.repeat(254)));assert.equal(r5.finish().bytes,254);
 const r6=rx();r6.feed(f(0,'started'));for(let i=1;i<=255;i++)r6.feed(f(i,'delta',{text:'x'}));assert.throws(()=>r6.finish(),/missing terminal/);
});
test('failed or cancelled remote terminal never commits partial text or raw error',()=>{
 for(const kind of ['failed','cancelled']){
  const r=rx();feed(r,f(0,'started'),f(1,'delta',{text:'partial'}),f(2,kind,kind==='failed'?{code:'unavailable'}:{}));
  const result=r.finish();assert.equal(result.status,kind);assert.equal('text' in result,false);
 }
});
test('local cancellation wins over pending bytes and exact terminal before EOF',()=>{
 for(const frames of [[f(0,'started'),f(1,'delta',{text:'partial'})],[f(0,'started'),f(1,'delta',{text:'x'}),done(2,'x')]]){
  const r=rx();feed(r,...frames);r.cancel();assert.throws(()=>r.feed(f(2,'cancelled')),/closed/);assert.deepEqual(r.finish(),{...bind,status:'cancelled'});assert.throws(()=>r.finish(),/finished/);
 }
});
test('monotonic deadline enforced during consume and before commit, never successful on rollback',()=>{
 let time=0;const r=rx({clock:()=>time,deadlineMs:10});r.feed(f(0,'started'));time=10;assert.throws(()=>r.feed(f(1,'delta',{text:'x'})),/deadline/);
 let now=1;const r2=rx({clock:()=>now,deadlineMs:10});feed(r2,f(0,'started'),f(1,'delta',{text:'x'}),done(2,'x'));now=11;assert.throws(()=>r2.finish(),/deadline/);
 let tick=20;const r3=rx({clock:()=>tick});r3.feed(f(0,'started'));tick=19;assert.throws(()=>r3.feed(f(1,'delta',{text:'x'})),/monotonic/);
 assert.throws(()=>rx({deadlineMs:120001}),/invalid deadline/);assert.throws(()=>rx({clock:()=>Number.MAX_VALUE}),/invalid deadline/);
});
test('fixture does not produce before explicit approval and trusted binding',async()=>{
 let calls=0;const waitForNext=()=>{calls++};
 await assert.rejects(syntheticStream(raw(request({approved:false})),bind,{chunks:['x'],waitForNext}).next(),/approved/);assert.equal(calls,0);
 await assert.rejects(syntheticStream(req(),{...bind,epoch:'d'.repeat(32)},{chunks:['x'],waitForNext}).next(),/stale/);assert.equal(calls,0);
 await assert.rejects(syntheticStream(req(),bind,{chunks:['x'],signal:AbortSignal.abort(),waitForNext}).next(),/before start/);assert.equal(calls,0);
});
test('pull-driven deterministic fixture emits first delta before delayed completion, no read-ahead',async()=>{
 let release,entered;const gate=new Promise(resolve=>{release=resolve}),waitEntered=new Promise(resolve=>{entered=resolve});const seen=[];
 const gen=syntheticStream(req(),bind,{chunks:['first ','🌴'],waitForNext:i=>{seen.push(i);if(i===1){entered();return gate}}});
 const r=rx();let packet=await gen.next();assert.equal(frameKind(packet.value),'started');r.feed(packet.value);assert.deepEqual(seen,[]);
 packet=await gen.next();assert.equal(frameKind(packet.value),'delta');assert.equal(r.feed(packet.value)[0].text,'first ');assert.deepEqual(seen,[0]);
 const pending=gen.next();await waitEntered;assert.deepEqual(seen,[0,1]);release();packet=await pending;r.feed(packet.value);assert.equal(frameKind(packet.value),'delta');
 packet=await gen.next();r.feed(packet.value);assert.equal(frameKind(packet.value),'completed');assert.equal((await gen.next()).done,true);assert.equal(r.finish().text,'first 🌴');
});
test('fixture cancels promptly while waiting, no extra delta or completed after abort',async()=>{
 const ctrl=new AbortController();let entered;const waitEntered=new Promise(resolve=>{entered=resolve});
 const gen=syntheticStream(req(),bind,{chunks:['x','y'],signal:ctrl.signal,waitForNext:i=>i?new Promise(()=>{entered()}):undefined});
 const r=rx();r.feed((await gen.next()).value);r.feed((await gen.next()).value);
 const pending=gen.next();await waitEntered;ctrl.abort();const end=await pending;assert.equal(frameKind(end.value),'cancelled');r.feed(end.value);
 assert.equal((await gen.next()).done,true);assert.equal(r.finish().status,'cancelled');
});
test('fixture bounded failure and invalid fixture never claims completion',async()=>{
 const gen=syntheticStream(req(),bind,{chunks:['x'],waitForNext:()=>{throw Error('secret internal failure')}});
 const a=await gen.next(),b=await gen.next(),r=rx();r.feed(a.value);assert.equal(decodeStreamFrame(b.value,bind).code,'unavailable');assert.doesNotMatch(b.value.toString(),/secret/);r.feed(b.value);assert.equal((await gen.next()).done,true);assert.equal(r.finish().status,'failed');
 const sparse=new Array(2);sparse[0]='x';await assert.rejects(syntheticStream(req(),bind,{chunks:sparse}).next(),/Invalid synthetic/);
 await assert.rejects(syntheticStream(req(),bind,{chunks:['é'.repeat(513)]}).next(),/Invalid synthetic/);
 await assert.rejects(syntheticStream(req(),bind,{chunks:Array(255).fill('x')}).next(),/Invalid synthetic/);
 await assert.rejects(syntheticStream(req(),bind,{chunks:Array(9).fill('a'.repeat(1024))}).next(),/text budget/);
});
test('pure fixture remains unshipped and cannot be reached by legacy provider or native dispatch',()=>{
 const src=p=>readFileSync(new URL(p,import.meta.url),'utf8');
 for(const p of ['./local-bridge.mjs','./connections.mjs','./host.mjs','./ollama.mjs','./providers.mjs','./chatgpt-plan.mjs','./acp.mjs','../../native/macos/prove-beta.sh'])assert.doesNotMatch(src(p),/stream-contract|stream-fixture|prompt-stream/);
 // Only the explicitly compiled QA variant may mention a fixture. The
 // ordinary native source projection must retain the original exclusion.
 const production=src('../../native/macos/companion.swift').replace(/#if PARADISE_AGENT_STREAM_FIXTURE[\s\S]*?#endif/gu,'');
 assert.doesNotMatch(production,/stream-contract|stream-fixture|prompt-stream|AgentStreamFixtureBridge|turnStreamFixture/);
 assert.match(src('../../native/macos/companion.swift'),/guard self\.pending\.isEmpty,extraReady>=0,\(after\.revents & Int16\(POLLIN\)\)==0 else\{throw/);assert.match(src('./local-bridge.mjs'),/m\.approved!==true/);
 for(const p of ['./stream-contract.mjs','./stream-fixture.mjs'])assert.doesNotMatch(src(p),/fetch\s*\(|node:(?:fs|net|child_process)|createConnections\(|provider\.turn\(/);
});

test('synthetic deadline yields one bounded failed terminal, never completed',async()=>{
 const gen=syntheticStream(req(),bind,{chunks:['x'],deadlineMs:30,waitForNext:()=>new Promise(resolve=>setTimeout(resolve,90))});
 const r=rx();r.feed((await gen.next()).value);const terminal=await gen.next();
 const end=decodeStreamFrame(terminal.value,bind);assert.equal(end.kind,'failed');assert.equal(end.code,'deadline');r.feed(terminal.value);
 assert.equal((await gen.next()).done,true);assert.deepEqual(r.finish(),{...bind,status:'failed',code:'deadline'});
});
test('aggregate whitespace-only success and malformed canonical bytes never commit',()=>{
 const r=rx();feed(r,f(0,'started'),f(1,'delta',{text:' '}));
 assert.throws(()=>r.feed(f(2,'completed',{bytes:1,sha256:'a'.repeat(64)})),/proof mismatch/);
 const bad=rx();bad.feed(f(0,'started'));const v=f(1,'delta',{text:'x'}).toString().replace('"text":"x"','"text":"y","text":"x"');
 assert.throws(()=>bad.feed(Buffer.from(v)),/noncanonical/);assert.throws(()=>bad.finish(),/invalid/);
});
