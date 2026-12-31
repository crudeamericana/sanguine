// Unshipped 7A.3 candidate. Never registered with production dispatch.
import {decodeStreamRequest,encodeStreamFrame,completedProof,STREAM_LIMITS as L} from './stream-contract.mjs';
const nameOK=s=>typeof s==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,99}$/.test(s)&&!s.toLowerCase().includes('cloud');
const digestOK=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const reject=()=>{throw Error('invalid local stream')};
const remote=o=>Object.hasOwn(o,'remote_model')||Object.hasOwn(o,'remote_host');
const object=o=>o!==null&&typeof o==='object'&&!Array.isArray(o);
const count=n=>Number.isSafeInteger(n)&&n>=0;
const allowedRow=new Set(['model','created_at','message','done','done_reason','total_duration','load_duration','prompt_eval_count','prompt_eval_duration','eval_count','eval_duration']);
// JSON.parse accepts duplicates; scan string keys per object before parsing.
function strictJSON(bytes){
 const s=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
 const stack=[];let previous='';
 const tokens=s.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]:,]|[^\s{}\[\]:,"]+/g);
 for(const m of tokens){
  const t=m[0];
  if(t==='{')stack.push(new Set());
  else if(t==='[')stack.push(null);
  else if(t==='}'||t===']')stack.pop();
  else if(t===':'&&stack.at(-1) instanceof Set){
   const k=JSON.parse(previous);const seen=stack.at(-1);if(seen.has(k))reject();seen.add(k);
  }
  previous=t;
 }
 return JSON.parse(s);
}
async function* lines(response,signal,{rowLimit=65536,wireLimit=1048576}={}){
 if(!response.ok||!response.body)reject();
 const reader=response.body.getReader();let pending=Buffer.alloc(0),wire=0;
 try{
  for(;;){
   signal.throwIfAborted();
   const {done,value}=await reader.read();if(done)break;
   wire+=value.byteLength;if(wire>wireLimit)reject();
   const b=Buffer.from(value);let i=0;
   while(i<b.length){
    const n=b.indexOf(10,i),end=n<0?b.length:n+1;
    if(pending.length+end-i>rowLimit)reject();
    pending=Buffer.concat([pending,b.subarray(i,end)]);i=end;
    if(n>=0){const line=pending;pending=Buffer.alloc(0);yield strictJSON(line.subarray(0,-1))}
   }
  }
  if(pending.length)reject();
 }finally{await reader.cancel().catch(()=>{})}
}
async function boundedJSON(response,signal){
 if(!response.ok||!response.body)reject();
 const reader=response.body.getReader();let total=0;const chunks=[];
 try{for(;;){signal.throwIfAborted();const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>262144)reject();chunks.push(Buffer.from(value))}}
 finally{await reader.cancel().catch(()=>{})}
 return strictJSON(Buffer.concat(chunks));
}
export function localStreamCandidate({port=11434,model,digest,streamingApproved=false,isCurrent,deadlineMs=L.deadlineMs}={}){
 if(streamingApproved!==true||!Number.isInteger(port)||port<1024||port>65535||!nameOK(model)||!digestOK(digest)||typeof isCurrent!=='function'||!Number.isSafeInteger(deadlineMs)||deadlineMs<1||deadlineMs>L.deadlineMs)reject();
 let active=null,metrics=null;
 const fetchLocal=(path,signal,body)=>fetch('http://127.0.0.1:'+port+path,{redirect:'error',signal,method:body===undefined?'GET':'POST',...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
 async function verify(signal){
  const status=await boundedJSON(await fetchLocal('/api/status',signal),signal);
  if(!object(status)||status.cloud?.disabled!==true||remote(status))reject();
  const tags=await boundedJSON(await fetchLocal('/api/tags',signal),signal);
  if(!object(tags)||!Array.isArray(tags.models)||tags.models.length>1000||remote(tags))reject();
  const matching=tags.models.filter(r=>object(r)&&r.name===model);
  if(matching.length!==1||remote(matching[0])||typeof matching[0].digest!=='string'||matching[0].digest.replace(/^sha256:/,'')!==digest||!Number.isSafeInteger(matching[0].size)||matching[0].size<=0)reject();
  const x=await boundedJSON(await fetchLocal('/api/show',signal,{model,verbose:false}),signal);
  if(!object(x)||remote(x)||!Array.isArray(x.capabilities)||!x.capabilities.includes('completion'))reject();
 }
 return {get metrics(){return metrics&&{...metrics}},cancel(){active?.abort()},
  async *stream(requestBytes,expected){
   const r=decodeStreamRequest(requestBytes,expected);
   const bind=Object.freeze({turnId:r.turnId,epoch:r.epoch});
   if(active||isCurrent(bind)!==true)reject();
   const controller=new AbortController(),timeout=AbortSignal.timeout(deadlineMs);
   const signal=AbortSignal.any([timeout,controller.signal]);active=controller;metrics=null;
   let seq=0,bytes=0,rows=0,exact='',terminal=null,first=null,start=performance.now();
   const frame=(kind,extra={})=>encodeStreamFrame({version:1,...bind,seq:seq++,kind,...extra},bind);
   const current=()=>{signal.throwIfAborted();if(isCurrent(bind)!==true)reject()};
   try{
    current();await verify(signal);current();
    yield frame('started');
    current();
    const resp=await fetchLocal('/api/chat',signal,{model,messages:[{role:'user',content:r.text}],stream:true,think:false,keep_alive:0,options:{num_ctx:2048,num_predict:128,temperature:0}});
    for await(const row of lines(resp,signal)){
     current();
     if(++rows>L.frames-2||terminal||!object(row)||Object.keys(row).some(k=>!allowedRow.has(k))||row.model!==model||typeof row.done!=='boolean'||!object(row.message)||Object.keys(row.message).some(k=>k!=='role'&&k!=='content')||row.message.role!=='assistant'||typeof row.message.content!=='string'||!row.message.content.isWellFormed())reject();
     const piece=row.message.content,n=Buffer.byteLength(piece);
     if(n>L.deltaBytes||bytes+n>L.textBytes||seq>=L.frames-1)reject();
     if(row.done){if(!count(row.prompt_eval_count)||!count(row.eval_count)||row.done_reason!=='stop')reject();terminal={promptTokens:row.prompt_eval_count,outputTokens:row.eval_count}}
     else if(Object.hasOwn(row,'eval_count')||Object.hasOwn(row,'prompt_eval_count')||Object.hasOwn(row,'done_reason'))reject();
     if(n){bytes+=n;exact+=piece;if(first===null)first=performance.now()-start;yield frame('delta',{text:piece})}
    }
    current();if(!terminal||first===null)reject();const proof=completedProof(exact);
    await verify(signal);current();
    metrics=Object.freeze({firstValidatedDeltaMs:first,completedMs:performance.now()-start,...terminal});
    yield frame('completed',proof);
   }catch{
    metrics=null;
    // Before started, fail without inventing an authorized stream.
    if(seq===0)throw Error('Local stream unavailable');
    yield frame(controller.signal.aborted||isCurrent(bind)!==true?'cancelled':'failed',controller.signal.aborted||isCurrent(bind)!==true?{}:{code:timeout.aborted?'deadline':'invalid-response'});
   }finally{controller.abort();active=null}
  }};
}
