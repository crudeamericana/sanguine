// Trusted native private-pipe connection control plane. No key persistence or automatic calls.

import {createConnections} from "./connections.mjs";
import {providerOptions} from "./providers.mjs";
import {scanHardware,recommendModels,createModelPullController} from "./hardware.mjs";
import {createLocalMCP} from "./mcp-local.mjs";
import {createChatGPTPlanHost,openKeychainPlanStore} from "./chatgpt-plan-host.mjs";
import {createHeartbeat} from "./heartbeat.mjs";
import {providerACPOptions} from "./provider-acp.mjs";
const port=Number(process.argv[2]||11434),host=createConnections("Sample checklist: 3/4 ready");
let models=[],mode="",secret=null,pull=null,pullReview=null,pullJob=null,mcp=null,mcpReview=null,plan=null,planModel=null,planModels=[];
const heartbeat=createHeartbeat();let actionKind=null,heartbeatOK=null;
const helper=process.argv[3],planRoot=process.argv[4];
async function openPlan(){if(!plan){if(!helper||!planRoot)throw Error("Native protected plan storage unavailable");plan=createChatGPTPlanHost({store:await openKeychainPlanStore({root:planRoot,helper})})}return plan}
let closing=false;async function shutdown(){if(closing)return;closing=true;heartbeat.close();host.disconnect();await mcp?.close();pull?.cancel();await plan?.close();await pullJob?.promise}
process.on("SIGTERM",()=>{shutdown().then(()=>process.exit(0),()=>process.exit(1))});
const reply=(ok,text,count=0,details)=>{const selected=Boolean(mode||mcp),base={ok,text:String(text).slice(0,12000),count,...(details===undefined?{}:{details})};const fits=Buffer.byteLength(JSON.stringify(base))<18700;const pulse=heartbeat.finish(actionKind,ok&&fits&&heartbeatOK!==false,selected);const line=JSON.stringify({...base,heartbeat:pulse});console.log(fits?line:JSON.stringify({ok:false,text:"Response exceeds native review limit",count:0,heartbeat:pulse}))};
const gb=n=>Number.isSafeInteger(n)?(n/1e9).toFixed(1)+" GB":"unknown";
// Bound the input before decoding or buffering a full untrusted private-pipe frame.
async function* frames(input){
 let chunks=[],length=0;const decoder=new TextDecoder('utf-8',{fatal:true});
 for await(const chunk of input){let start=0;for(let i=0;i<chunk.length;i++)if(chunk[i]===10){
   const part=chunk.subarray(start,i);length+=part.length;if(length>12000)return;chunks.push(part);
   yield decoder.decode(Buffer.concat(chunks,length));chunks=[];length=0;start=i+1;
  }
  const part=chunk.subarray(start);length+=part.length;if(length>12000)return;if(part.length)chunks.push(part);
 }
 if(length)yield decoder.decode(Buffer.concat(chunks,length));
}
for await(const line of frames(process.stdin)){
 try{
  actionKind=null;heartbeatOK=null;const m=JSON.parse(line);if(m.approved!==true)throw Error("approval required");actionKind=m.kind;heartbeat.begin(actionKind,true);
  if(m.kind==="heartbeat"){reply(true,"Local lifecycle only; no service health probe")}
  else if(m.kind==="provider-options"){const rows=providerOptions();reply(true,"API-key connections: "+rows.map(x=>x.label).join(", ")+".\nChatGPT plan sign-in: eligible local Plus/Pro users can explicitly authorize their existing allowance using the native plan controls; protected storage must be available.\nClaude linked billing: separate provider review required.\nOpenRouter OAuth: API-key authorization, not a consumer subscription.\nConnect an existing approved local/ACP agent if its provider permits that usage. No tokens or cookies imported.",rows.length,JSON.stringify(rows))}
  else if(m.kind==="provider-agent-options"){const rows=providerACPOptions();reply(true,"Google Antigravity: official installed agy ACP runtime, provider-managed login. Grok Build: official installed grok agent stdio, provider-managed login. Paradise direct preset launch is held until native runtime containment and entitlement verification; connect an existing user-owned private ACP service above. No subscription tokens copied or raw-model proxy.",rows.length,JSON.stringify(rows))}
  else if(m.kind==="plan-status"){
   const p=await openPlan(),v=await p.status();reply(true,"ChatGPT plan: "+v.state, v.accounts.length,JSON.stringify(v))
  }else if(m.kind==="plan-start"){
   if(m.eligibleLocal!==true)throw Error("eligible local authorization required");const p=await openPlan(),v=await p.begin({accountId:m.accountId??null,approved:true,eligibleLocal:true});if(mode==="plan")mode="";planModel=null;planModels=[];reply(true,"Continue in your system browser",0,JSON.stringify(v))
  }else if(m.kind==="plan-cancel"){
   const canceled=plan?.cancel();reply(true,canceled?"Local ChatGPT sign-in cancellation requested":"No cancellable sign-in; refresh status to confirm")
  }else if(m.kind==="plan-select"){
   const p=await openPlan();await p.select({accountId:m.accountId,approved:true});planModel=null;planModels=[];if(mode==='plan')mode='';reply(true,"Account selected; load eligible models next")
  }else if(m.kind==="plan-models"){
   const p=await openPlan();planModels=(await p.discover({approved:true})).slice(0,80);if(mode==="plan")mode="";planModel=null;reply(true,"Choose an eligible model",planModels.length,JSON.stringify(planModels))
  }else if(m.kind==="plan-model-select"){
   if(!plan||!planModels.some(v=>v.slug===m.model))throw Error("choose an eligible discovered model");host.disconnect();mode="plan";planModel=m.model;reply(true,"ChatGPT plan model selected; each turn requires explicit plan consent")
  }else if(m.kind==="plan-signout"){
   const p=await openPlan(),v=await p.signOut({accountId:m.accountId,approved:true});if(mode==="plan"){mode="";planModel=null;planModels=[]}
   reply(true,v.remoteRevoked===false?"Signed out locally. Remote revocation unconfirmed; disconnect in ChatGPT Settings.":"Signed out; registration retained.",0,JSON.stringify(v))
  }else if(m.kind==="hardware"){
   const hardware=await scanHardware(),cards=recommendModels(hardware);
   reply(true,hardware.arch+" · "+hardware.cpuCount+" CPUs · "+gb(hardware.totalMemoryBytes)+" RAM · "+gb(hardware.diskFreeBytes)+" free disk ("+hardware.diskScope+")\nGPU acceleration not verified.\n"+cards.map(x=>x.displayName+" · ~"+gb(x.downloadBytes)+" · "+(x.recommended?"recommended at current memory/disk estimate":"not recommended at current available resources")).join("\n"),cards.length,JSON.stringify({hardware,cards}))
  }else if(m.kind==="model-review"){
   if(pullJob?.state==="running")throw Error("download already running");
   pull?.cancel();pull=createModelPullController({port});pullReview=await pull.prepare(m.modelId,{approved:true});
   reply(true,pullReview.displayName+" · ~"+gb(pullReview.downloadBytes)+" download · "+pullReview.license+"\n"+pullReview.source+"\n"+pullReview.notice,1,JSON.stringify(pullReview))
  }else if(m.kind==="model-pull-start"){
   if(!pullReview||m.ticket!==pullReview.ticket||m.digest!==pullReview.digest||pullJob?.state==="running")throw Error("exact download review required");
   const approved={ticket:m.ticket,digest:m.digest,approved:true};pullReview=null;const job={state:"running"};pullJob=job;
   job.promise=pull.pull(approved).then(result=>{job.state="completed";job.result=result},()=>{job.state="failed"});
   reply(true,"Requested optional local model download. You can cancel the request; the daemon may retain partial files.")
  }else if(m.kind==="model-pull-status"){
   const status=pullJob?.state??"idle",p=pull?.progress()??null;
   reply(true,status==="completed"?"Download verified in local model list. Refresh installed models and choose it explicitly.":status==="failed"?"Download stopped or failed. Inspect your local daemon.":status==="running"?"Downloading locally. "+(p?.completedBytes!=null?gb(p.completedBytes)+" of "+gb(p.totalBytes):"Waiting for progress."):"No active download",0,JSON.stringify({state:status,progress:p,result:pullJob?.result??null}))
  }else if(m.kind==="model-pull-cancel"){
   pull?.cancel();pullReview=null;reply(true,"Cancellation requested. The local daemon may retain partial files.")
  }else if(m.kind==="list"){models=await host.discover(port,{approved:true});reply(true,models.map(x=>x.name).join("\n")||"No installed local models",models.length)}
  else if(m.kind==="select"){
   const model=models.find(x=>x.name===m.name);if(!model)throw Error("select a discovered installed model");
   await host.connectOllama({port,model:model.name,digest:model.digest,approved:true});mode="ollama";reply(true,"Selected installed local model "+model.name,host.history().length)
  }else if(m.kind==="compatible"){
   host.connectCompatible({port:m.port,model:m.model,approved:true,serviceControlled:m.serviceControlled});mode="compatible";reply(true,"Connected user-owned loopback service (its forwarding policy is user-controlled)",host.history().length)
  }else if(m.kind==="acp"){
   await host.connectUnixACP({socketPath:m.socketPath,cwd:m.cwd,approved:true,serviceControlled:m.serviceControlled});mode="acp";reply(true,"Connected existing private ACP service; text only, no file or terminal grants",host.history().length)
  }else if(m.kind==="cloud"){
   host.connectBYOK({provider:m.provider??"openai",model:m.model,approved:true,withSecret:async fn=>{if(!secret)throw Error("credential unavailable");return fn(secret)}});mode="byok";reply(true,"API-key provider selected; each paid turn requires explicit consent",host.history().length)
  }else if(m.kind==="mcp-connect"){
   if(m.serviceControlled!==true)throw Error("owner-controlled service required");await mcp?.close();mcpReview=null;mcp=await createLocalMCP({port:m.port,path:"/mcp",protocol:m.protocol,approved:true,serviceControlled:true});reply(true,"Connected user-owned local MCP. Tools require review; results are not sent to AI.")
  }else if(m.kind==="mcp-list"){
   if(!mcp)throw Error("MCP disconnected");mcpReview=null;const rows=await mcp.list();reply(true,"Local MCP tools (untrusted descriptions):\n"+JSON.stringify(rows).slice(0,11000),rows.length)
  }else if(m.kind==="mcp-prepare"){
   if(!mcp)throw Error("MCP disconnected");mcpReview=null;mcpReview=await mcp.prepare({name:m.name,args:m.args,approved:true});const exact=JSON.stringify(mcpReview);if(Buffer.byteLength(exact)>12000){mcpReview=null;throw Error("tool review exceeds limit")}reply(true,"Exact local tool review ready",1,exact)
  }else if(m.kind==="mcp-call"){
   if(!mcp||!mcpReview||m.ticket!==mcpReview.ticket||m.digest!==mcpReview.digest)throw Error("exact MCP review required");
   mcpReview=null;const r=await mcp.call({ticket:m.ticket,digest:m.digest,approved:true});heartbeatOK=r.isError!==true;reply(true,"Untrusted local tool result (not sent to AI):\n"+JSON.stringify(r).slice(0,11000),0)
  }else if(m.kind==="mcp-cancel-review"){mcpReview=null;reply(true,"Tool review cancelled; no tool called")
  }else if(m.kind==="mcp-close"){
   await mcp?.close();mcp=null;mcpReview=null;reply(true,"Local MCP disconnected")
  }else if(m.kind==="prompt"){
   if(mode==="plan"){if(m.planApproved!==true||!plan||!planModel||(m.grants??[]).length)throw Error("explicit plan use consent required");reply(true,await plan.turn({model:planModel,input:m.text,approved:true}));continue}
   if(mode==="byok"){if(m.meteredApproved!==true||typeof m.key!=="string")throw Error("explicit metered approval and credential required");secret=m.key;delete m.key}
   try{
    const text=await host.send(m.text,{approved:true,meteredApproved:m.meteredApproved,grants:m.grants||[]}),usage=host.usage();
    reply(true,text+(usage?"\nLocal tokens: "+usage.promptTokens+" prompt / "+usage.outputTokens+" output":""),host.history().length)
   }finally{secret=null}
  }else if(m.kind==="disconnect"){host.disconnect();secret=null;mode="";await mcp?.close();mcp=null;mcpReview=null;pull?.cancel();pullReview=null;reply(true,"Disconnected")}
  else throw Error("unknown action");
 }catch(e){secret=null;reply(false,"Agent or local tool unavailable, or permission refused",host.history().length)}
}
await shutdown();
