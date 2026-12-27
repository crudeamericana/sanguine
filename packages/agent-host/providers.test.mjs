import test from 'node:test';
import assert from 'node:assert/strict';
import {byokAdapter,providerCatalog,providerOptions} from './providers.mjs';
const key='synthetic-key-only',prompt='fixture hello';
const models={openai:'gpt-test',anthropic:'claude-test',gemini:'gemini-test',openrouter:'openai/gpt-test'};
const responses={openai:{choices:[{message:{content:'answer'}}]},anthropic:{content:[{type:'thinking',thinking:'do not emit'},{type:'text',text:'answer'}]},gemini:{candidates:[{finishReason:'STOP',content:{parts:[{text:'hidden',thought:true},{text:'answer'}]}}]},openrouter:{choices:[{message:{content:'answer'}}]}};
const setup=(provider,reply=responses[provider],overrides={})=>{let calls=[];const a=byokAdapter({provider,model:models[provider],withSecret:fn=>fn(key),transport:async(url,init)=>{calls.push({url,init,body:JSON.parse(init.body)});return new Response(JSON.stringify(reply))},...overrides});return {a,calls}};
test('four official text wire formats, exact host, provider-specific header, no secret in URL/body, no tools/history',async()=>{
 for(const provider of Object.keys(models)){
  const {a,calls}=setup(provider);assert.deepEqual(await a.turn({prompt}),{text:'answer'});assert.equal(calls.length,1);
  const {url,init,body}=calls[0];assert.equal(init.method,'POST');assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');
  assert.ok(!url.includes(key));assert.ok(!init.body.includes(key));assert.ok(!Object.hasOwn(body,'tools'));
  if(provider==='openai'){assert.equal(url,'https://api.openai.com/v1/chat/completions');assert.equal(init.headers.authorization,'Bearer '+key);assert.equal(body.store,false);assert.equal(body.max_completion_tokens,512);assert.deepEqual(body.messages,[{role:'user',content:prompt}])}
  if(provider==='anthropic'){assert.equal(url,'https://api.anthropic.com/v1/messages');assert.equal(init.headers['x-api-key'],key);assert.equal(init.headers['anthropic-version'],'2026-10-21');assert.equal(body.max_tokens,512)}
  if(provider==='gemini'){assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent');assert.equal(init.headers['x-goog-api-key'],key);assert.equal(body.generationConfig.maxOutputTokens,512)}
  if(provider==='openrouter'){assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');assert.equal(init.headers.authorization,'Bearer '+key);assert.equal(body.provider.allow_fallbacks,false);assert.equal(body.provider.data_collection,'deny')}
 }
});
test('provider-specific tool requests, malformed replies, reflected credential and errors fail closed',async()=>{
 const bad={openai:{choices:[{message:{content:'x',tool_calls:[{}]}}]},openrouter:{error:{message:key}},anthropic:{content:[{type:'tool_use',name:'workspace_summary'}]},gemini:{candidates:[{content:{parts:[{functionCall:{name:'test'}}]}}]}};
 for(const [provider,reply] of Object.entries(bad)){const {a}=setup(provider,reply);await assert.rejects(a.turn({prompt}),/response rejected/)}
 for(const reply of [{choices:[{message:{content:key}}]},{choices:[{message:{content:'x'.repeat(70000)}}]},{choices:[{message:{content:'x'}},{message:{content:'y'}}]}])await assert.rejects(setup('openai',reply).a.turn({prompt}),/response rejected/);
 const {a}=setup('openai',null,{transport:async()=>{throw Error(key)}});await assert.rejects(a.turn({prompt}),e=>!e.message.includes(key));
});
test('credentials, invalid model path, unsupported provider, tool result, prompt size and custody replay rejected',async()=>{
 for(const [provider,model] of [['gemini','../malicious'],['openai','https://bad'],['openrouter','openrouter/auto'],['fake','test']])assert.throws(()=>byokAdapter({provider,model,withSecret:fn=>fn(key)}),/invalid trusted/);
 for(const secret of ['bad\r\nkey','Bearer token','aaa.bbb.ccc']){const {a,calls}=setup('openai',undefined,{withSecret:fn=>fn(secret)});await assert.rejects(a.turn({prompt}),/response rejected/);assert.equal(calls.length,0)}
 const {a,calls}=setup('openai');await assert.rejects(a.turn({prompt,toolResult:{text:'private'}}),/turn denied/);await assert.rejects(a.turn({prompt:'x'.repeat(8193)}),/turn denied/);assert.equal(calls.length,0);
 const twice=setup('openai',undefined,{withSecret:async fn=>{await fn(key);return fn(key)}});await assert.rejects(twice.a.turn({prompt}),/response rejected/);assert.equal(twice.calls.length,1);
});
test('cancellation/overlap prevents second turn and does not report aborted result',async()=>{
 let release,seen;
 const {a}=setup('openai',undefined,{transport:(url,init)=>{seen=init.signal;return new Promise(resolve=>release=resolve)}});
 const p=a.turn({prompt});await assert.rejects(a.turn({prompt}),/turn denied/);a.cancel();assert.equal(seen.aborted,true);
 await assert.rejects(p,/response rejected/);release(new Response(JSON.stringify(responses.openai)));
});
test('catalog never represents consumer subscription as connected; valid official candidates only',()=>{
 const rows=providerCatalog(),opts=providerOptions();assert.equal(rows.length,4);assert.ok(rows.every(x=>!x.byosEnabled&&x.auth==='api-key'&&x.requiresMeteredConsent));assert.equal(rows[0].byos,'official-chatgpt-plan-sdk-candidate');assert.ok(opts.every(x=>x.officialUrl.startsWith('https://')));
});
