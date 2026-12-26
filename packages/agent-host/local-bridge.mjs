// Explicitly invoked by trusted native UI, only a user-owned loopback Ollama service.
import readline from "node:readline";import {AgentHost} from "./host.mjs";import {discoverOllama,ollamaAdapter} from "./ollama.mjs";
const port=Number(process.argv[2]||11434);
const host=new AgentHost("Sample checklist: 3/4 ready");let models=[],current,ordinal=0;
const reply=(ok,text,count=0)=>console.log(JSON.stringify({ok,text,count}));
for await(const line of readline.createInterface({input:process.stdin,crlfDelay:Infinity})){
 if(Buffer.byteLength(line)>12000)break;
 try{
  const m=JSON.parse(line);if(m.approved!==true)throw Error("approval required");
  if(m.kind==="list"){models=await discoverOllama(port,{approved:true});reply(true,models.map(x=>x.name).join("\n")||"No installed local models",models.length)}
  else if(m.kind==="select"){
   const model=models.find(x=>x.name===m.name);if(!model||ordinal>=16)throw Error("select a discovered installed model");
   current=ollamaAdapter({port,model:model.name,digest:model.digest});const id="local-"+(++ordinal);
   host.register(id,current);host.select(id,{approved:true});reply(true,"Selected local model "+model.name,host.history.length);
  }else if(m.kind==="prompt"){
   const text=await host.prompt(m.text,{approved:true,grants:m.grants||[]});
   reply(true,text+"\nLocal tokens: "+current.usage.promptTokens+" prompt / "+current.usage.outputTokens+" output",host.history.length)
  }else throw Error("unknown action");
 }catch(e){reply(false,"Local agent stopped or unavailable: "+String(e.message).slice(0,200),host.history.length)}
}
