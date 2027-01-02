// Unshipped same-host test transport. No discovery, arbitrary URL, public bind,
// retry, graph mutation, retention, placement, execution or automatic seeding.
import http from 'node:http';
import {canonical} from './core.mjs';
import {inspectPeerCapsule,MAX_PEER_CAPSULE} from './creation-peer-exchange.mjs';
const HOST='127.0.0.1',PATH='/signed-capsule',MAX_ACCEPT=4096,TIMEOUT=10000;
const decode=new TextDecoder('utf8',{fatal:true,ignoreBOM:true});
const err=()=>Error('local signed capsule transfer rejected');
const rawEnvelope=v=>Buffer.from(canonical(v)+'\n');
const peerAPI=p=>p&&['offer','inspectOffer','accept','pack','cancel','receive'].every(k=>typeof p[k]==='function');
export async function startCreationOffer({peer,bytes,approvedDigest,rightsConfirmed}={}){
 if(!peerAPI(peer)||rightsConfirmed!==true)throw err();
 let selected=inspectPeerCapsule(bytes);if(selected.digest!==approvedDigest)throw err();const selectedSize=selected.size;
 let offer=null,state='binding',connections=0,timer;const sockets=new Set();
 const deny=res=>{res.writeHead(403,{'Content-Length':'0','Connection':'close'});res.end()};
 const close=(destroy=true)=>{clearTimeout(timer);server.close();if(destroy)for(const s of sockets)s.destroy()};
 const stop=()=>{if(['sent','failed','stopped'].includes(state))return false;state='stopped';if(offer)peer.cancel(offer);close();return true};
 const server=http.createServer({maxHeaderSize:2048,requestTimeout:TIMEOUT,headersTimeout:3000,keepAliveTimeout:1},(req,res)=>{
  if(state!=='offered'||req.method!=='POST'||req.url!==PATH||req.headers.host!==HOST+':'+server.address()?.port||req.headers['transfer-encoding']!==undefined||
    req.headers['content-type']!=='application/json'||!/^([1-9][0-9]{0,3})$/.test(req.headers['content-length']??'')||Number(req.headers['content-length'])>MAX_ACCEPT){deny(res);return;}
  const buf=Buffer.alloc(Number(req.headers['content-length']));let at=0,invalid=false;
  req.on('data',chunk=>{if(at+chunk.length>buf.length){invalid=true;req.destroy();return;}chunk.copy(buf,at);at+=chunk.length});
  req.on('error',()=>{invalid=true;req.destroy()});
  req.on('end',()=>{
   if(invalid||at!==buf.length||state!=='offered'){deny(res);return;}
   let accepted,out;
   try{accepted=JSON.parse(decode.decode(buf));if(!rawEnvelope(accepted).equals(buf))throw err();out=peer.pack(offer,accepted);if(out.length!==selectedSize)throw err();}
   catch{deny(res);return;}
   state='sending';res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':String(out.length),'Connection':'close','Cache-Control':'no-store'});
   res.once('finish',()=>{if(state==='sending'){state='sent';close(false)}});
   res.once('close',()=>{if(state==='sending'){state='failed';close()}});
   res.end(out);
  });
 });
 server.maxConnections=4;server.maxRequestsPerSocket=1;
 server.on('connection',s=>{if(++connections>4||!['binding','offered'].includes(state)){s.destroy();return;}sockets.add(s);s.once('close',()=>sockets.delete(s));s.setTimeout(TIMEOUT,()=>s.destroy())});
 server.on('clientError',(_e,s)=>s.destroy());
 try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen({host:HOST,port:0,exclusive:true},()=>{server.removeListener('error',reject);resolve()})});
  const address=server.address();if(address?.address!==HOST||!Number.isInteger(address.port))throw err();
  offer=peer.offer(selected.bytes,{approvedDigest,rightsConfirmed,port:address.port,expiresAt:Date.now()+TIMEOUT});selected=null;state='offered';
  server.on('error',()=>{if(offer)peer.cancel(offer);state='failed';close()});timer=setTimeout(stop,TIMEOUT);timer.unref?.();
  return Object.freeze({offer,status:()=>state,stop});
 }catch(e){selected=null;if(offer)peer.cancel(offer);close();throw e;}
}
export async function receiveCreationOffer({peer,offer,approvedDigest,rightsConfirmed,signal}={}){
 if(!peerAPI(peer)||rightsConfirmed!==true||signal?.aborted)throw err();
 const v=peer.inspectOffer(offer);if(v.digest!==approvedDigest)throw err();
 const accept=peer.accept(offer,{approvedDigest,rightsConfirmed}),body=rawEnvelope(accept);if(body.length>MAX_ACCEPT){peer.cancel(offer);throw err();}
 try{
  const bytes=await new Promise((resolve,reject)=>{
   let complete=false,at=0,req,res,timer;const out=Buffer.alloc(v.size);
   const finish=(error,value)=>{if(complete)return;complete=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);if(error){req?.destroy();res?.destroy();reject(error)}else resolve(value)};
   const abort=()=>finish(err());
   req=http.request({host:HOST,port:v.port,path:PATH,method:'POST',agent:false,maxHeaderSize:2048,headers:{'Content-Type':'application/json','Content-Length':String(body.length),Connection:'close'}},r=>{
    res=r;if(r.statusCode!==200||r.headers['content-type']!=='application/octet-stream'||r.headers['content-length']!==String(v.size)||r.headers['transfer-encoding']!==undefined){finish(err());return;}
    r.on('data',chunk=>{if(at+chunk.length>out.length||at+chunk.length>MAX_PEER_CAPSULE){finish(err());return;}chunk.copy(out,at);at+=chunk.length});
    r.on('end',()=>finish(at===out.length?null:err(),out));r.on('aborted',()=>finish(err()));r.on('error',()=>finish(err()));
   });
   req.on('error',()=>finish(err()));signal?.addEventListener('abort',abort,{once:true});
   if(signal?.aborted){abort();return;}timer=setTimeout(()=>finish(err()),Math.min(TIMEOUT,Math.max(0,v.expiresAt-Date.now())));req.end(body);
  });
  if(signal?.aborted)throw err();return peer.receive(offer,accept,bytes,{approvedDigest,rightsConfirmed});
 }catch(e){peer.cancel(offer);throw e;}
}
