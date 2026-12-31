// Isolated QA manifest contract. This module never interprets or runs bytes.
import {createHash} from 'node:crypto';
import {canonical} from '../app-framework/protocol.mjs';
export const FORMAT='paradise.creative.manifest.v1';
export const ABI='paradise.creative.held.v1';
export const PREVIEW='preview:frame';
export const LIMITS=Object.freeze({artifactBytes:256*1024,manifestBytes:2048,fuel:100000,memoryBytes:16*1024*1024,wallMs:5000,frameBytes:16*1024,frameWidth:1024,frameHeight:1024,commands:32,events:64,storageBytes:0,childProcesses:0,activeInstances:1});
const H=/^[a-f0-9]{64}$/;
export const hex=x=>typeof x==='string'&&H.test(x);
export const hashBytes=b=>createHash('sha256').update(b).digest('hex');
export const digest=x=>hashBytes(Buffer.from(canonical(x)));
export const check=(ok,msg)=>{if(!ok)throw Error(msg)};
export const exact=(v,ks)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
export const int=(v,min,max)=>Number.isSafeInteger(v)&&!Object.is(v,-0)&&v>=min&&v<=max;
export const limitsMatch=v=>exact(v,Object.keys(LIMITS))&&Object.keys(LIMITS).every(k=>v[k]===LIMITS[k]);
export const capsMatch=v=>Array.isArray(v)&&(v.length===0||v.length===1&&v[0]===PREVIEW);
const tokenPrefix='paradise.synthetic-creative.v1:';
const wasmMagic=Buffer.from([0,97,115,109,1,0,0,0]);
export function syntheticCreativeToken(n){check(int(n,1,999999),'synthetic token number');return Buffer.from(tokenPrefix+String(n)+'\n')}
function inspectArtifact(kind,bytes){
 if(kind==='synthetic-token-v1'){
  const t=bytes.toString('ascii');check(bytes.length<=64&&Buffer.from(t,'ascii').equals(bytes)&&t.startsWith(tokenPrefix)&&/^[1-9][0-9]{0,5}\n$/.test(t.slice(tokenPrefix.length)),'invalid synthetic token');
 }else check(kind==='wasm-v1-held'&&bytes.length>=8&&bytes.subarray(0,8).equals(wasmMagic),'unsupported held artifact envelope');
 // A WASM header is not module validation; all such content is opaque and held.
}
export function makeCreativeCandidate(input){
 check(exact(input,['author','kind','artifact',...(Object.hasOwn(input??{},'capabilityRequests')?['capabilityRequests']:[])]),'invalid builder shape');
 const {author,kind,artifact,capabilityRequests=[]}=input;
 check(hex(author)&&capsMatch(capabilityRequests)&&Buffer.isBuffer(artifact)&&artifact.length>0&&artifact.length<=LIMITS.artifactBytes,'invalid candidate input');
 inspectArtifact(kind,artifact);
 const manifest={format:FORMAT,author,entrypoint:'main',runtimeABI:ABI,artifact:{kind,size:artifact.length,sha256:hashBytes(artifact)},capabilityRequests:[...capabilityRequests],limits:{...LIMITS},provenance:{kind:'private-root-unverified',parent:null}};
 return {manifest:Buffer.from(canonical(manifest)+'\n'),artifact:Buffer.from(artifact)};
}
export function inspectCreativeCandidate(input){
 check(exact(input,['manifest','artifact'])&&Buffer.isBuffer(input.manifest)&&input.manifest.length>0&&input.manifest.length<=LIMITS.manifestBytes&&Buffer.isBuffer(input.artifact)&&input.artifact.length>0&&input.artifact.length<=LIMITS.artifactBytes,'candidate byte bound');
 const mb=Buffer.from(input.manifest),bytes=Buffer.from(input.artifact);let m;
 try{const text=new TextDecoder('utf-8',{fatal:true}).decode(mb);m=JSON.parse(text);check(text===canonical(m)+'\n','noncanonical manifest')}catch{throw Error('invalid canonical manifest')}
 check(exact(m,['format','author','entrypoint','runtimeABI','artifact','capabilityRequests','limits','provenance'])&&m.format===FORMAT&&hex(m.author)&&m.entrypoint==='main'&&m.runtimeABI===ABI&&capsMatch(m.capabilityRequests)&&limitsMatch(m.limits),'unsupported manifest');
 check(exact(m.provenance,['kind','parent'])&&m.provenance.kind==='private-root-unverified'&&m.provenance.parent===null,'signed/derived provenance held');
 check(exact(m.artifact,['kind','size','sha256'])&&m.artifact.size===bytes.length&&hex(m.artifact.sha256)&&m.artifact.sha256===hashBytes(bytes),'artifact digest mismatch');inspectArtifact(m.artifact.kind,bytes);
 return Object.freeze({identity:hashBytes(mb),artifactDigest:m.artifact.sha256,kind:m.artifact.kind,manifest:()=>structuredClone(m),bytes:()=>({manifest:Buffer.from(mb),artifact:Buffer.from(bytes)}),executionHeld:true,verifiedSignature:false,authority:'none'});
}
