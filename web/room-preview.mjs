// Operator-reviewed local room registry; does not mutate immutable peer rosters.
import http from "node:http";
import {createGateway} from "./server.mjs";
const hex=/^[0-9a-f]{64}$/;
const slug=/^[a-z0-9-]{1,40}$/;
const key=k=>Array.isArray(k)&&k.length===32&&k.every(x=>Number.isInteger(x)&&x>=0&&x<=255)?Buffer.from(k).toString("hex"):null;
function reply(res,status,error){res.writeHead(status,{"content-type":"application/json","cache-control":"no-store","x-content-type-options":"nosniff","content-security-policy":"default-src 'none'"});res.end(JSON.stringify({error}))}
export function createRoomPreview({origin,windowMs=10000,limit=40}={}){
 const u=new URL(origin);
 if(u.origin!==origin||u.protocol!=="http:"||u.hostname!=="127.0.0.1"||!u.port)throw Error("local preview only");
 if(!Number.isSafeInteger(limit)||limit<1||limit>200||!Number.isSafeInteger(windowMs)||windowMs<100||windowMs>60000)throw Error("invalid quota");
 const rooms=new Map(),epochs=new Map(),roomIds=new Set();
 let global={count:0,until:0};
 function take(bucket,max){const now=Date.now();if(now>=bucket.until){bucket.count=0;bucket.until=now+windowMs}return ++bucket.count<=max}
 function register({name,epoch,roomId,moderator,writers,adapter,approved=false,listed=false,readOnly=false}){
  if(approved!==true||typeof listed!=="boolean"||typeof readOnly!=="boolean"||typeof name!=="string"||!slug.test(name)||!Number.isSafeInteger(epoch)||epoch<1||epoch>999999999||typeof roomId!=="string"||!hex.test(roomId)||typeof moderator!=="string"||!hex.test(moderator)||!Array.isArray(writers)||writers.length<1||writers.length>8||!writers.every(x=>typeof x==="string"&&hex.test(x))||new Set(writers).size!==writers.length||!writers.includes(moderator)||writers.some((x,i)=>i>0&&x<=writers[i-1])||!adapter?.params||!adapter?.read||!adapter?.status)throw Error("reviewed room required");
  if(rooms.size>=8||epochs.size>=32&&!epochs.has(name)||roomIds.size>=64||rooms.has(name)||epoch!==(epochs.get(name)??0)+1||roomIds.has(roomId))throw Error("invalid room epoch");
  const r={name,epoch,listed,active:true,writes:!readOnly&&typeof adapter.submit==="function",bucket:{count:0,until:0}};
  const expected=JSON.stringify(writers);
  async function verified(opts){
   if(!r.active)throw Error("retired room");
   const p=await adapter.params(opts);
   if(!r.active||key(p?.room_id)!==roomId||key(p?.moderator)!==moderator||JSON.stringify(p?.writers?.map(key))!==expected)throw Error("room binding mismatch");
   return p;
  }
  const locked={
   params:verified,
   async status(opts){await verified(opts);const s=await adapter.status(opts);if(!r.active)throw Error("retired room");return s},
   async read(opts){await verified(opts);const v=await adapter.read(opts);if(!r.active)throw Error("retired room");return v},
  };
  if(r.writes)locked.submit=async(envelope,opts)=>{
   await verified(opts);if(!r.active||!r.writes)throw Error("room writes closed");
   // Original native contract verifies actual signature, roster, sequence and replay.
   return adapter.submit(envelope,opts);
  };
  const base="/sanguine/rooms/"+name+"/"+epoch;
  r.gateway=createGateway({adapter:locked,base,origin,maxInflight:4});
  rooms.set(name,r);epochs.set(name,epoch);roomIds.add(roomId);
 }
 function retire(name,{approved=false}={}){
  if(approved!==true||!rooms.has(name))throw Error("room retirement denied");
  const r=rooms.get(name);r.writes=false;r.active=false;rooms.delete(name);
  // Future requests stop; earlier accepted peer writes cannot be recalled.
 }
 const server=http.createServer((req,res)=>{
  if(req.headers.host!==u.host)return reply(res,421,"unexpected_host");
  if(req.socket.remoteAddress!=="127.0.0.1")return reply(res,403,"local_only");
  if(!take(global,limit*2))return reply(res,429,"busy");
  if(req.method==="GET"&&(req.url==="/sanguine"||req.url==="/sanguine/"||req.url==="/sanguine/api/rooms")){
   const entries=[...rooms.values()].filter(r=>r.listed).sort((a,b)=>a.name.localeCompare(b.name)).map(r=>({name:r.name,epoch:r.epoch,path:`/sanguine/rooms/${r.name}/${r.epoch}/`,writeEnabled:r.writes}));
   const headers={"cache-control":"no-store","x-content-type-options":"nosniff","content-security-policy":"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'","referrer-policy":"no-referrer"};
   if(req.url.endsWith("/api/rooms")){res.writeHead(200,{...headers,"content-type":"application/json"});return res.end(JSON.stringify({rooms:entries}));}
   // Names are validated slugs; no user content or peer details in this directory.
   const items=entries.map(r=>`<li><a href="${r.path}">${r.name}</a> (${r.writeEnabled?"signed posting":"read only"})</li>`).join("");
   res.writeHead(200,{...headers,"content-type":"text/html; charset=utf-8"});return res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Paradise | Network preview</title><main><h1>Paradise</h1><p>Local network preview. Only explicitly listed rooms appear here. Posts may persist across peers.</p><ul>${items}</ul>${items?"":"<p>No rooms are listed.</p>"}</main></html>`);
  }
  const route=/^\/sanguine\/rooms\/([a-z0-9-]{1,40})\/([1-9][0-9]{0,8})(?:\/|$)/.exec(req.url||"");
  if(!route)return reply(res,404,"not_found");
  const r=rooms.get(route[1]);if(!r||r.epoch!==Number(route[2]))return reply(res,404,"room_unavailable");
  if(!take(r.bucket,limit))return reply(res,429,"room_busy");
  r.gateway.emit("request",req,res);
 });
 server.headersTimeout=5000;server.requestTimeout=6000;server.keepAliveTimeout=1000;
 return Object.freeze({server,register,retire});
}
