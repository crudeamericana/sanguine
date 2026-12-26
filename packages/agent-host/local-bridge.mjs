// Explicit trusted native provider chooser, no account setup, installs or implicit downloads.
import readline from "node:readline";import {createConnections} from "./connections.mjs";
const port=Number(process.argv[2]||11434);
const host=createConnections("Sample checklist: 3/4 ready");let models=[],mode="",secret=null;
const reply=(ok,text,count=0)=>console.log(JSON.stringify({ok,text,count}));
for await(const line of readline.createInterface({input:process.stdin,crlfDelay:Infinity})){
 if(Buffer.byteLength(line)>12000)break;
 try{
  const m=JSON.parse(line);if(m.approved!==true)throw Error("approval required");
  if(m.kind==="list"){models=await host.discover(port,{approved:true});reply(true,models.map(x=>x.name).join("\n")||"No installed local models",models.length)}
  else if(m.kind==="select"){
   const model=models.find(x=>x.name===m.name);if(!model)throw Error("select a discovered installed model");
   await host.connectOllama({port,model:model.name,digest:model.digest,approved:true});mode="ollama";reply(true,"Selected installed local model "+model.name,host.history().length)
  }else if(m.kind==="compatible"){
   host.connectCompatible({port:m.port,model:m.model,approved:true,serviceControlled:m.serviceControlled});mode="compatible";reply(true,"Connected user-owned loopback service (its forwarding policy is user-controlled)",host.history().length)
  }else if(m.kind==="acp"){
   await host.connectUnixACP({socketPath:m.socketPath,cwd:m.cwd,approved:true,serviceControlled:m.serviceControlled});mode="acp";reply(true,"Connected existing private ACP service; text only, no file or terminal grants",host.history().length)
  }else if(m.kind==="cloud"){
   host.connectBYOK({provider:"openai",model:m.model,approved:true,withSecret:async fn=>{if(!secret)throw Error("credential unavailable");return fn(secret)}});mode="byok";reply(true,"Cloud provider selected; each paid turn requires explicit consent",host.history().length)
  }else if(m.kind==="prompt"){
   if(mode==="byok"){if(m.meteredApproved!==true||typeof m.key!=="string")throw Error("explicit metered approval and credential required");secret=m.key;delete m.key}
   try{
    const text=await host.send(m.text,{approved:true,meteredApproved:m.meteredApproved,grants:m.grants||[]}),usage=host.usage();
    reply(true,text+(usage?"\nLocal tokens: "+usage.promptTokens+" prompt / "+usage.outputTokens+" output":""),host.history().length)
   }finally{secret=null}
  }else if(m.kind==="disconnect"){host.disconnect();secret=null;mode="";reply(true,"Disconnected")}
  else throw Error("unknown action");
 }catch(e){secret=null;reply(false,"Agent unavailable or permission refused",host.history().length)}
}
host.disconnect();
