// Unshipped same-Mac loopback rendezvous. Signed public metadata, encrypted
// binary preview bytes, no implicit route, no peer discovery by address.
import {createServer,createConnection} from 'node:net';
import {createHash} from 'node:crypto';
import {actorId,canonical,recordId,signEnvelope,verifyEnvelope} from './core.mjs';
import {peerRawKey,peerPublicKey} from './pinned-peer-admission.mjs';
const HEADER=16384,BODY=65552,WIRE=8+HEADER+BODY,MS=5000,TTL=10000,MAX=64,QUOTA=1024*1024,CONNECTIONS=4;
const OPS=new Set(['challenge','card','preview','consent']);
const check=(v,m='rendezvous denied')=>{if(!v)throw Error(m)};
const digest=b=>createHash('sha256').update(b).digest('hex');
const fields=(o,k)=>o&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
const EMPTY=Buffer.alloc(0),decoder=new TextDecoder('utf-8',{fatal:true});
function timekeeper(now,initial=0){let floor=initial;const time=()=>{const t=now();check(Number.isSafeInteger(t)&&t>=floor&&t<=Number.MAX_SAFE_INTEGER-TTL,'clock rollback');floor=t;return t};time.floor=()=>floor;return time}
function live(p,t){check(Number.isSafeInteger(p.issuedAt)&&Number.isSafeInteger(p.expiresAt)&&p.issuedAt>=0&&p.issuedAt<=t&&p.expiresAt>t&&p.expiresAt<=p.issuedAt+TTL,'expired rendezvous')}
export function encodeRendezvous(header,body=EMPTY){
 check(Buffer.isBuffer(body)&&body.length<=BODY,'body cap');const h=Buffer.from(canonical(header));check(h.length>0&&h.length<=HEADER,'header cap');const sizes=Buffer.alloc(8);sizes.writeUInt32BE(h.length);sizes.writeUInt32BE(body.length,4);return Buffer.concat([sizes,h,body]);
}
export function decodeRendezvous(raw){
 check(Buffer.isBuffer(raw)&&raw.length>=8&&raw.length<=WIRE,'wire cap');const n=raw.readUInt32BE(),m=raw.readUInt32BE(4);
 check(n>0&&n<=HEADER&&m<=BODY&&raw.length===8+n+m,'frame length');const str=decoder.decode(raw.subarray(8,8+n)),header=JSON.parse(str);check(canonical(header)===str,'non-canonical header');return {header,body:raw.subarray(8+n)};
}
export function makeRendezvousRequest(signing,peer,op,data,body=EMPTY,now=Date.now()){
 peerPublicKey(peer);check(OPS.has(op)&&Number.isSafeInteger(now)&&now>=0&&now<=Number.MAX_SAFE_INTEGER-TTL&&Buffer.isBuffer(body)&&body.length<=BODY);
 check(op==='preview'?body.length>16:body.length===0,'operation body mismatch');
 return signEnvelope(signing,'peer.rendezvous.request.v1',{audience:actorId(peer),op,data,bodyDigest:digest(body),bodySize:body.length,issuedAt:now,expiresAt:now+TTL});
}
function validateRequest(header,body,peer,local,t){
 const e=verifyEnvelope(header),p=e.payload;
 check(e.publicKey===peer&&e.kind==='peer.rendezvous.request.v1'&&fields(p,['audience','op','data','bodyDigest','bodySize','issuedAt','expiresAt'])&&p.audience===actorId(local)&&OPS.has(p.op),'pinned request mismatch');live(p,t);
 check(p.bodySize===body.length&&p.bodyDigest===digest(body)&&(p.op==='preview'?body.length>16:body.length===0),'body digest mismatch');return e;
}
function response(signing,peer,request,ok,result,t){
 return signEnvelope(signing,'peer.rendezvous.response.v1',{audience:actorId(peer),request:recordId(request),ok,result,issuedAt:t,expiresAt:Math.min(t+TTL,request.payload.expiresAt)});
}
export function validateRendezvousResponse(header,body,peer,local,request,t){
 const e=verifyEnvelope(header),p=e.payload;check(body.length===0&&e.publicKey===peer&&e.kind==='peer.rendezvous.response.v1'&&fields(p,['audience','request','ok','result','issuedAt','expiresAt'])&&p.audience===actorId(local)&&p.request===recordId(request)&&typeof p.ok==='boolean','pinned response mismatch');live(p,t);check(p.expiresAt<=request.payload.expiresAt,'response expiry mismatch');return p;
}
// One bounded half-closed TCP stream; never follows redirects or resolves DNS.
export function exchangeRendezvous(port,frame){
 check(Number.isInteger(port)&&port>=1024&&port<=65535&&Buffer.isBuffer(frame)&&frame.length<=WIRE,'loopback destination/frame');
 return new Promise((resolve,reject)=>{
  let chunks=[],size=0,done=false,timer;const socket=createConnection({host:'127.0.0.1',port,allowHalfOpen:true});
  const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);socket.destroy();error?reject(Error('rendezvous transport denied')):resolve(value)};
  timer=setTimeout(()=>finish(true),MS);socket.once('connect',()=>socket.end(frame));
  socket.on('data',b=>{size+=b.length;if(size>WIRE)return finish(true);chunks.push(b)});
  socket.once('end',()=>{try{finish(false,decodeRendezvous(Buffer.concat(chunks,size)))}catch{finish(true)}});
  socket.once('error',()=>finish(true));socket.once('close',()=>finish(true));
 });
}
export async function createRendezvous({signing,peer,onRequest,now=Date.now,restore=null,onAdmission=null}){
 const local=peerRawKey(signing);peerPublicKey(peer);check(local!==peer&&typeof onRequest==='function'&&(onAdmission===null||typeof onAdmission==='function'));
 const old=restore??{version:1,local,peer,ids:[],bytes:0,floor:0};
 check(fields(old,['version','local','peer','ids','bytes','floor'])&&old.version===1&&old.local===local&&old.peer===peer&&Array.isArray(old.ids)&&old.ids.length<=MAX&&new Set(old.ids).size===old.ids.length&&old.ids.every(x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x))&&Number.isSafeInteger(old.bytes)&&old.bytes>=0&&old.bytes<=QUOTA&&Number.isSafeInteger(old.floor)&&old.floor>=0,'invalid durable rendezvous state');
 const time=timekeeper(now,old.floor),seen=new Set(old.ids),sockets=new Set();time();let bytes=old.bytes,closed=false,poisoned=false;
 const snapshot=()=>({version:1,local,peer,ids:[...seen],bytes,floor:time.floor()});
 const server=createServer({allowHalfOpen:true},socket=>{
  if(closed||poisoned||socket.remoteAddress!=='127.0.0.1'||sockets.size>=CONNECTIONS){socket.destroy();return}
  sockets.add(socket);let chunks=[],size=0,timer=setTimeout(()=>socket.destroy(),MS);
  socket.on('error',()=>socket.destroy());
  socket.once('close',()=>{clearTimeout(timer);sockets.delete(socket)});
  socket.on('data',b=>{size+=b.length;if(size>WIRE){socket.destroy();return}chunks.push(b)});
  socket.once('end',async()=>{
   try{
    const {header,body}=decodeRendezvous(Buffer.concat(chunks,size));chunks=[];
    const e=validateRequest(header,body,peer,local,time()),id=recordId(e);
    check(!poisoned&&!seen.has(id)&&seen.size<MAX&&bytes+body.length<=QUOTA,'replay or quota');seen.add(id);bytes+=body.length;
    if(onAdmission)try{await onAdmission(snapshot());check(!poisoned)}catch(e){poisoned=true;throw e}
    let ok=true,result;try{result=await onRequest(e.payload.op,e.payload.data,body)}catch{ok=false;result={denied:true}}
    const t=time();live(e.payload,t);if(!socket.destroyed)socket.end(encodeRendezvous(response(signing,peer,e,ok,result,t)));
   }catch{socket.destroy()}
  });
 });
 server.on('error',()=>{});await new Promise((resolve,reject)=>{server.once('error',reject);server.listen({host:'127.0.0.1',port:0,exclusive:true},resolve)});
 const port=server.address().port;
 return Object.freeze({port,snapshot,stats:()=>Object.freeze({messages:seen.size,bytes,active:sockets.size}),close:async()=>{if(closed)return;closed=true;for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve))},
  call:async(destination,op,data,body=EMPTY)=>{
   check(!closed&&!poisoned);const e=makeRendezvousRequest(signing,peer,op,data,body,time());const r=await exchangeRendezvous(destination,encodeRendezvous(e,body));const p=validateRendezvousResponse(r.header,r.body,peer,local,e,time());check(p.ok,'remote admission denied');return p.result;
  }});
}
