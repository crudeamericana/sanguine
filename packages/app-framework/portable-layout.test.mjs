import test from 'node:test';
import assert from 'node:assert/strict';
import {makePackage,canonical} from './protocol.mjs';
import {createPortableLayout,inspectPortableLayout,remixPortableLayout,MAX_PORTABLE_LAYOUT} from './portable-layout.mjs';
const base={title:'My desktop',description:'A selected layout only',author:'Local creator',license:'CC0-1.0',rightsConfirmed:true,layout:{theme:'dark',swapped:false,expanded:true},widget:null};
const copiedWidget=makePackage({id:'notes-demo',version:'1.0.0',title:'Welcome',license:'CC0-1.0',blocks:[{type:'text',text:'Hello'}]});
test('deterministic closed canonical recipe, immutable parsed snapshot',()=>{
 const a=createPortableLayout({...base,widget:copiedWidget});const b=inspectPortableLayout(Buffer.from(a.bytes));
 assert.deepEqual(a,b);assert.equal(a.digest.length,64);assert.equal(a.recipe.provenance.kind,'unsigned-local-claim');
 assert.equal(a.recipe.widget.source,a.recipe.widget.artifact);
 assert.throws(()=>{a.recipe.layout.theme='light';});assert.throws(()=>{a.recipe.widget.source='changed';});
 assert.equal(createPortableLayout({...base,widget:copiedWidget}).digest,a.digest);
});
test('strict schema rejects private state, secrets fields, paths and hidden execution fields',()=>{
 for(const key of ['account','privatePrompt','apiKey','runtime','path','credentials','dependencies','resources','privateData','__proto__']){
  const x=JSON.parse(JSON.stringify(base));Object.defineProperty(x,key,{value:'secret',enumerable:true});assert.throws(()=>createPortableLayout(x));
  const r=JSON.parse(createPortableLayout(base).bytes);Object.defineProperty(r.layout,key,{value:'secret',enumerable:true});assert.throws(()=>inspectPortableLayout(canonical(r)));
 }
 assert.throws(()=>createPortableLayout({...base,widget:{...copiedWidget,path:'/tmp/private'}}));
 assert.throws(()=>createPortableLayout({...base,layout:{...base.layout,theme:'https://example.test'}}));
});
test('no implicit licensing or private resource transfer',()=>{
 for(const x of [{rightsConfirmed:false},{license:'MIT'},{license:'UNLICENSED'},{widget:makePackage({id:'notes-demo',version:'1.0.0',title:'x',license:'UNLICENSED',blocks:[{type:'text',text:'x'}]})},{widget:makePackage({id:'notes-demo',version:'1.0.0',title:'x',license:'CC0-1.0',resources:['private-data'],blocks:[{type:'value',resource:'private-data',label:'x'}]})},{widget:makePackage({id:'notes-demo',version:'1.0.0',title:'x',license:'CC0-1.0',sourceKind:'blood',source:'code',blocks:[{type:'text',text:'x'}]})},{widget:makePackage({id:'notes-demo',version:'1.0.0',title:'x',license:'CC0-1.0',source:'different source',blocks:[{type:'text',text:'x'}]})}])assert.throws(()=>createPortableLayout({...base,...x}));
});
test('rejects duplicate fields, trailing whitespace, malformed UTF8, deep unknown fields and oversized data',()=>{
 const a=createPortableLayout(base);
 for(const v of [a.bytes+'\n',' '+a.bytes,a.bytes.replace('"title":','"title":"duplicate","title":'),Buffer.from([0xff]),Buffer.alloc(MAX_PORTABLE_LAYOUT+1),a.bytes.replace('"widget":null','"widget":'+ '['.repeat(10000)+'0'+']'.repeat(10000))])assert.throws(()=>inspectPortableLayout(v));
 assert.throws(()=>createPortableLayout({...base,title:'x'.repeat(129)}));
 assert.throws(()=>createPortableLayout({...base,title:'a\u202Eb'}));
 assert.throws(()=>createPortableLayout({...base,title:'\ud800'}));
 assert.throws(()=>createPortableLayout({...base,widget:makePackage({id:'large-demo',version:'1.0.0',title:'x',license:'CC0-1.0',blocks:[{type:'text',text:'a'.repeat(1024)}]})}));
});
test('remix requires exact canonical parent, retains full claim chain, bounds depth and refuses license change',()=>{
 const a=createPortableLayout(base);
 const b=remixPortableLayout(a.bytes,{...base,author:'Remixer'});
 assert.deepEqual(b.recipe.provenance.parents,[{digest:a.digest,author:'Local creator'}]);
 const c=remixPortableLayout(b.bytes,{...base,author:'Third'});
 assert.deepEqual(c.recipe.provenance.parents.map(p=>p.digest),[b.digest,a.digest]);
 assert.throws(()=>remixPortableLayout(a.bytes+' ',base));
 assert.throws(()=>remixPortableLayout(a.bytes,{...base,license:'MIT'}));
 let head=c;for(let i=0;i<6;i++)head=remixPortableLayout(head.bytes,base);
 assert.throws(()=>remixPortableLayout(head.bytes,base));
 const altered=JSON.parse(b.bytes);altered.provenance.kind='verified-author';assert.throws(()=>inspectPortableLayout(canonical(altered)));
});
