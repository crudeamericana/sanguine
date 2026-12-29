// Versioned zero-grant portable board. Does not extract private runtime or identity.
import {canonical,inspectPackage,sha256} from './protocol.mjs';
import {checkedRect,defaultRect} from './board-geometry.mjs';
const MAX=128*1024,H=/^[a-f0-9]{64}$/,SLOT=/^[a-f0-9]{32}$/;
const check=(ok,m='invalid portable board')=>{if(!ok)throw Error(m)};
const exact=(x,ks)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
function literal(s,n){check(typeof s==='string'&&s.trim()&&Buffer.byteLength(s)<=n&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(s)&&Buffer.from(s).toString('utf8')===s);return s}
function validate(r){
 const v3=r?.format==='paradise.layout.v3';check(exact(r,['format','title','description','author','license','rightsConfirmed','widgets',...(v3?['provenance']:[])])&&(v3||r.format==='paradise.layout.v2')&&r.license==='CC0-1.0'&&r.rightsConfirmed===true&&Array.isArray(r.widgets)&&r.widgets.length>0&&r.widgets.length<=4);
 const ids=new Set(),widgets=r.widgets.map(w=>{
  check(exact(w,['id','size','digest','widget',...(v3?['rect']:[])])&&typeof w.id==='string'&&SLOT.test(w.id)&&typeof w.digest==='string'&&H.test(w.digest)&&!ids.has(w.id)&&['compact','expanded'].includes(w.size));ids.add(w.id);
  const p=inspectPackage(w.widget);check(p.digest===w.digest&&p.manifest.license==='CC0-1.0'&&p.manifest.toolchain==='data-v1'&&p.resources.length===0&&p.bytes.source===p.bytes.artifact&&p.widget.blocks.every(b=>b.type==='text'));
  const text=p.manifest.title+'\n'+p.widget.blocks.map(b=>b.text).join('\n');check(Buffer.byteLength(text)<=1024&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text));
  return {id:w.id,size:w.size,digest:p.digest,widget:p.bytes,...(v3?{rect:checkedRect(w.rect)}:{})};
 });
 let provenance;if(v3){check(exact(r.provenance,['kind','parents'])&&r.provenance.kind==='unsigned-local-claim'&&Array.isArray(r.provenance.parents)&&r.provenance.parents.length<=8);const seen=new Set();provenance={kind:'unsigned-local-claim',parents:r.provenance.parents.map(p=>{check(exact(p,['digest','author'])&&typeof p.digest==='string'&&H.test(p.digest)&&!seen.has(p.digest));seen.add(p.digest);return {digest:p.digest,author:literal(p.author,128)}})}}
 return {format:r.format,title:literal(r.title,128),description:literal(r.description,1024),author:literal(r.author,128),license:r.license,rightsConfirmed:true,widgets,...(v3?{provenance}:{})};
}
export function createPortableBoard(input){const recipe=validate(input),bytes=canonical(recipe);check(Buffer.byteLength(bytes)<=MAX);return {recipe,bytes,digest:sha256(bytes)}}
export function inspectPortableBoard(input){check(typeof input==='string'||Buffer.isBuffer(input)||input instanceof Uint8Array);check((typeof input==='string'?Buffer.byteLength(input):input.byteLength)<=MAX);const raw=new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(Buffer.from(input));check(typeof input!=='string'||raw===input,'invalid portable UTF8');const result=createPortableBoard(JSON.parse(raw));check(result.bytes===raw,'noncanonical board recipe');return result}

export function remixPortableBoard(parentBytes,input){const parent=inspectPortableBoard(parentBytes);check(input&&input.license===parent.recipe.license,'remix license mismatch');return createPortableBoard({...input,format:'paradise.layout.v3',widgets:input.widgets.map((w,i)=>({...w,rect:w.rect??defaultRect(i)})),provenance:{kind:'unsigned-local-claim',parents:[{digest:parent.digest,author:parent.recipe.author},...(parent.recipe.provenance?.parents??[])]}})}
