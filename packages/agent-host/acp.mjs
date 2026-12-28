// ACP v1 narrow text-only client over a trusted host-provided private stream.
// No process launch, no file/terminal/MCP grants, no authentication support.
export function acpAdapter({input,output,cwd,allowAdvertisedAuth=false}) {
 if(typeof cwd!=="string"||!cwd.startsWith("/"))throw new Error("absolute session directory required");
 let buf="",nextId=1,dead=false,active=null,session=null,init=false,busy=false,frameCount=0;
 const pending=new Map();
 function fail(err){dead=true;for(const p of pending.values()){clearTimeout(p.timer);p.reject(err)}pending.clear()}
 function send(value){if(dead)throw new Error("ACP closed");output.write(JSON.stringify(value)+"\n");}
 function incoming(line){
  const m=JSON.parse(line);if(++frameCount>2048||!m||typeof m!=="object"||Array.isArray(m)||m.jsonrpc!=="2.0")throw new Error("invalid ACP message");
  if(m.method&&m.id!==undefined){
   // Explicitly cancel requests for permission, deny all file/terminal and unknown tools.
   if(m.method==="session/request_permission")send({jsonrpc:"2.0",id:m.id,result:{outcome:{outcome:"cancelled"}}});
   else send({jsonrpc:"2.0",id:m.id,error:{code:-32601,message:"Client capability unavailable"}});
   return;
  }
  if(m.method==="session/update"){
   const u=m.params?.update;
   if(active && m.params.sessionId===session && u?.sessionUpdate==="agent_message_chunk" && u.content?.type==="text"){
    if(typeof u.content.text!=="string")throw new Error("ACP text malformed");
    active.text+=u.content.text;
    if(Buffer.byteLength(active.text)>8192)throw new Error("ACP response too large");
   }
   return;
  }
  const p=pending.get(m.id);
  if(p){pending.delete(m.id);clearTimeout(p.timer);if(m.error)p.reject(new Error("ACP rejected request"));else p.resolve(m.result)}
 }
 input.setEncoding("utf8");
 input.on("data",chunk=>{
  if(dead)return;
  buf+=chunk;
  try{
   while(buf.includes("\n")){
    const i=buf.indexOf("\n");if(i>65536||Buffer.byteLength(buf.slice(0,i))>65536)throw new Error("ACP frame too large");
    const line=buf.slice(0,i);buf=buf.slice(i+1);incoming(line);
   }
   if(Buffer.byteLength(buf)>65536)throw new Error("ACP frame too large");
  }catch(e){fail(e);input.destroy();}
 });
 input.on("error",fail);input.on("end",()=>fail(new Error("ACP closed")));output.on("error",fail);
 function rpc(method,params){
  return new Promise((resolve,reject)=>{
   if(dead){reject(new Error("ACP closed"));return}
   const id=nextId++;
   const timer=setTimeout(()=>{fail(new Error("ACP timeout"));input.destroy()},10000);
   pending.set(id,{resolve,reject,timer});
   try{send({jsonrpc:"2.0",id,method,params})}catch(e){fail(e)}
  });
 }
 return {cancel(){fail(new Error("ACP disconnected"));input.destroy();if(output!==input)output.destroy()},async turn({prompt,toolResult}){
  if(toolResult||busy||dead||typeof prompt!=="string"||!prompt.trim()||Buffer.byteLength(prompt)>8192)throw new Error("ACP turn not allowed");
  busy=true;frameCount=0;try{
  if(!init){
   const result=await rpc("initialize",{protocolVersion:1,clientCapabilities:{},clientInfo:{name:"sanguine",version:"0.1.0"}});
   if(result?.protocolVersion!==1||(!allowAdvertisedAuth&&result.authMethods?.length))throw new Error("ACP version or authentication unavailable");
   const create=await rpc("session/new",{cwd,mcpServers:[]});
   if(typeof create?.sessionId!=="string"||!create.sessionId.length||Buffer.byteLength(create.sessionId)>256)throw new Error("invalid ACP session");
   session=create.sessionId;init=true;
  }
  active={text:""};
  try{
   const result=await rpc("session/prompt",{sessionId:session,prompt:[{type:"text",text:prompt}]});
   if(result?.stopReason!=="end_turn")throw new Error("ACP turn not completed");
   return {text:active.text};
  }finally{active=null}
  }finally{busy=false}
 }};
}
