// Language-neutral v1 read-only endpoint. Trusted in-process host, no listeners,
// credentials, arbitrary commands or caller-selected viewer. Scope is host-issued.
import {canonical} from './core.mjs';
const FORMAT='paradise.local.v1', MAX=64*1024,H=/^[0-9a-f]{64}$/;
const shape=(x,required,optional=[])=>x&&typeof x==='object'&&!Array.isArray(x)&&required.every(k=>Object.hasOwn(x,k))&&Object.keys(x).every(k=>required.includes(k)||optional.includes(k));
const id=x=>typeof x==='string'&&H.test(x);
export function createProtocolEndpoint({host,authorizedScopes=[]}){
 if(!host||typeof host.perform!=='function'||!Array.isArray(authorizedScopes)||authorizedScopes.some(x=>x!=='community.read'))throw Error('trusted protocol host required');
 const scopes=[...new Set(authorizedScopes)];let negotiated=false,last=0;
 const response=(id,ok,data)=>({format:FORMAT,version:1,id,ok,...(ok?{result:data??null}:{error:{code:data}})});
 return Object.freeze({async perform(input){
  let x;try{const s=canonical(input);if(Buffer.byteLength(s)>MAX)throw Error();x=JSON.parse(s)}catch{return response(null,false,'invalid-request')}
  if(!x||typeof x!=='object'||Array.isArray(x))return response(null,false,'invalid-request');
  if(x.kind==='protocol-hello'){if(negotiated||!shape(x,['kind','versions'])||!Array.isArray(x.versions)||x.versions.length>8||x.versions.some(v=>!Number.isSafeInteger(v)||v<1)||!x.versions.includes(1))return {ok:false,text:'No supported protocol version'};negotiated=true;return {ok:true,text:'Paradise local protocol',protocol:{format:FORMAT,version:1,capabilities:scopes,transport:'private-json-lines'}}}
  const rid=Number.isSafeInteger(x.id)&&x.id>0?x.id:null;
  if(!negotiated||!shape(x,['format','version','id','method','params'])||x.format!==FORMAT||x.version!==1||rid===null||rid<=last)return response(rid,false,'invalid-request');
  last=rid;if(!scopes.includes('community.read'))return response(rid,false,'scope-denied');
  const p=x.params;let request;
  if(x.method==='community.feed'&&shape(p,[],['mode','query','limit','cursor']))request={command:'feed',...p};
  else if(x.method==='community.portfolio'&&shape(p,['actor'],['limit','cursor'])&&id(p.actor))request={command:'community-creator',...p};
  else if(x.method==='community.creation'&&shape(p,['creationId'])&&id(p.creationId))request={command:'community-creation',...p};
  else return response(rid,false,'scope-denied');
  try{const r=await host.perform(request);if(!r?.ok)return response(rid,false,'request-rejected');const out=response(rid,true,r.data);if(Buffer.byteLength(JSON.stringify(out))>MAX)return response(rid,false,'request-rejected');return out}catch{return response(rid,false,'request-rejected')}
 }})
}
