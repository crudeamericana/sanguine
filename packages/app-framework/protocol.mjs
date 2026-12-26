// Sanguine declarative app protocol v1. No evaluator, shell, URLs, arbitrary code,
// filesystem grants, network, secrets, or HTML. Only trusted host supplies resources.
import {createHash} from 'node:crypto';
export const FORMAT='sanguine.app.v1';
export const MAX_MANIFEST=16_384, MAX_ARTIFACT=32_768, MAX_SOURCE=65_536;
const HASH=/^[a-f0-9]{64}$/, ID=/^[a-z][a-z0-9-]{1,63}$/, RESOURCE=/^[a-z][a-z0-9-]{1,63}$/;
const VERSION=/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const decoder=new TextDecoder('utf-8',{fatal:true});
function check(ok,msg){if(!ok)throw new Error(msg);}
export function sha256(bytes){return createHash('sha256').update(bytes).digest('hex');}
function asBytes(value,max){
  check(typeof value==='string'||Buffer.isBuffer(value)||value instanceof Uint8Array,'bytes required');
  const b=Buffer.from(value);check(b.length>0&&b.length<=max,'byte limit exceeded');
  decoder.decode(b);return b;
}
function shape(obj,keys){
  check(obj!==null&&typeof obj==='object'&&!Array.isArray(obj),'object required');
  check(Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k)),'unknown or missing fields');
}
function text(s,max){check(typeof s==='string'&&s.trim().length>0&&Buffer.byteLength(s)<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s),'invalid text');return s;}
export function canonical(value){
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value!==null&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  check(['string','boolean','number'].includes(typeof value)||value===null,'not JSON');
  check(typeof value!=='number'||Number.isSafeInteger(value),'noncanonical number');return JSON.stringify(value);
}
function parse(bytes,max){
  const b=asBytes(bytes,max); const str=decoder.decode(b),v=JSON.parse(str);
  // Exact canonical bytes (optionally one newline) prevent ambiguous duplicate keys,
  // JSON parser differentials, odd whitespace and representation drift.
  check(str===canonical(v)||str===canonical(v)+'\n','noncanonical JSON');
  return {v,b};
}
function readCaps(caps){
  check(Array.isArray(caps)&&caps.length<=8,'capability limit');let previous='';
  for(const c of caps){shape(c,['kind','resource']);check(c.kind==='read'&&typeof c.resource==='string'&&RESOURCE.test(c.resource),'unsupported capability');check(previous<c.resource,'capabilities must be sorted and unique');previous=c.resource;}
  return caps.map(c=>c.resource);
}
export function inspectPackage({manifest,artifact,source}){
  const {v:m,b:mb}=parse(manifest,MAX_MANIFEST);
  shape(m,['format','id','version','title','license','toolchain','source','artifact','capabilities']);
  check(m.format===FORMAT&&typeof m.id==='string'&&ID.test(m.id)&&typeof m.version==='string'&&VERSION.test(m.version),'unsupported app format or id/version');
  text(m.title,128);text(m.license,128);
  check(['data-v1','blood@0.0.23'].includes(m.toolchain),'unsupported toolchain');
  shape(m.source,['kind','sha256']);shape(m.artifact,['kind','sha256']);
  check(['declarative','blood'].includes(m.source.kind)&&HASH.test(m.source.sha256)&&m.artifact.kind==='widget.v1'&&HASH.test(m.artifact.sha256),'unsupported source/artifact');
  check((m.source.kind==='blood')===(m.toolchain==='blood@0.0.23'),'source/toolchain mismatch');
  const resources=readCaps(m.capabilities);
  const sb=asBytes(source,MAX_SOURCE),{v:w,b:ab}=parse(artifact,MAX_ARTIFACT);
  check(sha256(sb)===m.source.sha256&&sha256(ab)===m.artifact.sha256,'artifact or source digest mismatch');
  shape(w,['format','blocks']);check(w.format==='sanguine.widget.v1'&&Array.isArray(w.blocks)&&w.blocks.length>0&&w.blocks.length<=32,'unsupported widget');
  for(const block of w.blocks){
    check(block&&typeof block==='object'&&!Array.isArray(block),'invalid block');
    if(block.type==='text'){shape(block,['type','text']);text(block.text,1024);}
    else if(block.type==='value'){
      shape(block,['type','label','resource']);text(block.label,128);
      check(typeof block.resource==='string'&&resources.includes(block.resource),'undeclared resource');
    }else throw new Error('unsupported widget block');
  }
  return {manifest:m,widget:w,digest:sha256(mb),resources,bytes:{manifest:decoder.decode(mb),artifact:decoder.decode(ab),source:decoder.decode(sb)}};
}
export function approvedPackage(pkg,approval){
  shape(approval,['digest','resources']);
  check(approval.digest===pkg.digest,'approval does not match exact manifest');
  check(Array.isArray(approval.resources)&&canonical(approval.resources)===canonical(pkg.resources),'capabilities not granted exactly');
  return pkg;
}
export function renderWidget(pkg,context){
  // Only trusted host can populate provider data. No callbacks invoked by widget.
  check(context instanceof Map,'trusted context required');
  return {title:pkg.manifest.title,blocks:pkg.widget.blocks.map(b=>{
    if(b.type==='text')return {type:'text',text:b.text};
    check(pkg.resources.includes(b.resource)&&context.has(b.resource),'resource unavailable or denied');
    const value=context.get(b.resource);text(value,2048);
    return {type:'value',label:b.label,text:value};
  })};
}
export function makePackage({id,version,title,license,sourceKind='declarative',source,blocks,resources=[]}){
  const artifact=canonical({format:'sanguine.widget.v1',blocks})+'\n';
  const sb=asBytes(source??artifact,MAX_SOURCE);
  const manifest=canonical({format:FORMAT,id,version,title,license,toolchain:sourceKind==='blood'?'blood@0.0.23':'data-v1',
    source:{kind:sourceKind,sha256:sha256(sb)},artifact:{kind:'widget.v1',sha256:sha256(Buffer.from(artifact))},
    capabilities:resources.map(resource=>({kind:'read',resource}))})+'\n';
  const bytes={manifest,artifact,source:decoder.decode(sb)};inspectPackage(bytes);return bytes;
}
