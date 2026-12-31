// Clean-room, inert PLY point-cloud import. No executable or ambient capabilities.
import {createHash} from 'node:crypto';
export const LIMITS=Object.freeze({input:32*1024*1024,header:1024,points:250000,coordinate:1e6,pixels:2048*2048,width:2048,decoded:64*1024*1024});
const STRIDE=15;
const validatedScenes=new WeakSet();
export const isPointScene=scene=>validatedScenes.has(scene);
const prefix='ply\nformat binary_little_endian 1.0\nelement vertex ';
const suffix='\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n';
const fail=(code)=>{const e=new Error(code);e.code=code;throw e;};
export function inspectPointCloud(bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length===0||bytes.length>LIMITS.input)fail('input-size');
 const limit=Math.min(bytes.length,LIMITS.header), end=bytes.subarray(0,limit).indexOf('end_header\n');
 if(end<0)fail('header');
 const start=end+11, raw=bytes.subarray(0,start), header=raw.toString('ascii');
 if(!Buffer.from(header,'ascii').equals(raw)||!header.startsWith(prefix)||!header.endsWith(suffix))fail('header');
 const countText=header.slice(prefix.length,header.length-suffix.length);
 if(!/^[1-9][0-9]{0,5}$/.test(countText))fail('count');
 const count=Number(countText), size=count*STRIDE;
 if(count>LIMITS.points||size+start!==bytes.length||count*15>LIMITS.decoded)fail('length');
 // First pass validates all numbers before scene allocation; RGB is an exact byte triplet.
 const bounds=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
 for(let i=0;i<count;i++)for(let axis=0;axis<3;axis++){
  const v=bytes.readFloatLE(start+i*STRIDE+axis*4);
  if(!Number.isFinite(v)||Math.abs(v)>LIMITS.coordinate)fail('coordinate');
  bounds[axis]=Math.min(bounds[axis],v);bounds[axis+3]=Math.max(bounds[axis+3],v);
 }
 return Object.freeze({count,start,bounds:Object.freeze(bounds)});
}
export function pointScene(selectedBytes){
 if(!Buffer.isBuffer(selectedBytes)||selectedBytes.length>LIMITS.input)fail('input-size');
 // Snapshot exact bytes before validation, never expose a mutable backing store.
 const bytes=Buffer.from(selectedBytes), info=inspectPointCloud(bytes);
 const records=bytes.subarray(info.start);
 const digest=createHash('sha256').update(records).digest('hex');
 const scene=Object.freeze({kind:'paradise.spatial.points.v1',count:info.count,bounds:info.bounds,digest, point(i){
  if(!Number.isSafeInteger(i)||i<0||i>=info.count)fail('index');const p=i*STRIDE;
  return [records.readFloatLE(p),records.readFloatLE(p+4),records.readFloatLE(p+8),records[p+12],records[p+13],records[p+14]];
 }});
 validatedScenes.add(scene);return scene;
}
// QA reference reads only an already-open descriptor. Native selected-file
// adapter owns exact selection and anchored no-follow open; this module has no
// path authority and never closes a caller-owned descriptor.
export async function readSelectedPointCloud(handle){
 if(!handle||typeof handle.stat!=='function'||typeof handle.read!=='function')fail('selection');
 const st=await handle.stat({bigint:true});if(!st.isFile()||st.size<=0n||st.size>BigInt(LIMITS.input))fail('input-size');
 const bytes=Buffer.alloc(Number(st.size));let offset=0;
 while(offset<bytes.length){const r=await handle.read(bytes,offset,bytes.length-offset,offset);if(r.bytesRead<=0)fail('changed-file');offset+=r.bytesRead;}
 const extra=Buffer.alloc(1), r=await handle.read(extra,0,1,offset),after=await handle.stat({bigint:true});
 if(r.bytesRead!==0||after.size!==st.size||after.mtimeNs!==st.mtimeNs||after.ctimeNs!==st.ctimeNs)fail('changed-file');
 return pointScene(bytes);
}
