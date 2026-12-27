// Optional external-agent stdio MCP entrypoint. User configures their own agent to launch it.
// No socket, credentials, local files, shell, installation, publication, or implicit grants.
import {listTemplates,createTemplatePackage} from '../app-framework/design.mjs';
import {inspectPackage} from '../app-framework/protocol.mjs';
import {pathToFileURL} from 'node:url';
const MODERN='2026-07-28',LEGACY='2025-11-25',MAX=12000;
const text=v=>({content:[{type:'text',text:JSON.stringify(v)}]});
const plain=o=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.getPrototypeOf(o)===Object.prototype;
const exact=(o,keys)=>plain(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const tools=[
 {name:'paradise.templates',description:'List original local data-only dashboard templates. No user data or network access.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
 {name:'paradise.template_draft',description:'Create exact preview bytes for an owner-reviewed private literal dashboard. Does not install, execute, sign or publish.',inputSchema:{type:'object',properties:{templateId:{type:'string'},id:{type:'string'},title:{type:'string'},values:{type:'object',additionalProperties:{type:'string'}}},required:['templateId','id','title','values'],additionalProperties:false}}
];
export function createDraftMcp(){
 let legacy=false,initialized=false;
 const fail=(id,code,message)=>({jsonrpc:'2.0',id,error:{code,message}});
 return request=>{
  const id=request?.id??null;
  if(!plain(request)||request.jsonrpc!=='2.0'||typeof request.method!=='string'||(id!==null&&(!Number.isSafeInteger(id)&&typeof id!=='string')))return fail(id,-32600,'Invalid request');
  const p=request.params??{},version=p?._meta?.['io.modelcontextprotocol/protocolVersion'];
  const result=v=>({jsonrpc:'2.0',id,result:v});
  try{
   if(request.method==='server/discover'&&version===MODERN&&id!==null)return result({protocolVersions:[MODERN,LEGACY],serverInfo:{name:'Paradise draft tools',version:'1'},capabilities:{tools:{}}});
   if(request.method==='initialize'&&p.protocolVersion===LEGACY&&id!==null&&!legacy){legacy=true;return result({protocolVersion:LEGACY,serverInfo:{name:'Paradise draft tools',version:'1'},capabilities:{tools:{}}})}
   if(request.method==='notifications/initialized'&&legacy&&id===null){initialized=true;return null}
   if(!(version===MODERN||legacy&&initialized)||id===null)return fail(id,-32000,'Unsupported or uninitialized protocol');
   if(request.method==='tools/list')return result({tools});
   if(request.method!=='tools/call')return fail(id,-32601,'Method unavailable');
   const args=p.arguments??{};
   if(p.name==='paradise.templates'&&exact(args,[]))return result(text(listTemplates()));
   if(p.name==='paradise.template_draft'&&exact(args,['templateId','id','title','values'])){
    const pkg=inspectPackage(createTemplatePackage(args.templateId,{id:args.id,title:args.title,version:'1.0.0',license:'UNLICENSED',values:args.values}));
    return result(text({manifest:pkg.manifest,digest:pkg.digest,preview:pkg.widget.blocks,resources:[],bytes:pkg.bytes,installed:false,published:false}));
   }
   return fail(id,-32602,'Unsupported draft tool or arguments');
  }catch{return fail(id,-32602,'Draft rejected')}
 };
}
async function main(){
 const handle=createDraftMcp();let buffer=Buffer.alloc(0);
 for await(const chunk of process.stdin){buffer=Buffer.concat([buffer,chunk]);let nl;
  while((nl=buffer.indexOf(10))!==-1){if(nl>MAX)return;const line=buffer.subarray(0,nl);buffer=buffer.subarray(nl+1);let response;
   try{response=handle(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(line)))}catch{response={jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid JSON'}}}
   if(response!==null){const out=JSON.stringify(response);if(Buffer.byteLength(out)>20000)return;process.stdout.write(out+'\n')}
  }if(buffer.length>MAX)return;
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{process.exitCode=1});
