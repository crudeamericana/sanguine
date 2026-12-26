import test from "node:test";
import assert from "node:assert/strict";
import {createReviewedGateway,readReviewedManifest} from "./room-config.mjs";
const bytes=n=>Array(32).fill(n),hex=n=>Buffer.from(bytes(n)).toString("hex");
const record=(name,epoch,n,extra={})=>({name,epoch,roomId:hex(n),moderator:hex(n+1),writers:[hex(n+1)],approved:true,retired:false,listed:false,writeApproved:false,...extra});
const manifest=(...records)=>JSON.stringify({version:1,records});
const adapter=n=>({params:async()=>({room_id:bytes(n),moderator:bytes(n+1),writers:[bytes(n+1)],next_slots:{[hex(n+1)]:0}}),read:async()=>({posts:[{id:"fixture",author:hex(n+1),text:"room "+n}]}),status:async()=>({connected:true}),submit:async()=>({accepted:true,id:"fixture"})});
test("reviewed manifest strict bounds, history continuity and no unreviewed fields",()=>{
 const old=record("a",1,1,{retired:true}),active=record("a",2,3,{listed:true});
 assert.equal(readReviewedManifest(manifest(old,active)).length,2);
 assert.throws(()=>readReviewedManifest(manifest(record("a",2,3))),/history/);
 assert.throws(()=>readReviewedManifest(manifest(record("a",1,1),active)),/history/);
 assert.throws(()=>readReviewedManifest(manifest(old,record("a",2,1))),/history/);
 assert.throws(()=>readReviewedManifest(manifest(record("a",1,1,{approved:false}))),/record/);
 assert.throws(()=>readReviewedManifest(manifest(record("a",1,1,{node:"secret"}))),/record/);
 assert.throws(()=>readReviewedManifest(manifest(record("a",1,1,{retired:true,listed:true}))),/record/);
 assert.throws(()=>readReviewedManifest(" ".repeat(131073)),/size/);
});
async function withGateway(t,opts,fn){
 const {createServer}=await import("node:net");const reserve=createServer();await new Promise((r,j)=>reserve.once("error",j).listen(0,"127.0.0.1",r));const port=reserve.address().port;await new Promise(r=>reserve.close(r));
 const origin="http://127.0.0.1:"+port;
 const old=record("a",1,1,{retired:true}),active=record("a",2,3,{listed:true,writeApproved:true}),hidden=record("hidden",1,5);
 const ids=[];
 const g=createReviewedGateway({manifestText:manifest(old,active,hidden),resolveAdapter:id=>{ids.push(id);return adapter(id===hex(3)?3:5)},origin,...opts});
 assert.deepEqual(ids,[hex(3),hex(5)]);
 await new Promise((r,j)=>g.server.once("error",j).listen(port,"127.0.0.1",r));t.after(()=>new Promise(r=>g.server.close(r)));
 await fn((path,init)=>fetch(origin+path,init),origin);
}
test("restart replay, explicit listing, stale epoch, read-only default",async t=>withGateway(t,{},async(get,origin)=>{
 const list=await (await get("/sanguine/api/rooms")).json();
 assert.deepEqual(list,{rooms:[{name:"a",epoch:2,path:"/sanguine/rooms/a/2/",writeEnabled:false}]});
 const landing=await(await get("/sanguine")).text();assert.match(landing,/Paradise/);assert.doesNotMatch(landing,/hidden/);
 assert.equal((await get("/sanguine/rooms/a/1/api/board")).status,404);
 assert.equal((await get("/sanguine/rooms/a/2/api/board")).status,200);
 assert.equal((await get("/sanguine/rooms/hidden/1/api/board")).status,200);
 assert.equal((await get("/sanguine/rooms/a/2/api/posts",{method:"POST",headers:{origin,"content-type":"application/json"},body:'{}'})).status,503);
}));
test("write consent is explicit and existing origin boundary remains",async t=>withGateway(t,{allowWrites:true},async(get,origin)=>{
 assert.equal((await(await get("/sanguine/api/rooms")).json()).rooms[0].writeEnabled,true);
 const post=(path,from)=>get(path,{method:"POST",headers:{origin:from,"content-type":"application/json"},body:'{}'});
 assert.equal((await post("/sanguine/rooms/a/2/api/posts","http://wrong.invalid")).status,403);
 assert.equal((await post("/sanguine/rooms/a/2/api/posts",origin)).status,201);
 assert.equal((await post("/sanguine/rooms/hidden/1/api/posts",origin)).status,503);
}));
