// Explicit user-owned local Ollama adapter. No pull, signin, cloud fallback or remote host.
const MAX=65536;
const modelOK=s=>typeof s==="string"&&/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,99}$/.test(s)&&!s.toLowerCase().includes("cloud");
const digestOK=s=>typeof s==="string"&&/^(?:sha256:)?[a-f0-9]{64}$/.test(s);
const remote=o=>Boolean(o?.remote_model||o?.remote_host);
const hash=s=>s.replace(/^sha256:/,"");
function base(port){if(!Number.isInteger(port)||port<1024||port>65535)throw new Error("invalid local port");return "http://127.0.0.1:"+port}
async function json(port,path,{body,signal,timeout=10000,max=MAX}={}){
 const response=await fetch(base(port)+path,{method:body===undefined?"GET":"POST",redirect:"error",
  signal:AbortSignal.any([AbortSignal.timeout(timeout),...(signal?[signal]:[])]),
  headers:body===undefined?{}:{"content-type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
 if(!response.ok||!response.body)throw new Error("local Ollama unavailable");
 const reader=response.body.getReader();let bytes=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>max)throw new Error("local response too large");chunks.push(Buffer.from(value))}}
 finally{await reader.cancel().catch(()=>{})}
 return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
async function noCloud(port,signal){
 const r=await json(port,"/api/status",{signal});
 if(r?.cloud?.disabled!==true)throw new Error("Ollama cloud must be disabled by owner before connecting");
}
export async function discoverOllama(port=11434,{approved=false,signal}={}){
 if(approved!==true)throw new Error("local discovery denied");
 await noCloud(port,signal);
 const r=await json(port,"/api/tags",{signal,max:262144});
 if(!Array.isArray(r.models)||r.models.length>1000)throw new Error("invalid local model list");
 const rows=r.models.filter(m=>!remote(m)&&modelOK(m.name)&&digestOK(m.digest)&&Number.isSafeInteger(m.size)&&m.size>0)
  .map(m=>({name:m.name,digest:hash(m.digest),size:m.size}));
 if(new Set(rows.map(x=>x.name)).size!==rows.length)throw new Error("duplicate model names");
 return rows;
}
export function ollamaAdapter({port=11434,model,digest}){
 if(!modelOK(model)||!digestOK(digest))throw new Error("invalid selected model");
 let active=null,usage=null;
 async function check(signal){
  const rows=await discoverOllama(port,{approved:true,signal});
  if(!rows.some(m=>m.name===model&&m.digest===hash(digest)))throw new Error("selected local model changed");
  const shown=await json(port,"/api/show",{body:{model,verbose:false},signal,max:262144});
  if(remote(shown)||!Array.isArray(shown.capabilities)||!shown.capabilities.includes("completion"))throw new Error("model is not approved local text inference");
  return shown.capabilities.includes("tools");
 }
 return {get usage(){return usage?{...usage}:null},cancel(){active?.abort()},
  async turn({prompt,toolResult,callId}){
   if(active)throw new Error("local turn already active");
   if(typeof prompt!=="string"||!prompt.trim()||Buffer.byteLength(prompt)>8192)throw new Error("invalid prompt");
   const controller=new AbortController();active=controller;usage=null;
   try{
    const toolsOK=await check(controller.signal);
    const tools=toolsOK?[{type:"function",function:{name:"workspace_summary",description:"Read the explicitly approved synthetic workspace summary",parameters:{type:"object",properties:{},additionalProperties:false}}}]:undefined;
    const messages=[{role:"user",content:prompt}];
    if(toolResult){
     if(!toolsOK||callId!=="workspace_summary"||toolResult.name!=="workspace.summary"||typeof toolResult.text!=="string"||Buffer.byteLength(toolResult.text)>8192)throw new Error("unapproved local tool result");
     messages.push({role:"assistant",content:"",tool_calls:[{function:{name:"workspace_summary",arguments:{}}}]},{role:"tool",tool_name:"workspace_summary",content:toolResult.text});
    }
    const r=await json(port,"/api/chat",{body:{model,messages,stream:false,think:false,keep_alive:0,options:{num_ctx:2048,num_predict:128,temperature:0},...(tools?{tools}:{})},signal:controller.signal,timeout:120000});
    if(remote(r)||r.done!==true||!r.message||r.model!==model)throw new Error("invalid local response");
    if(!Number.isSafeInteger(r.eval_count)||r.eval_count<0||!Number.isSafeInteger(r.prompt_eval_count)||r.prompt_eval_count<0)throw new Error("missing local usage evidence");
    usage={promptTokens:r.prompt_eval_count,outputTokens:r.eval_count};
    if(r.message.tool_calls?.length){
     if(toolResult||r.message.tool_calls.length!==1)throw new Error("tool request denied");
     const fn=r.message.tool_calls[0]?.function;
     if(!toolsOK||fn?.name!=="workspace_summary"||!fn.arguments||Object.keys(fn.arguments).length!==0)throw new Error("tool request denied");
     return {tool:"workspace.summary",callId:"workspace_summary"};
    }
    if(typeof r.message.content!=="string"||!r.message.content.trim()||Buffer.byteLength(r.message.content)>8192)throw new Error("invalid local response");
    return {text:r.message.content};
   }finally{active=null}
  }};
}
