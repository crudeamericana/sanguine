// Narrow, user-approved loopback MCP client. No subprocess launch, remote endpoints,
// redirects, credentials, automatic tool calls, resource access or server-driven actions.
// Protocol references: https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
// https://modelcontextprotocol.io/specification/2025-11-25/basic/transports
import {request} from 'node:http';
import {createHash,randomBytes} from 'node:crypto';
const MODERN='2026-07-28',LEGACY='2025-11-25',MAX=65536,MAX_ARGS=8192,MAX_TOOLS=64,TIMEOUT=10000;
const fail=()=>{throw Error('local MCP operation denied or unsupported')};
const toolName=/^[A-Za-z0-9_.-]{1,128}$/;
function plain(v){return v!==null&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v))}
function canonical(v){
 let nodes=0;function enc(x,d){
  if(++nodes>4096||d>16)fail();
  if(x===null||typeof x==='boolean'||typeof x==='string'||typeof x==='number'&&Number.isFinite(x))return JSON.stringify(x);
  if(Array.isArray(x)){if(x.length>512||Reflect.ownKeys(x).length!==x.length+1)fail();return '['+Array.from({length:x.length},(_,i)=>{const y=Object.getOwnPropertyDescriptor(x,String(i));if(!y||!Object.hasOwn(y,'value'))fail();return enc(y.value,d+1)}).join(',')+']'}
  if(!plain(x))fail();const keys=Object.keys(x).sort();if(keys.length>128||Reflect.ownKeys(x).length!==keys.length)fail();
  return '{'+keys.map(k=>{const p=Object.getOwnPropertyDescriptor(x,k);if(!p||!Object.hasOwn(p,'value')||['__proto__','constructor','prototype'].includes(k))fail();return JSON.stringify(k)+':'+enc(p.value,d+1)}).join(',')+'}';
 }
 const out=enc(v,0);if(Buffer.byteLength(out)>MAX)fail();return out;
}
const hash=v=>createHash('sha256').update(canonical(v)).digest('hex');
const clone=x=>JSON.parse(canonical(x));
function containsHeaderHint(x){return x&&typeof x==='object'&&(Object.hasOwn(x,'x-mcp-header')||Object.values(x).some(containsHeaderHint))}
function post({port,path,headers,msg,signal}){
 const body=canonical(msg);
 return new Promise((resolve,reject)=>{
  let settled=false,req,res,timer;
  const settle=(err,value)=>{if(settled)return;settled=true;clearTimeout(timer);if(signal)signal.removeEventListener('abort',deny);if(res&&!res.complete)res.destroy();if(req&&!req.destroyed)req.destroy();err?reject(err):resolve(value)};
  const deny=()=>settle(Error('local MCP response unavailable or unsupported'));
  if(signal?.aborted)return deny();signal?.addEventListener('abort',deny,{once:true});
  timer=setTimeout(deny,TIMEOUT);
  req=request({hostname:'127.0.0.1',port,path,method:'POST',agent:false,headers:{...headers,'Content-Length':Buffer.byteLength(body)}},r=>{
   res=r;if(r.statusCode!==200&&r.statusCode!==202)return deny();
   if(r.headers['content-encoding']&&r.headers['content-encoding']!=='identity')return deny();
   if(r.headers['content-length']&&Number(r.headers['content-length'])>MAX)return deny();
   const chunks=[];let size=0;
   r.on('data',c=>{size+=c.length;if(size>MAX)return deny();chunks.push(c)});
   r.on('error',deny);r.on('aborted',deny);
   r.on('end',()=>{try{const text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)),type=String(r.headers['content-type']??'').split(';')[0].trim();
    if(r.statusCode===202){if(text.length)fail();return settle(null,{status:202,session:r.headers['mcp-session-id'],value:null})}
    let value;
    if(type==='application/json')value=JSON.parse(text);
    else if(type==='text/event-stream'){
      // Finite request-scoped SSE only; never answer server RPC or follow stream URLs.
      const frames=text.replace(/\r\n/g,'\n').split('\n\n').filter(Boolean);
      for(const frame of frames){const lines=frame.split('\n'),data=lines.filter(l=>l.startsWith('data:')).map(l=>l.slice(5).replace(/^ /,'')).join('\n');
       if(!data)continue;const e=JSON.parse(data);
       if(plain(e)&&e.jsonrpc==='2.0'&&!Object.hasOwn(e,'id')&&['notifications/progress','notifications/message'].includes(e.method))continue;
       if(value!==undefined||!plain(e)||Object.hasOwn(e,'method'))fail();value=e;
      }
      if(value===undefined)fail();
    }else fail();
    settle(null,{status:200,session:r.headers['mcp-session-id'],value});
   }catch{deny()}});
  });
  req.on('error',deny);req.end(body);
 });
}
export function createLocalMcpClient({port,path='/mcp',protocolVersion=MODERN,approved=false,serviceControlled=false}={}){
 if(approved!==true||serviceControlled!==true||!Number.isInteger(port)||port<1024||port>65535||typeof path!=='string'||!/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\/?$/.test(path)||![MODERN,LEGACY].includes(protocolVersion))fail();
 const modern=protocolVersion===MODERN,endpoint='http://127.0.0.1:'+port+path;
 const instance=randomBytes(16).toString('hex'),tools=new Map(),pending=new Map(),stop=new AbortController();
 let state='new',session=null,seq=0,busy=false,revision=0;
 async function rpc(method,params={},notification=false){
  const headers={'Content-Type':'application/json','Accept':'application/json, text/event-stream','MCP-Protocol-Version':protocolVersion};
  if(modern){headers['Mcp-Method']=method;if(method==='tools/call')headers['Mcp-Name']=params.name;
    params={...params,_meta:{'io.modelcontextprotocol/protocolVersion':protocolVersion,'io.modelcontextprotocol/clientInfo':{name:'Paradise',version:'1'},'io.modelcontextprotocol/clientCapabilities':{}}};
  }else if(session)headers['Mcp-Session-Id']=session;
  const id=++seq,msg={jsonrpc:'2.0',...(notification?{}:{id}),method,params};
  const out=await post({port,path,headers,msg,signal:stop.signal});
  if(state==='closed')fail();
  if(out.session!==undefined){
   if(modern||typeof out.session!=='string'||!/^[A-Za-z0-9._~-]{1,128}$/.test(out.session))fail();
   if(method==='initialize'&&session===null)session=out.session;else if(out.session!==session)fail();
  }
  if(notification){if(out.status!==202)fail();return null}
  const v=out.value;if(out.status!==200||!plain(v)||v.jsonrpc!=='2.0'||v.id!==id||Object.hasOwn(v,'method')||Object.hasOwn(v,'error')||!plain(v.result))fail();
  const r=clone(v.result);if(Object.hasOwn(r,'inputRequests')||r.resultType==='input_required'||(modern&&r.resultType&&r.resultType!=='complete'))fail();return r;
 }
 async function exclusive(fn){if(busy||state==='closed')fail();busy=true;try{return await fn()}finally{busy=false}}
 async function connect(){return exclusive(async()=>{
   if(state!=='new')fail();state='connecting';
   try{
    const result=modern?await rpc('server/discover'):await rpc('initialize',{protocolVersion,capabilities:{},clientInfo:{name:'Paradise',version:'1'}});
    if(!modern&&result.protocolVersion!==protocolVersion)fail();
    if(!plain(result.capabilities)||!plain(result.capabilities.tools))fail();
    if(!modern)await rpc('notifications/initialized',{},true);
    state='ready';return {endpoint,protocolVersion,tools:true};
   }catch(e){state='closed';throw e}
 })}
 async function listTools(){return exclusive(async()=>{
  if(state!=='ready')fail();
  pending.clear();tools.clear();revision++;
  const result=await rpc('tools/list');
  if(!Array.isArray(result.tools)||result.tools.length>MAX_TOOLS||result.nextCursor)fail();
  const next=new Map();
  for(const v of result.tools){
   if(!plain(v)||typeof v.name!=='string'||!toolName.test(v.name)||next.has(v.name)||!plain(v.inputSchema)||containsHeaderHint(v.inputSchema))fail();
   const desc=typeof v.description==='string'?v.description:'';
   if(Buffer.byteLength(desc)>2048)fail();
   // Never treat server descriptions or annotations as instructions or permission.
   const t={name:v.name,description:desc,inputSchema:clone(v.inputSchema)};
   next.set(t.name,t);
  }
  for(const [k,v] of next)tools.set(k,v);
  return clone([...tools.values()]);
 })}
 function prepareCall(name,args){
  if(state!=='ready'||busy||typeof name!=='string'||!tools.has(name)||!plain(args)||Buffer.byteLength(canonical(args))>MAX_ARGS||pending.size>=16)fail();
  const token=randomBytes(16).toString('hex'),details={endpoint,protocolVersion,instance,revision,name,arguments:clone(args),schemaDigest:hash(tools.get(name)),token};
  const digest=hash(details);pending.set(token,{details,digest});return {...clone(details),digest};
 }
 async function callTool({token,approvedDigest,approved=false}={}){return exclusive(async()=>{
  if(state!=='ready'||approved!==true)fail();
  const p=pending.get(token);if(!p||approvedDigest!==p.digest||p.details.revision!==revision||!tools.has(p.details.name)||p.details.schemaDigest!==hash(tools.get(p.details.name)))fail();
  // Consume before dispatch. Never retry automatically even on uncertain failure.
  pending.delete(token);
  const r=await rpc('tools/call',{name:p.details.name,arguments:p.details.arguments});
  if(!Array.isArray(r.content)||r.content.length>32||r.content.some(c=>!plain(c)||c.type!=='text'||typeof c.text!=='string'))fail();
  return {content:r.content.map(c=>({type:'text',text:c.text})),isError:r.isError===true};
 })}
 function close(){state='closed';pending.clear();tools.clear();session=null;stop.abort()}
 return Object.freeze({endpoint,protocolVersion,connect,listTools,prepareCall,callTool,close});
}

export async function createLocalMCP({port,path='/mcp',protocol=MODERN,approved=false,serviceControlled=false}={}){
 const client=createLocalMcpClient({port,path,protocolVersion:protocol,approved,serviceControlled});
 await client.connect();
 return Object.freeze({endpoint:client.endpoint,protocol:client.protocolVersion,list:client.listTools,
   prepare({name,args,approved=false}={}){if(approved!==true)fail();const v=client.prepareCall(name,args);return {...v,ticket:v.token}},
   call({ticket,digest,approved=false}={}){return client.callTool({token:ticket,approvedDigest:digest,approved})},close:client.close});
}
