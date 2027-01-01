// Portable design recipes are inert data. No access to filesystem, runtime, or accounts.
// Caller must deliberately select and review literal content before creating/exporting.
import {canonical, inspectPackage, sha256} from './protocol.mjs';
export const PORTABLE_LAYOUT_FORMAT='paradise.layout.v1';
export const MAX_PORTABLE_LAYOUT=128*1024;
const LICENSES=new Set(['CC0-1.0']);
const HASH=/^[a-f0-9]{64}$/;
const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
function check(ok,message='invalid portable layout'){if(!ok)throw new Error(message);}
function shape(x,keys){
 check(x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k)));
}
function literal(value,max){
 check(typeof value==='string'&&value.trim().length>0&&Buffer.byteLength(value)<=max&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value)&&!/[\uD800-\uDFFF]/u.test(value),'invalid literal metadata');
 return value;
}
function layout(value){
 shape(value,['theme','swapped','expanded']);
 check(['dark','light'].includes(value.theme)&&typeof value.swapped==='boolean'&&typeof value.expanded==='boolean');
 return {theme:value.theme,swapped:value.swapped,expanded:value.expanded};
}
function widget(value,license){
 if(value===null)return null;
 shape(value,['manifest','artifact','source']);
 check(['manifest','artifact','source'].every(key=>typeof value[key]==='string'));
 // Never extract current application state or source. Only exact reviewed declarations.
 let p;try{p=inspectPackage(value);}catch{throw new Error('invalid portable widget');}
 check(p.manifest.toolchain==='data-v1'&&p.manifest.source.kind==='declarative'&&p.resources.length===0&&p.widget.blocks.every(b=>b.type==='text')&&p.bytes.source===p.bytes.artifact&&p.manifest.license===license,'only literal zero-grant widgets under the recipe license are portable');
 const display=p.manifest.title+'\n'+p.widget.blocks.map(b=>b.text).join('\n');
 check(Buffer.byteLength(display)<=1024&&!/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(display)&&!/[\uD800-\uDFFF]/u.test(display),'invalid portable widget display');
 return p.bytes;
}
function provenance(value){
 shape(value,['kind','author','parents']);
 check(value.kind==='unsigned-local-claim'&&Array.isArray(value.parents)&&value.parents.length<=8);
 const seen=new Set();
 const parents=value.parents.map(p=>{
  shape(p,['digest','author']);check(typeof p.digest==='string'&&HASH.test(p.digest)&&!seen.has(p.digest));
  seen.add(p.digest);return {digest:p.digest,author:literal(p.author,128)};
 });
 return {kind:'unsigned-local-claim',author:literal(value.author,128),parents};
}
function validate(recipe){
 shape(recipe,['format','title','description','license','rightsConfirmed','layout','widget','provenance']);
 check(recipe.format===PORTABLE_LAYOUT_FORMAT&&LICENSES.has(recipe.license)&&recipe.rightsConfirmed===true,'rights and supported explicit license required');
 return {format:PORTABLE_LAYOUT_FORMAT,title:literal(recipe.title,128),description:literal(recipe.description,1024),license:recipe.license,rightsConfirmed:true,layout:layout(recipe.layout),widget:widget(recipe.widget,recipe.license),provenance:provenance(recipe.provenance)};
}
function freeze(x){if(x&&typeof x==='object'){for(const v of Object.values(x))freeze(v);Object.freeze(x);}return x;}
function result(recipe){
 const bytes=canonical(validate(recipe));
 check(Buffer.byteLength(bytes)<=MAX_PORTABLE_LAYOUT,'portable layout exceeds byte bound');
 return Object.freeze({bytes,digest:sha256(bytes),recipe:freeze(JSON.parse(bytes))});
}
export function inspectPortableLayout(input){
 check(typeof input==='string'||Buffer.isBuffer(input)||input instanceof Uint8Array,'portable bytes required');
 const size=typeof input==='string'?Buffer.byteLength(input):input.byteLength;
 check(size>0&&size<=MAX_PORTABLE_LAYOUT,'portable layout exceeds byte bound');
 let bytes,parsed;try{
  bytes=decoder.decode(Buffer.from(input));
  check(typeof input!=='string'||input===bytes,'invalid UTF-8 literal');
  parsed=JSON.parse(bytes);
 }catch{throw new Error('invalid portable JSON');}
 // Reconstruct closed shallow schema before canonicalizing hostile JSON.
 const inspected=result(parsed);
 check(inspected.bytes===bytes,'portable layout must use exact canonical bytes');
 return inspected;
}
function compose(input,parents){
 shape(input,['title','description','author','license','rightsConfirmed','layout','widget']);
 return result({format:PORTABLE_LAYOUT_FORMAT,title:input.title,description:input.description,license:input.license,rightsConfirmed:input.rightsConfirmed,layout:input.layout,widget:input.widget,provenance:{kind:'unsigned-local-claim',author:input.author,parents}});
}
export function createPortableLayout(input){return compose(input,[]);}
export function remixPortableLayout(parentBytes,input){
 const parent=inspectPortableLayout(parentBytes);
 check(input&&input.license===parent.recipe.license,'remix must retain source license');
 return compose(input,[{digest:parent.digest,author:parent.recipe.provenance.author},...parent.recipe.provenance.parents]);
}

// The native shell receives this only after the exact reviewed file is saved.
// It describes that immutable snapshot, not current Canvas state or authority
// to publish. Community independently validates the path and bytes again.
export function canvasExportReceipt(portable,{exportPath,reviewDigest,sourceRevision=null,previous=null}){
 const {bytes,digest,recipe}=portable;
 return {format:'paradise.canvas-export.v1',path:exportPath,digest,size:Buffer.byteLength(bytes),title:recipe.title,description:recipe.description,previous,reviewDigest,sourceRevision};
}
