// Explicit provider connection control plane, no installation, signup, automatic fallback, or credential persistence.
import {AgentHost,loopbackAdapter} from "./host.mjs";
import {ollamaAdapter,discoverOllama} from "./ollama.mjs";
import {acpAdapter} from "./acp.mjs";
import {lstat,realpath} from "node:fs/promises";import {dirname} from "node:path";import net from "node:net";
const MODEL=/^[a-zA-Z0-9_.:/-]{1,100}$/;
const MAX=65536;
const ENDPOINTS=Object.freeze({openai:"https://api.openai.com/v1/chat/completions"});
// Trusted host receives key through its own credential custody. Never request it from an agent/widget.
export function byokAdapter({provider,model,withSecret,transport=fetch}={}){
 if(!Object.hasOwn(ENDPOINTS,provider)||typeof model!=="string"||!MODEL.test(model)||typeof withSecret!=="function"||typeof transport!=="function")throw Error("invalid trusted cloud provider");
 let active=null;
 return Object.freeze({cancel(){active?.abort()},async turn({prompt,toolResult}){
  if(active||toolResult||typeof prompt!=="string"||!prompt.trim()||Buffer.byteLength(prompt)>8192)throw Error("cloud turn denied");
  const signal=new AbortController();active=signal;
  try{return await withSecret(async secret=>{
   if(typeof secret!=="string"||secret.length<8||secret.length>512||/[\r\n]/.test(secret))throw Error("credential unavailable");
   // No tools, files, recall, history, retry or fallback. Every cloud turn must be explicitly authorized above.
   let response;try{response=await transport(ENDPOINTS[provider],{method:"POST",redirect:"error",signal:AbortSignal.any([signal.signal,AbortSignal.timeout(30000)]),headers:{"content-type":"application/json","authorization":"Bearer "+secret},body:JSON.stringify({model,messages:[{role:"user",content:prompt}],stream:false,store:false,max_completion_tokens:512})})}catch{throw Error("cloud request unavailable")}
   if(!response.ok||!response.body)throw Error("cloud response unavailable");
   const reader=response.body.getReader(),parts=[];let size=0;
   try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX)throw Error("cloud reply too large");parts.push(Buffer.from(value))}}finally{await reader.cancel().catch(()=>{})}
   let text;try{const m=JSON.parse(Buffer.concat(parts).toString("utf8"))?.choices?.[0]?.message;if(m?.tool_calls?.length)throw Error();text=m?.content}catch{throw Error("cloud response invalid")}
   if(typeof text!=="string"||!text.trim()||Buffer.byteLength(text)>8192)throw Error("cloud response invalid");
   return {text}
  })}finally{active=null}
 }})
}
export function createConnections(summary){
 const host=new AgentHost(summary);let ordinal=0,current=null,busy=false,epoch=0;
 function select(adapter,kind,metadata){
  if(busy||ordinal>=32)throw Error("provider selection unavailable");
  current?.adapter.cancel?.();epoch++;
  const id="provider-"+(++ordinal);host.register(id,adapter);host.select(id,{approved:true});current={id,adapter,kind,metadata};return {id,kind,metadata}
 }
 return Object.freeze({
  async discover(port,{approved=false}={}){return discoverOllama(port,{approved})},
  async connectOllama({port,model,digest,approved=false}){if(!approved)throw Error("selection denied");const rows=await discoverOllama(port,{approved:true});if(!rows.some(x=>x.name===model&&x.digest===digest))throw Error("local model changed");return select(ollamaAdapter({port,model,digest}),"ollama",{model})},
  connectCompatible({port,model,approved=false,serviceControlled=false}={}){if(approved!==true||serviceControlled!==true)throw Error("explicit existing-service trust required");return select(loopbackAdapter({port,model}),"compatible",{model,warning:"User-owned service can forward requests; no offline guarantee."})},
  connectACP({input,output,cwd,approved=false,isolated=false,ownedClose}={}){if(approved!==true||isolated!==true)throw Error("approved isolated ACP transport required");const adapter=acpAdapter({input,output,cwd});return select({...adapter,cancel(){ownedClose?.()}},"acp",{scope:"text-only; no file, terminal or permission grants"})},
  async connectUnixACP({socketPath,cwd,approved=false,serviceControlled=false}={}){
   if(approved!==true||serviceControlled!==true||typeof socketPath!=="string"||!socketPath.startsWith("/")||Buffer.byteLength(socketPath)>100||typeof cwd!=="string"||!cwd.startsWith("/"))throw Error("explicit local ACP service trust required");
   const parent=dirname(socketPath),ps=await lstat(parent),before=await lstat(socketPath),uid=process.getuid?.();
   if(!ps.isDirectory()||ps.isSymbolicLink()||!before.isSocket()||before.isSymbolicLink()||ps.uid!==uid||before.uid!==uid||(ps.mode&0o077)!==0||(before.mode&0o077)!==0||await realpath(parent)!==parent)throw Error("private owner-controlled ACP socket required");
   const work=await lstat(cwd);if(!work.isDirectory()||work.isSymbolicLink()||work.uid!==uid||(work.mode&0o077)!==0||await realpath(cwd)!==cwd)throw Error("private session directory required");
   const socket=net.createConnection({path:socketPath});socket.on("error",()=>{}); // adapter owns subsequent errors.
   try{
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{socket.destroy();reject(Error("ACP timeout"))},5000);socket.once("connect",()=>{clearTimeout(timer);resolve()});socket.once("error",()=>{clearTimeout(timer);reject(Error("ACP unavailable"))})});
    const after=await lstat(socketPath);if(after.ino!==before.ino||after.dev!==before.dev)throw Error("ACP socket changed");
    return this.connectACP({input:socket,output:socket,cwd,approved:true,isolated:true,ownedClose:()=>socket.destroy()});
   }catch(e){socket.destroy();throw e}
  },
  connectBYOK({provider,model,withSecret,approved=false,transport}={}){if(approved!==true)throw Error("explicit paid-provider selection required");return select(byokAdapter({provider,model,withSecret,transport}),"byok",{provider,model})},
  async send(prompt,{approved=false,meteredApproved=false,grants=[]}={}){
   if(!current||busy||approved!==true)throw Error("turn denied");
   if(current.kind==="byok"&&(meteredApproved!==true||grants.length))throw Error("explicit metered turn consent required; cloud grants unavailable");
   if(current.kind==="acp"&&grants.length)throw Error("ACP grants unavailable");
   busy=true;const started=epoch;try{const reply=await host.prompt(prompt,{approved:true,grants});if(started!==epoch)throw Error("provider disconnected");return reply}finally{busy=false}
  },
  disconnect(){epoch++;if(current?.adapter.cancel)current.adapter.cancel();current=null},
  usage(){return current?.adapter.usage??null},history(){return host.history}
 })
}
