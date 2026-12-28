import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import {deflateSync} from 'node:zlib';import os from 'node:os';import path from 'node:path';import {execFileSync,spawnSync} from 'node:child_process';
import {createPortableLayout} from '../app-framework/portable-layout.mjs';
import {inspectCreation,validateCreationDescriptor,createCreationStore,previewCreationImage,previewCreationAudio} from './creation-artifact.mjs';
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

test('explicit PNG decoding uses exact digest, all filters and bounded RGBA',()=>{
 const h=Buffer.alloc(13);h.writeUInt32BE(2);h.writeUInt32BE(5,4);h[8]=8;h[9]=2;
 // Every row encodes the same RGB values with different PNG filter predictors.
 const rows=Buffer.from([0,10,20,30,40,50,60,1,10,20,30,30,30,30,2,0,0,0,0,0,0,3,5,10,15,15,15,15,4,0,0,0,0,0,0]);
 const wrap=compressed=>Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),chunk('IDAT',compressed),chunk('IEND',Buffer.alloc(0))]);
 const opts2={...opts,kind:'image',filename:'fixture.png'};
 const bytes=wrap(deflateSync(rows)),descriptor=inspectCreation({...opts2,bytes});
 const preview=previewCreationImage({descriptor,bytes});assert.equal(preview.width,2);assert.equal(preview.height,5);
 assert.deepEqual(Buffer.from(preview.rgbaBase64,'base64'),Buffer.from(Array(5).fill([10,20,30,255,40,50,60,255]).flat()));
 assert.throws(()=>previewCreationImage({descriptor,bytes:wrap(deflateSync(Buffer.alloc(100000)))}),/exact/);
 for(const b of [wrap(deflateSync(Buffer.alloc(100000))),wrap(deflateSync(rows.subarray(0,-1))),wrap(Buffer.concat([deflateSync(rows),Buffer.from('extra')])),wrap(deflateSync(Buffer.from([5,...rows.subarray(1)])))]){
  const d=inspectCreation({...opts2,bytes:b});assert.throws(()=>previewCreationImage({descriptor:d,bytes:b}),/PNG/);
 }
});

test('large RGBA preview downscales with alpha intact to at most 128x128',()=>{
 const width=256,height=192,h=Buffer.alloc(13);h.writeUInt32BE(width);h.writeUInt32BE(height,4);h[8]=8;h[9]=6;
 const rows=Buffer.alloc((1+4*width)*height);for(let y=0;y<height;y++)for(let x=0;x<width;x++){const at=y*(1+4*width)+1+4*x;rows.set([x,y,17,123],at)}
 const bytes=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
 const descriptor=inspectCreation({...opts,kind:'image',filename:'large.png',bytes}),p=previewCreationImage({descriptor,bytes});
 assert.equal(p.width,128);assert.equal(p.height,96);const rgba=Buffer.from(p.rgbaBase64,'base64');assert.equal(rgba.length,128*96*4);assert.deepEqual([...rgba.subarray(0,8)],[0,0,17,123,2,0,17,123]);
});

test('only canonical owner-approved PCM WAV silence; no metadata, unsafe rates, excess or tampering',()=>{
 function wav(frames=100,rate=22050,c=1){const b=Buffer.alloc(44+frames*c*2);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(c,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*c*2,28);b.writeUInt16LE(c*2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(b.length-44,40);return b}
 const opts2={...opts,kind:'audio',filename:'silence.wav'},bytes=wav(),descriptor=inspectCreation({...opts2,bytes});
 assert.deepEqual(descriptor.preview,{kind:'audio-held',channels:1,sampleRate:22050,frames:100});
 const sanitized=previewCreationAudio({descriptor,bytes});assert.deepEqual(sanitized,bytes);sanitized[44]=1;assert.equal(bytes[44],0);
 assert.throws(()=>previewCreationAudio({descriptor,bytes:sanitized}),/exact/);
 for(const b of [wav(100,8000),wav(100,22050,3),wav(22050*30+1),Buffer.concat([bytes,Buffer.from('metadata')]),bytes.subarray(0,-1)])assert.throws(()=>inspectCreation({...opts2,bytes:b}));
 const bad=Buffer.from(bytes);bad.writeUInt16LE(24,34);assert.throws(()=>inspectCreation({...opts2,bytes:bad}));
 assert.throws(()=>inspectCreation({...opts2,bytes,rightsConfirmed:false}));
});

test('a substituted FIFO in private creation store is refused without blocking',t=>{const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'paradise-fifo-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const descriptor=inspectCreation({...opts,bytes:'original'});execFileSync('mkfifo',[path.join(root,descriptor.digest)]);const child=spawnSync(process.execPath,['--input-type=module','-e',`import {createCreationStore} from ${JSON.stringify(new URL('./creation-artifact.mjs',import.meta.url).href)};try{createCreationStore(${JSON.stringify(root)}).read({descriptor:${JSON.stringify(descriptor)}});process.exitCode=2}catch{}`],{timeout:3000});assert.equal(child.error,undefined);assert.equal(child.status,0)});
