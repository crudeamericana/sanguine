// Read-only local specifications and optional, explicitly approved Ollama pull.
// Sources: https://docs.ollama.com/api/pull and https://ollama.com/library/qwen3
// Sizes are registry estimates (mutable tags); local digest is measured after pull.
import os from 'node:os';
import {statfs} from 'node:fs/promises';
import {createHash,randomBytes} from 'node:crypto';
import {discoverOllama} from './ollama.mjs';
const GiB=1024**3, HOUR=3600000, APPROVAL_MS=5*60*1000, MAX_RESPONSE=1024*1024, MAX_LINE=16384;
const source='https://ollama.com/library/';
const cards=[
 {id:'qwen3:1.7b',displayName:'Qwen3 1.7B',downloadBytes:1400000000,minMemoryBytes:6*GiB,minAvailableBytes:3*GiB},
 {id:'qwen3:4b',displayName:'Qwen3 4B',downloadBytes:2500000000,minMemoryBytes:8*GiB,minAvailableBytes:5*GiB},
 {id:'qwen3:8b',displayName:'Qwen3 8B',downloadBytes:5200000000,minMemoryBytes:16*GiB,minAvailableBytes:9*GiB}
].map(c=>Object.freeze({...c,minDiskBytes:Math.ceil(c.downloadBytes*1.25)+GiB,tools:true,license:'Apache-2.0',source:source+c.id,estimated:true}));
const byId=new Map(cards.map(c=>[c.id,c]));
function ck(v,m){if(!v)throw Error(m)}
function bytes(n){return Number.isSafeInteger(n)&&n>=0?n:null}
function clampBig(value){return value<=BigInt(Number.MAX_SAFE_INTEGER)&&value>=0n?Number(value):null}
export async function scanHardware({modelDirectory}={}){
 const platform=os.platform(),arch=os.arch(),totalMemoryBytes=bytes(os.totalmem()),availableMemoryBytes=bytes(os.freemem());
 let diskFreeBytes=null;
 try{const s=await statfs(modelDirectory??os.homedir(),{bigint:true});diskFreeBytes=clampBig(s.bavail*s.bsize)}catch{}
 return Object.freeze({platform,arch,cpuCount:Math.max(1,os.availableParallelism()),
  totalMemoryBytes,availableMemoryBytes,diskFreeBytes,diskScope:modelDirectory?'selected-store-filesystem':'home-filesystem-estimate',
  accelerator:platform==='darwin'&&arch==='arm64'?'apple-silicon-candidate':'unknown',
  accelerationVerified:false});
}
export function recommendModels(hardware){
 ck(hardware&&typeof hardware==='object','hardware summary required');
 const total=bytes(hardware.totalMemoryBytes),available=bytes(hardware.availableMemoryBytes),disk=bytes(hardware.diskFreeBytes);
 return cards.map(c=>{
  const memoryFits=total!==null&&total>=c.minMemoryBytes,diskFits=disk!==null&&disk>=c.minDiskBytes,availableFits=available!==null&&available>=c.minAvailableBytes;
  return {...c,memoryFits,diskFits,availableFits,recommended:memoryFits&&diskFits&&availableFits,
   requirements:{minMemoryBytes:c.minMemoryBytes,minAvailableBytes:c.minAvailableBytes,minDiskBytes:c.minDiskBytes,context:'small-context estimate; performance and tool reliability vary',diskScope:hardware.diskScope??'unknown'}};
 });
}
function endpoint(port){ck(Number.isInteger(port)&&port>=1024&&port<=65535,'invalid local port');return 'http://127.0.0.1:'+port+'/api/pull'}
function digest(value){return createHash('sha256').update(JSON.stringify(value)).digest('hex')}
/**
 * Host-only controller. prepare and pull both require UI consent; never auto-pull.
 * Registry tag/size may change. Local Ollama performs the external download;
 * abort cancels the request but cannot promise removal of partial daemon files.
 * The resulting tag/digest must be selected explicitly in the inference adapter.
 */
