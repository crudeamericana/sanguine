import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createPortableLayout} from '../app-framework/portable-layout.mjs';
import {inspectCreation,validateCreationDescriptor,createCreationStore} from './creation-artifact.mjs';
const opts={kind:'file',filename:'sample.txt',title:'Sample',description:'An original fixture',license:'CC0-1.0',rightsConfirmed:true};
test('generic download-only file literal descriptor, rights and strict keys',()=>{
 const d=inspectCreation({...opts,bytes:'hello'});assert.equal(d.preview.kind,'download-only');assert.equal(d.size,5);
 assert.throws(()=>inspectCreation({...opts,bytes:'x',filename:'../private'}));assert.throws(()=>inspectCreation({...opts,bytes:'x',rightsConfirmed:false}));
 assert.throws(()=>validateCreationDescriptor({...d,execution:true}));assert.throws(()=>inspectCreation({...opts,bytes:Buffer.alloc(4*1024*1024+1)}),/limit/);
});
test('layout exact schema, inert preview and license',()=>{
 const p=createPortableLayout({title:'Layout',description:'Fixture',author:'Demo',license:'CC0-1.0',rightsConfirmed:true,layout:{theme:'dark',swapped:false,expanded:true},widget:null});
 const d=inspectCreation({...opts,kind:'layout',filename:'layout.json',bytes:p.bytes});assert.deepEqual(d.preview,{kind:'layout',theme:'dark',swapped:false,expanded:true,widgetTitle:null});
 assert.throws(()=>inspectCreation({...opts,kind:'layout',filename:'layout.json',bytes:p.bytes+' '}));
});
function crc(b){let c=0xffffffff;for(const v of b){c^=v;for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1}return (c^0xffffffff)>>>0}
function chunk(type,payload){const body=Buffer.concat([Buffer.from(type),payload]),h=Buffer.alloc(4),t=Buffer.alloc(4);h.writeUInt32BE(payload.length);t.writeUInt32BE(crc(body));return Buffer.concat([h,body,t])}
function png(width=1,extra=[]){const h=Buffer.alloc(13);h.writeUInt32BE(width);h.writeUInt32BE(1,4);h[8]=8;h[9]=6;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),...extra,chunk('IDAT',Buffer.from([1,2,3])),chunk('IEND',Buffer.alloc(0))])}
test('PNG structural validation only, held preview, rejects dimensions CRC and metadata',()=>{
 const image={...opts,kind:'image',filename:'image.png'};const b=png(),d=inspectCreation({...image,bytes:b});assert.deepEqual(d.preview,{kind:'image-held',width:1,height:1});
 assert.throws(()=>inspectCreation({...image,bytes:png(5000)}));const bad=Buffer.from(b);bad[20]^=1;assert.throws(()=>inspectCreation({...image,bytes:bad}),/CRC/);
 assert.throws(()=>inspectCreation({...image,bytes:png(1,[chunk('tEXt',Buffer.from('metadata'))])}),/metadata/);
});
test('private durable store exact byte download, tampering and no overwrite',t=>{
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'paradise-creation-test-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const bytes=Buffer.from('original'),descriptor=inspectCreation({...opts,bytes}),store=createCreationStore(root);
 assert.throws(()=>store.put({descriptor,bytes,approved:false,rightsConfirmed:true}));
 assert.equal(store.put({descriptor,bytes,approved:true,rightsConfirmed:true}),descriptor.digest);
 assert.equal(store.put({descriptor,bytes,approved:true,rightsConfirmed:true}),descriptor.digest);
 assert.equal(createCreationStore(root).download({descriptor,approved:true,licenseReviewed:true}).toString(),'original');
 assert.throws(()=>store.download({descriptor,approved:false,licenseReviewed:true}));
 assert.throws(()=>store.put({descriptor,bytes:Buffer.from('changed!'),approved:true,rightsConfirmed:true}),/mismatch/);
 fs.writeFileSync(path.join(root,descriptor.digest),'tampered');assert.throws(()=>store.download({descriptor,approved:true,licenseReviewed:true}),/mismatch/);
});

test('video metadata bounded, held; fake structure only and no decode',()=>{
 function box(k,payload){const h=Buffer.alloc(8);h.writeUInt32BE(8+payload.length);h.write(k,4);return Buffer.concat([h,payload])}
 const bytes=Buffer.concat([box('ftyp',Buffer.from('isom0000')),box('moov',Buffer.alloc(0)),box('mdat',Buffer.from('fixture'))]);
 const d=inspectCreation({...opts,kind:'video',filename:'movie.mp4',version:'2.1.0',bytes});
 assert.deepEqual(d.preview,{kind:'video-held',container:'mp4'});assert.equal(d.version,'2.1.0');
 assert.throws(()=>inspectCreation({...opts,kind:'video',filename:'movie.mp4',bytes:bytes.subarray(0,-1)}));
 assert.throws(()=>validateCreationDescriptor({...d,version:'latest'}));
});
