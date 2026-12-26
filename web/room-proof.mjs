// Two real independent loopback peers, synthetic identities; no production room/account.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {writeFileSync} from "node:fs";
import {randomBytes} from "node:crypto";
import {createRoomPreview} from "./room-preview.mjs";
import {createWriteAdapter} from "./command-adapter.mjs";
import {createIdentity,signPost,hex} from "./identity.js";
const [cli,wasm,a,b,params]=process.argv.slice(2);
const port=Number(process.env.CHECK_PORT??8783),origin="http://127.0.0.1:"+port;
const reg=createRoomPreview({origin,limit:100});
const {identity}=await createIdentity("synthetic room fixture passphrase only");
const raw=identity.publicKey,author=hex(raw);
const call=(op,node,p)=>JSON.parse(execFileSync(cli,[op,node,wasm,p],{encoding:"utf8",timeout:30000}));
async function room(name,epoch,p){
 const room_id=[...randomBytes(32)];writeFileSync(p,JSON.stringify({room_id,moderator:raw,writers:[raw]}),{flag:"wx",mode:0o600});
 assert.equal(call("init",a,p).initialized,true);
 const adapter=createWriteAdapter({executable:cli,node:a,wasm,params:p});
 reg.register({name,epoch,roomId:hex(room_id),moderator:author,writers:[author],adapter,approved:true});
 return {p,base:origin+"/sanguine/rooms/"+name+"/"+epoch};
}
const get=async(r,path)=>fetch(r.base+"/api/"+path);
async function sign(r,text){const response=await get(r,"params");assert.equal(response.status,200);return signPost(identity,await response.json(),text)}
const send=(r,e,from=origin)=>fetch(r.base+"/api/posts",{method:"POST",headers:{origin:from,"content-type":"application/json"},body:JSON.stringify(e)});
async function converge(r,text){
 for(let n=0;n<30;n++){
  try{const av=call("read",a,r.p),bv=call("read",b,r.p);if(JSON.stringify(av)===JSON.stringify(bv)&&av.posts.length===1&&av.posts[0].text===text)return}catch{}
  await new Promise(r=>setTimeout(r,1000));
 }
 throw Error("independent peers did not converge for room");
}
await new Promise((resolve,reject)=>reg.server.once("error",reject).listen(port,"127.0.0.1",resolve));
try{
 const first=await room("alpha",1,params),second=await room("beta",1,params+".beta");
 const x=await sign(first,"Alpha signed preview"),y=await sign(second,"Beta signed preview");
 assert.equal((await send(first,x,"http://wrong.invalid")).status,403);
 assert.equal((await send(second,x)).status,422);
 assert.equal((await send(first,{...x,text:"tampered"})).status,422);
 assert.equal((await send(first,x)).status,201);
 assert.equal((await send(first,x)).status,201);
 assert.equal((await send(second,y)).status,201);
 await converge(first,x.text);await converge(second,y.text);
 reg.retire("alpha",{approved:true});
 assert.equal((await send(first,x)).status,404);
 const rotated=await room("alpha",2,params+".rotated");
 assert.equal((await send(rotated,x)).status,422);
 const z=await sign(rotated,"Rotated room preview");
 assert.equal((await send(rotated,z)).status,201);await converge(rotated,z.text);
 assert.equal((await get(first,"board")).status,404);
 assert.equal((await get(second,"board")).status,200);
 console.log("PASS: actual two-peer three-room preview; cross-room signatures, tampering, wrong origin and stale epoch rejected; replay idempotent; independent room state converged.");
}finally{await new Promise(r=>reg.server.close(r))}