export function createModelPullController({port=11434,modelDirectory,scan=()=>scanHardware({modelDirectory}),discover=discoverOllama,request=fetch,now=Date.now}={}){
 const url=endpoint(port);let pending=null,active=null,last=null,preparing=false,generation=0;
 const time=()=>{const t=now();ck(Number.isSafeInteger(t)&&t>=0&&t<Number.MAX_SAFE_INTEGER-APPROVAL_MS,'invalid clock');return t};
 const models=async(signal)=>discover(port,{approved:true,signal});
 async function fits(modelId){const h=await scan();const m=recommendModels(h).find(x=>x.id===modelId);ck(m?.recommended,'model exceeds current conservative memory or disk estimates');return m}
 async function prepare(modelId,{approved=false}={}){
  ck(approved===true,'explicit local discovery approval required');ck(!active&&!preparing,'pull or preparation already active');ck(byId.has(modelId),'uncurated local model');
  preparing=true;pending=null;const attempt=++generation;
  try{const model=await fits(modelId),installed=await models();ck(!active&&generation===attempt,'preparation canceled');ck(!installed.some(x=>x.name===modelId),'model already installed; connect existing model instead');
  const issuedAt=time(),ticket=randomBytes(32).toString('hex');
  const body={ticket,modelId,downloadBytes:model.downloadBytes,minDiskBytes:model.minDiskBytes,minMemoryBytes:model.minMemoryBytes,port,issuedAt,expiresAt:issuedAt+APPROVAL_MS};
  pending={...body,digest:digest(body)};return {...pending,displayName:model.displayName,license:model.license,source:model.source,estimated:true,diskScope:model.requirements.diskScope,
   notice:'Optional model download by local Ollama; sizes are estimates, registry tag may change. Confirm storage location. No AI model is bundled.'};
  }finally{preparing=false}
 }
 async function pull({ticket,digest:approvedDigest,approved=false}={}){
  ck(approved===true,'explicit model download approval required');ck(!active,'pull already active');
  const approval=pending,t=time();
  ck(approval&&ticket===approval.ticket&&approvedDigest===approval.digest&&t>=approval.issuedAt&&t<approval.expiresAt,'stale or mismatched model approval');
  pending=null;const controller=new AbortController();active=controller;last=null;
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(HOUR)]);
  try{
   await fits(approval.modelId);
   ck(!(await models(signal)).some(x=>x.name===approval.modelId),'model already installed; connect existing model instead');
   ck(!signal.aborted&&time()<approval.expiresAt,'model download canceled or approval expired');
   const response=await request(url,{method:'POST',redirect:'error',signal,headers:{'content-type':'application/json'},body:JSON.stringify({model:approval.modelId,insecure:false,stream:true})});
   ck(response.ok&&response.body,'local model pull unavailable');
   const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let buffer='',count=0,success=false;
   function frame(line){
    ck(!success&&Buffer.byteLength(line)<=MAX_LINE,'invalid model progress frame');
    const obj=JSON.parse(line);ck(obj&&typeof obj.status==='string'&&obj.status.length<=128&&!obj.error,'local model pull failed');
    // Only numeric progress and a fixed status are exposed; arbitrary daemon text is not.
    const total=obj.total===undefined?null:bytes(obj.total),completed=obj.completed===undefined?null:bytes(obj.completed);
    ck((obj.total===undefined||total!==null)&&(obj.completed===undefined||completed!==null)&&
      (completed===null||total!==null&&completed<=total)&&
      (total===null||total<=Math.ceil(approval.downloadBytes*1.25)),'model download estimate exceeded or invalid progress');
    success=obj.status==='success';last={state:success?'verifying':'downloading',totalBytes:total,completedBytes:completed};
   }
   try{
    for(;;){const {done,value}=await reader.read();if(done)break;count+=value.byteLength;ck(count<=MAX_RESPONSE,'model progress response too large');buffer+=decoder.decode(value,{stream:true});let nl;while((nl=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,nl).trim();buffer=buffer.slice(nl+1);if(line)frame(line)}ck(Buffer.byteLength(buffer)<=MAX_LINE,'model progress frame too large')}
    buffer+=decoder.decode();if(buffer.trim())frame(buffer.trim());
    ck(success&&!signal.aborted,'model pull not completed');
   }finally{await reader.cancel().catch(()=>{})}
   const installed=await models(signal),selected=installed.find(x=>x.name===approval.modelId);
   ck(selected&&/^[a-f0-9]{64}$/.test(selected.digest),'download completion not observed in local model list');
   ck(selected.size<=Math.ceil(approval.downloadBytes*1.25),'downloaded model size exceeded estimate; review local model');
   last={state:'completed',totalBytes:selected.size,completedBytes:selected.size};return {modelId:approval.modelId,digest:selected.digest,sizeBytes:selected.size,readyForExplicitConnection:true};
  }catch(e){last={state:'failed',totalBytes:null,completedBytes:null};controller.abort();throw e}
  finally{active=null}
 }
 return Object.freeze({prepare,pull,cancel(){generation++;pending=null;active?.abort()},progress(){return last?{...last}:null}});
}
