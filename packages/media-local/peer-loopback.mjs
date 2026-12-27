// Explicit localhost-only one-shot transport. Trusted host must keep token private.
import http from "node:http";
import {randomBytes,timingSafeEqual,createHash} from "node:crypto";
import {verifyMediaDescriptor} from "./store.mjs";
const HOST="127.0.0.1",PATH="/media",MAX=32*1024*1024,TIMEOUT=10000;
const hex=/^[0-9a-f]{64}$/;
const hash=b=>createHash("sha256").update(b).digest("hex");
function authorize(d,approvedSignature,rightsConfirmed){
 verifyMediaDescriptor(d);
 if(rightsConfirmed!==true||approvedSignature!==d.signature)throw Error("explicit exact media consent required");
}
function tokenMatches(expected,value){
 if(typeof value!=="string"||!value.startsWith("Bearer "))return false;
 const token=value.slice(7);
 return hex.test(token)&&timingSafeEqual(Buffer.from(token,"hex"),Buffer.from(expected,"hex"));
}
export async function startLoopbackOffer({source,descriptor,approvedSignature,rightsConfirmed=false}={}){
 authorize(descriptor,approvedSignature,rightsConfirmed);
 if(typeof source?.readPreview!=="function")throw Error("trusted source store required");
 const d=Object.freeze({...descriptor});
 const token=randomBytes(32).toString("hex");
 let state="offered",connections=0,timer;
 const sockets=new Set();
 // Use an explicit offer only; no discovery, automatic start or background retry.
 const server=http.createServer({maxHeaderSize:2048,requestTimeout:TIMEOUT,headersTimeout:3000,keepAliveTimeout:1},async(req,res)=>{
  if(state!=="offered"||req.method!=="GET"||req.url!==PATH||req.headers.host!==HOST+":"+server.address()?.port||
    req.headers["content-length"]!==undefined||req.headers["transfer-encoding"]!==undefined||
    !tokenMatches(token,req.headers.authorization)){
   res.writeHead(403,{"Content-Length":"0","Connection":"close"});res.end();return;
  }
  state="reading";
  try{
   const bytes=await source.readPreview(d,{approved:true});
   if(state!=="reading")return;
   if(!Buffer.isBuffer(bytes)||bytes.length!==d.bytes||bytes.length>MAX||hash(bytes)!==d.sha256)throw Error("source integrity mismatch");
   state="sending";
   res.writeHead(200,{"Content-Type":"application/octet-stream","Content-Length":String(bytes.length),"Connection":"close","Cache-Control":"no-store"});
   res.once("finish",()=>{if(state==="sending"){state="sent";close(false)}});
   res.once("close",()=>{if(state==="sending"){state="failed";close(true)}});
   res.end(bytes);
  }catch{state="failed";close(true)}
 });
 server.maxConnections=4;
 server.maxRequestsPerSocket=1;
 server.on("connection",socket=>{
  if(++connections>4||state!=="offered"){socket.destroy();return}
  sockets.add(socket);socket.on("close",()=>sockets.delete(socket));
  socket.setTimeout(TIMEOUT,()=>socket.destroy());
 });
 server.on("clientError",(_err,socket)=>socket.destroy());
 function close(destroy=true){
  clearTimeout(timer);
  server.close();
  if(destroy)for(const socket of sockets)socket.destroy();
 }
 function stop(){
  if(state==="sent"||state==="failed"||state==="stopped")return false;
  state="stopped";close(true);return true;
 }
 await new Promise((resolve,reject)=>{
  server.once("error",reject);
  server.listen({host:HOST,port:0,exclusive:true},()=>{server.removeListener("error",reject);resolve()});
 });
 const address=server.address();
 if(address?.address!==HOST||!Number.isInteger(address?.port)){close(true);throw Error("loopback bind rejected")}
 server.on("error",()=>{state="failed";close(true)});
 timer=setTimeout(stop,TIMEOUT);timer.unref?.();
 return Object.freeze({offer:Object.freeze({port:address.port,token,descriptor:d}),status:()=>state,stop});
}
export async function acceptLoopbackOffer({destination,offer,approvedSignature,rightsConfirmed=false,signal}={}){
 if(typeof destination?.receivePeer!=="function")throw Error("trusted destination store required");
 if(!offer||!Number.isInteger(offer.port)||offer.port<1||offer.port>65535||typeof offer.token!=="string"||!hex.test(offer.token))throw Error("invalid local offer");
 authorize(offer.descriptor,approvedSignature,rightsConfirmed);
 const d=Object.freeze({...offer.descriptor});
 if(signal?.aborted)throw Error("transfer stopped");
 const bytes=await new Promise((resolve,reject)=>{
  let complete=false,total=0;
  const buf=Buffer.alloc(d.bytes);
  let req,timer;
  function finish(err,value){
   if(complete)return;
   complete=true;clearTimeout(timer);
   signal?.removeEventListener("abort",abort);
   if(err){req?.destroy();reject(err)}else resolve(value);
  }
  function abort(){finish(Error("transfer stopped"))}
  req=http.request({host:HOST,port:offer.port,path:PATH,method:"GET",agent:false,maxHeaderSize:2048,
   headers:{Authorization:"Bearer "+offer.token,Connection:"close"}},res=>{
    if(res.statusCode!==200||res.headers["content-length"]!==String(d.bytes)||res.headers["transfer-encoding"]!==undefined){
     res.destroy();finish(Error("local offer rejected"));return;
    }
    res.on("data",chunk=>{
     if(total+chunk.length>d.bytes||total+chunk.length>MAX){res.destroy();finish(Error("transfer byte cap exceeded"));return}
     chunk.copy(buf,total);total+=chunk.length;
    });
    res.on("end",()=>finish(total===d.bytes&&hash(buf)===d.sha256?null:Error("peer integrity mismatch"),buf));
    res.on("aborted",()=>finish(Error("transfer interrupted")));
    res.on("error",()=>finish(Error("transfer interrupted")));
   });
  req.on("error",()=>finish(Error("local transfer unavailable")));
  signal?.addEventListener("abort",abort,{once:true});
  if(signal?.aborted){abort();return}
  timer=setTimeout(()=>finish(Error("transfer timed out")),TIMEOUT);
  req.end();
 });
 if(signal?.aborted)throw Error("transfer stopped");
 // No claim of revocation or cancellation after the destination's atomic retention begins.
 return destination.receivePeer({bytes,descriptor:d,approvedSignature:d.signature,rightsConfirmed:true});
}
