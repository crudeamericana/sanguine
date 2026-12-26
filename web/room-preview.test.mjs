import test from "node:test";
import assert from "node:assert/strict";
import {createRoomPreview} from "./room-preview.mjs";
const bytes=n=>Array(32).fill(n),hex=n=>Buffer.from(bytes(n)).toString("hex");
const make=(n)=>{let submitted=0;const p={room_id:bytes(n),moderator:bytes(n+1),writers:[bytes(n+1)],next_slots:{[hex(n+1)]:0}};
 return {p,get submitted(){return submitted},params:async()=>p,status:async()=>({connected:true}),read:async()=>({posts:[{id:"fixture",author:hex(n+1),text:"room "+n}]}),submit:async(body)=>{submitted++;return {accepted:body.synthetic===n,id:"fixture"}}}};
async function run(t,opts,fn){
 const probe=await import("node:net");const reserve=probe.createServer();await new Promise(r=>reserve.listen(0,"127.0.0.1",r));const port=reserve.address().port;await new Promise(r=>reserve.close(r));
 const origin="http://127.0.0.1:"+port,reg=createRoomPreview({origin,...opts});await new Promise(r=>reg.server.listen(port,"127.0.0.1",r));t.after(()=>new Promise(r=>reg.server.close(r)));
 const get=(path,init)=>fetch(origin+"/sanguine/rooms/"+path,init);
 const add=(name,epoch,n,a,approved=true)=>reg.register({name,epoch,roomId:hex(n),moderator:hex(n+1),writers:[hex(n+1)],adapter:a,approved});
 await fn({reg,get,add,origin});
}
test("reviewed independent room routes and immutable epoch rotation",async t=>run(t,{},async({reg,get,add,origin})=>{
 const a=make(1),b=make(3);
 assert.throws(()=>add("a",1,1,a,false),/reviewed/);
 add("a",1,1,a);add("b",1,3,b);
 assert.equal((await (await get("a/1/api/board")).json()).posts[0].text,"room 1");
 assert.equal((await (await get("b/1/api/board")).json()).posts[0].text,"room 3");
 assert.equal((await get("wrong/1/api/board")).status,404);
 assert.equal((await get("a/1/api/posts",{method:"POST",headers:{"content-type":"application/json","origin":"http://wrong.invalid"},body:'{"synthetic":1}'})).status,403);
 assert.equal(a.submitted,0);
 assert.equal((await get("a/1/api/posts",{method:"POST",headers:{"content-type":"application/json",origin},body:'{"synthetic":1}'})).status,201);
 assert.equal(a.submitted,1);assert.equal(b.submitted,0);
 assert.throws(()=>reg.retire("a"),/denied/);reg.retire("a",{approved:true});
 assert.equal((await get("a/1/api/board")).status,404);
 assert.throws(()=>add("a",2,1,a),/epoch/);
 add("a",2,5,make(5));
 assert.equal((await get("a/1/api/board")).status,404);
 assert.equal((await (await get("a/2/api/board")).json()).posts[0].text,"room 5");
}));
test("adapter mismatches fail closed and quota resets",async t=>run(t,{limit:3,windowMs:300},async({get,add})=>{
 add("bad",1,7,make(9));assert.equal((await get("bad/1/api/board")).status,502);
 add("ok",1,11,make(11));
 for(let i=0;i<3;i++)assert.equal((await get("ok/1/api/board")).status,200);
 assert.equal((await get("ok/1/api/board")).status,429);
 await new Promise(r=>setTimeout(r,350));assert.equal((await get("ok/1/api/board")).status,200);
}));
