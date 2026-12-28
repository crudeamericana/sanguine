import test from 'node:test';import assert from 'node:assert/strict';import {createHeartbeat} from './heartbeat.mjs';
test('trusted bounded transition lifecycle, no polls or private payload',()=>{
 const h=createHeartbeat();assert.deepEqual(h.snapshot(),{state:'disconnected',activity:'none',sequence:0,connected:false});
 assert.equal(h.begin('prompt',false).state,'disconnected');assert.equal(h.begin('untrusted-model-text',true).state,'disconnected');
 assert.equal(h.begin('compatible',true).state,'working');assert.throws(()=>h.begin('prompt',true));assert.equal(h.finish('prompt',true,true).state,'working');
 assert.equal(h.finish('compatible',true,true).state,'idle');assert.equal(h.begin('prompt',true).activity,'prompt');assert.equal(h.finish('prompt',true,true).state,'done');
 const prior=h.snapshot();assert.equal(h.begin('hardware',true).sequence,prior.sequence);assert.deepEqual(h.finish('hardware',true,true),prior);
 assert.equal(h.begin('mcp-prepare',true).state,'working');assert.equal(h.finish('mcp-prepare',true,true).state,'waiting-approval');assert.equal(h.begin('mcp-cancel-review',true).state,'waiting-approval');assert.equal(h.finish('mcp-cancel-review',true,true).state,'idle');
 h.begin('mcp-call',true);assert.equal(h.finish('mcp-call',false,true).state,'failed');assert.equal(h.close().state,'disconnected');assert.equal(h.snapshot().connected,false);
 assert.deepEqual(Object.keys(h.snapshot()).sort(),['activity','connected','sequence','state']);
});
