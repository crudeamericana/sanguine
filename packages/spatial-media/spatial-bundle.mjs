// QA-only inert, sanitized spatial format. No paths, source media, executables,
// ambient capabilities, signing, network, persistence, or widget changes.
import {createHash} from 'node:crypto';
import {canonical} from '../app-framework/protocol.mjs';
import {isPointScene,pointScene,LIMITS} from './point-cloud.mjs';
import {renderPoints} from './point-preview.mjs';
export const FORMAT='paradise.spatial.bundle.v1';
export const MAX_MANIFEST=2048, STRIDE=15, THUMB_SIDE=96, THUMB_BYTES=THUMB_SIDE**2*4;
const H=/^[a-f0-9]{64}$/;
const hash=b=>createHash('sha256').update(b).digest('hex');
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const exact=(v,ks)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const hex=v=>typeof v==='string'&&H.test(v);
const safeBytes=(b,max)=>{check(Buffer.isBuffer(b)&&b.length>0&&b.length<=max,'spatial byte bound');return Buffer.from(b)};
// Canonical float32 words in metadata, integer-only canonical JSON retained.
function word(v){const b=Buffer.alloc(4);b.writeFloatLE(Object.is(v,-0)?0:v);return b.toString('hex')}
function sceneFor(records,count){
 const header=Buffer.from(`ply\nformat binary_little_endian 1.0\nelement vertex ${count}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n`);
 return pointScene(Buffer.concat([header,records]));
}
function materialize(records,count){
 check(Number.isSafeInteger(count)&&count>=1&&count<=LIMITS.points&&records.length===count*STRIDE,'spatial count/length');
 // Reject noncanonical -0 words so equivalent records cannot alias identities.
 for(let i=0;i<count;i++)for(let j=0;j<3;j++)check(records.readUInt32LE(i*STRIDE+j*4)!==0x80000000,'noncanonical coordinate');
 const scene=sceneFor(records,count); // strict finite/range validation from 7B.1
 const thumbnail=Buffer.from(renderPoints(scene,THUMB_SIDE,THUMB_SIDE));
 const manifest={format:FORMAT,kind:'points-f32le-rgb8-v1',count,byteLength:records.length,digest:hash(records),coordinates:'xyz-unitless-v1',bounds:scene.bounds.map(word),thumbnail:{kind:'cpu-rgba8-v1',width:THUMB_SIDE,height:THUMB_SIDE,byteLength:THUMB_BYTES,digest:hash(thumbnail)}};
 const manifestBytes=Buffer.from(canonical(manifest)+'\n');
 return {manifest,manifestBytes,records,thumbnail,identity:hash(manifestBytes)};
}
function exportCopy(x){return {manifest:Buffer.from(x.manifestBytes),records:Buffer.from(x.records),thumbnail:Buffer.from(x.thumbnail)}}
// Export only geometric RGB records and independently rendered fixed pixels.
export function sanitizePointScene(scene){
 check(isPointScene(scene),'validated point scene required');
 const bytes=Buffer.alloc(scene.count*STRIDE);
 for(let i=0;i<scene.count;i++){const p=scene.point(i),off=i*STRIDE;for(let j=0;j<3;j++)bytes.writeFloatLE(Object.is(p[j],-0)?0:p[j],off+j*4);for(let j=0;j<3;j++)bytes[off+12+j]=p[3+j]}
 return exportCopy(materialize(bytes,scene.count));
}
export function inspectSpatialBundle(input){
 check(exact(input,['manifest','records','thumbnail']),'spatial bundle shape');
 const mb=safeBytes(input.manifest,MAX_MANIFEST), records=safeBytes(input.records,LIMITS.points*STRIDE), thumb=safeBytes(input.thumbnail,THUMB_BYTES);
 let m;try{const text=new TextDecoder('utf-8',{fatal:true}).decode(mb);m=JSON.parse(text);check(text===canonical(m)+'\n','noncanonical manifest')}catch{throw Error('invalid canonical manifest')}
 check(exact(m,['format','kind','count','byteLength','digest','coordinates','bounds','thumbnail'])&&m.format===FORMAT&&m.kind==='points-f32le-rgb8-v1'&&m.coordinates==='xyz-unitless-v1','unsupported spatial manifest');
 check(Number.isSafeInteger(m.count)&&m.count>=1&&m.count<=LIMITS.points&&m.byteLength===records.length&&m.count*STRIDE===records.length&&hex(m.digest)&&m.digest===hash(records),'spatial content mismatch');
 check(Array.isArray(m.bounds)&&m.bounds.length===6&&m.bounds.every(x=>typeof x==='string'&&/^[a-f0-9]{8}$/.test(x)),'invalid bounds');
 check(exact(m.thumbnail,['kind','width','height','byteLength','digest'])&&m.thumbnail.kind==='cpu-rgba8-v1'&&m.thumbnail.width===THUMB_SIDE&&m.thumbnail.height===THUMB_SIDE&&m.thumbnail.byteLength===THUMB_BYTES&&thumb.length===THUMB_BYTES&&hex(m.thumbnail.digest)&&m.thumbnail.digest===hash(thumb),'invalid thumbnail');
 const v=materialize(records,m.count);check(v.manifestBytes.equals(mb)&&v.thumbnail.equals(thumb),'spatial derived data mismatch');
 return Object.freeze({identity:v.identity,digest:v.manifest.digest,manifest:()=>structuredClone(v.manifest),bytes:()=>exportCopy(v)});
}
