import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {canonical,hash,signEnvelope,verifyEnvelope,recordId} from './core.mjs';
test('canonical bounded JSON rejects unsafe ambiguous values',()=>{assert.equal(canonical({z:[1,true],a:'x'}),'{"a":"x","z":[1,true]}');assert.equal(hash({a:1,b:2}),hash({b:2,a:1}));for(const v of [NaN,1.2,-0,undefined,[],JSON.parse('{"__proto__":1}'),{get x(){throw Error('must not invoke')}}]){if(Array.isArray(v))continue;assert.throws(()=>canonical(v))}assert.throws(()=>canonical(Array(1)));assert.throws(()=>canonical('x'.repeat(40000)));assert.throws(()=>canonical('\ud800'));});
test('exact signed actor, payload and nonce cannot be substituted',()=>{const {privateKey}=generateKeyPairSync('ed25519');const e=signEnvelope(privateKey,'feed.post',{text:'hello'},'a'.repeat(32));assert.equal(recordId(e),hash(e));assert.deepEqual(verifyEnvelope(e),e);assert.ok(Object.isFrozen(e.payload));for(const tamper of [{...e,actor:'0'.repeat(64)},{...e,payload:{text:'other'}},{...e,kind:'feed.reply'},{...e,nonce:'b'.repeat(32)},{...e,extra:1}])assert.throws(()=>verifyEnvelope(tamper));});
