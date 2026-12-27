// Trusted native private-pipe connection control plane. No key persistence or automatic calls.
import readline from "node:readline";
import {createConnections} from "./connections.mjs";
import {providerOptions} from "./providers.mjs";
import {scanHardware,recommendModels,createModelPullController} from "./hardware.mjs";
import {createLocalMCP} from "./mcp-local.mjs";
const port=Number(process.argv[2]||11434),host=createConnections("Sample checklist: 3/4 ready");
let models=[],mode="",secret=null,pull=null,pullReview=null,pullJob=null,mcp=null,mcpReview=null;
const reply=(ok,text,count=0,details)=>{const line=JSON.stringify({ok,text:String(text).slice(0,12000),count,...(details===undefined?{}:{details})});console.log(Buffer.byteLength(line)<19000?line:JSON.stringify({ok:false,text:"Response exceeds native review limit",count:0}))};
const gb=n=>Number.isSafeInteger(n)?(n/1e9).toFixed(1)+" GB":"unknown";
for await(const line of readline.createInterface({input:process.stdin,crlfDelay:Infinity})){
 if(Buffer.byteLength(line)>12000)break;
 try{
  const m=JSON.parse(line);if(m.approved!==true)throw Error("approval required");
  if(m.kind==="provider-options"){const rows=providerOptions();reply(true,"API-key connections: "+rows.map(x=>x.label).join(", ")+".\nChatGPT plan sign-in: official eligible Plus/Pro SDK route, not enabled in this build.\nClaude linked billing: separate provider review required.\nOpenRouter OAuth: API-key authorization, not a consumer subscription.\nConnect an existing approved local/ACP agent if its provider permits that usage. No tokens or cookies imported.",rows.length,JSON.stringify(rows))}
  else if(m.kind==="hardware"){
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
   mcpReview=null;const r=await mcp.call({ticket:m.ticket,digest:m.digest,approved:true});reply(true,"Untrusted local tool result (not sent to AI):\n"+JSON.stringify(r).slice(0,11000),0)
  }else if(m.kind==="mcp-close"){
   await mcp?.close();mcp=null;mcpReview=null;reply(true,"Local MCP disconnected")
  }else if(m.kind==="prompt"){
   if(mode==="byok"){if(m.meteredApproved!==true||typeof m.key!=="string")throw Error("explicit metered approval and credential required");secret=m.key;delete m.key}
   try{
    const text=await host.send(m.text,{approved:true,meteredApproved:m.meteredApproved,grants:m.grants||[]}),usage=host.usage();
    reply(true,text+(usage?"\nLocal tokens: "+usage.promptTokens+" prompt / "+usage.outputTokens+" output":""),host.history().length)
   }finally{secret=null}
  }else if(m.kind==="disconnect"){host.disconnect();secret=null;mode="";await mcp?.close();mcp=null;mcpReview=null;pull?.cancel();pullReview=null;reply(true,"Disconnected")}
  else throw Error("unknown action");
 }catch(e){secret=null;reply(false,"Agent or local tool unavailable, or permission refused",host.history().length)}
}
host.disconnect();await mcp?.close();pull?.cancel();await pullJob?.promise;
