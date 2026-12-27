// Trusted host API-key text adapters. No cookie/session import, account signup, SDK auth or fallback.
// Selection and each potentially metered turn remain gated by connections.mjs.
const MAX_REPLY=65536, MAX_TEXT=8192, TIMEOUT=30000;
const ck=(ok,m)=>{if(!ok)throw Error(m)};
const text=v=>typeof v==='string'&&v.trim()&&Buffer.byteLength(v)<=MAX_TEXT;
const definitions={
 openai:{label:'OpenAI',url:'https://api.openai.com/v1/chat/completions',auth:'api-key',guide:'https://developers.openai.com/api/reference/resources/chat',keyPortal:'https://platform.openai.com/api-keys',byos:'official-chatgpt-plan-sdk-candidate',byosGuide:'https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt'},
 anthropic:{label:'Anthropic',url:'https://api.anthropic.com/v1/messages',auth:'api-key',guide:'https://platform.claude.com/docs/en/api/messages',keyPortal:'https://console.anthropic.com/settings/keys',byos:'linked-billing-review-required',byosGuide:'https://platform.claude.com/docs/en/manage-claude/oauth-apps/overview'},
 gemini:{label:'Google Gemini',url:'https://generativelanguage.googleapis.com/v1beta/models/',auth:'api-key',guide:'https://ai.google.dev/api/generate-content',keyPortal:'https://aistudio.google.com/app/apikey',byos:'held-no-approved-plan-integration'},
 openrouter:{label:'OpenRouter',url:'https://openrouter.ai/api/v1/chat/completions',auth:'api-key',guide:'https://openrouter.ai/docs/quickstart',keyPortal:'https://openrouter.ai/keys',byos:'oauth-pkce-api-key-candidate-not-subscription',byosGuide:'https://openrouter.ai/docs/guides/overview/auth/oauth'}
};
export function providerCatalog(){return Object.entries(definitions).map(([id,d])=>({id,...d,byosEnabled:false,requiresMeteredConsent:true,credential:'provider-issued-api-key',scope:'text-only'}))}
export function providerOptions(){return providerCatalog().map(x=>({id:x.id,label:x.label,auth:x.auth,officialUrl:x.keyPortal,notes:x.byos,byosEnabled:false,requiresMeteredConsent:true}))}
function validModel(provider,model){
 if(typeof model!=='string'||model.length>100||model.includes('..'))return false;
 if(provider==='gemini')return /^[a-zA-Z0-9_-]{1,100}$/.test(model);
 if(provider==='openrouter')return /^[a-zA-Z0-9_-]{1,40}\/[a-zA-Z0-9_.:-]{1,59}$/.test(model)&&model!=='openrouter/auto';
 return /^[a-zA-Z0-9_.:-]{1,100}$/.test(model);
}
function request(provider,model,prompt,secret){
 const headers={'content-type':'application/json'},user={role:'user',content:prompt};
 let url=definitions[provider].url,body;
 switch(provider){
  case 'openai':headers.authorization='Bearer '+secret;body={model,messages:[user],stream:false,store:false,max_completion_tokens:512};break;
  case 'openrouter':headers.authorization='Bearer '+secret;body={model,messages:[user],stream:false,max_completion_tokens:512,provider:{allow_fallbacks:false,data_collection:'deny',require_parameters:true}};break;
  case 'anthropic':headers['x-api-key']=secret;headers['anthropic-version']='2026-10-21';body={model,messages:[user],max_tokens:512,stream:false};break;
  case 'gemini':headers['x-goog-api-key']=secret;url+=encodeURIComponent(model)+':generateContent';body={contents:[{role:'user',parts:[{text:prompt}]}],generationConfig:{candidateCount:1,maxOutputTokens:512}};break;
 }
 return {url,headers,body};
}
function parse(provider,obj){
 ck(obj&&typeof obj==='object'&&!obj.error,'cloud response invalid');let result;
 if(provider==='openai'||provider==='openrouter'){
  ck(Array.isArray(obj.choices)&&obj.choices.length===1,'cloud response invalid');
  const c=obj.choices[0],m=c?.message;
  ck(m&&(!m.tool_calls||Array.isArray(m.tool_calls)&&m.tool_calls.length===0)&&!m.function_call&&!['tool_calls','function_call','content_filter','error'].includes(c.finish_reason),'cloud response invalid');
  result=m.content;
 }else if(provider==='anthropic'){
  ck(Array.isArray(obj.content)&&obj.content.length>0&&!['tool_use','refusal'].includes(obj.stop_reason),'cloud response invalid');
  ck(obj.content.every(x=>x&&(['thinking','redacted_thinking'].includes(x.type)||(x.type==='text'&&typeof x.text==='string'))),'cloud response invalid');
  result=obj.content.filter(x=>x.type==='text').map(x=>x.text).join('\n');
 }else{
  ck(Array.isArray(obj.candidates)&&obj.candidates.length===1&&!obj.promptFeedback?.blockReason,'cloud response invalid');
  const c=obj.candidates[0],parts=c?.content?.parts;
  ck(Array.isArray(parts)&&parts.length>0&&(!c.finishReason||['STOP','MAX_TOKENS'].includes(c.finishReason)),'cloud response invalid');
  ck(parts.every(x=>x&&typeof x.text==='string'&&!x.functionCall&&!x.functionResponse&&!x.executableCode&&!x.codeExecutionResult&&!x.inlineData&&!x.fileData),'cloud response invalid');
  result=parts.filter(x=>x.thought!==true).map(x=>x.text).join('\n');
 }
 ck(text(result),'cloud response invalid');return result;
}
function bounded(promise,signal){
 if(signal.aborted)return Promise.reject(Error('cloud request unavailable'));
 return new Promise((resolve,reject)=>{
  const abort=()=>reject(Error('cloud request unavailable'));
  signal.addEventListener('abort',abort,{once:true});
  Promise.resolve(promise).then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
 });
}
export function byokAdapter({provider,model,withSecret,transport=fetch}={}){
 ck(Object.hasOwn(definitions,provider)&&validModel(provider,model)&&typeof withSecret==='function'&&typeof transport==='function','invalid trusted cloud provider');
 let active=null;
 return Object.freeze({cancel(){active?.abort()},async turn({prompt,toolResult}={}){
  ck(!active&&!toolResult&&text(prompt),'cloud turn denied');
  const controller=new AbortController();active=controller;
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(TIMEOUT)]);
  let used=false;
  try{
   const result=await bounded(withSecret(async secret=>{
    ck(!used&&!signal.aborted,'credential unavailable');used=true;
    ck(typeof secret==='string'&&secret.length>=8&&secret.length<=512&&/^[\x21-\x7e]+$/.test(secret)&&!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(secret),'credential unavailable');
    const {url,headers,body}=request(provider,model,prompt,secret);
    const response=await bounded(transport(url,{method:'POST',redirect:'error',credentials:'omit',cache:'no-store',signal,headers,body:JSON.stringify(body)}),signal);
    ck(response?.ok&&response.body&&!response.redirected,'cloud response unavailable');
    const reader=response.body.getReader(),parts=[];let size=0;
    try{
     for(;;){const {done,value}=await bounded(reader.read(),signal);if(done)break;size+=value.byteLength;ck(size<=MAX_REPLY,'cloud reply too large');parts.push(Buffer.from(value))}
    }finally{reader.cancel().catch(()=>{})}
    const v=parse(provider,JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts))));
    ck(!v.includes(secret)&&!signal.aborted,'cloud response invalid');
    return {text:v};
   }),signal);
   ck(used&&!signal.aborted&&text(result?.text),'cloud response invalid');return {text:result.text};
  }catch{throw Error('cloud provider unavailable or response rejected')}finally{active=null}
 }});
}
