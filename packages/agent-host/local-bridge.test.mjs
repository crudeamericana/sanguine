import test from "node:test";import assert from "node:assert/strict";import http from "node:http";import {spawn} from "node:child_process";import readline from "node:readline";import {once} from "node:events";
test("native private-pipe protocol selects existing service, optional provider never calls without consent",async()=>{
 let calls=0;const server=http.createServer(async(q,r)=>{calls++;let s="";for await(const c of q)s+=c;assert.equal(JSON.parse(s).model,"existing:1");r.end(JSON.stringify({choices:[{message:{content:"local pipe response"}}]}))});await new Promise(r=>server.listen(0,"127.0.0.1",r));
 const child=spawn(process.execPath,[new URL("./local-bridge.mjs",import.meta.url).pathname],{stdio:["pipe","pipe","pipe"],env:{PATH:"/usr/bin:/bin"}}),lines=readline.createInterface({input:child.stdout});
 const send=async m=>{const pending=once(lines,"line");child.stdin.write(JSON.stringify(m)+"\n");return JSON.parse((await pending)[0])};
 const port=server.address().port;
 try{
 assert.equal((await send({kind:"compatible",port,model:"existing:1",approved:true})).ok,false);
 assert.equal((await send({kind:"compatible",port,model:"existing:1",approved:true,serviceControlled:true})).ok,true);
 assert.equal((await send({kind:"prompt",text:"hi",approved:true})).text,"local pipe response");assert.equal(calls,1);
 assert.equal((await send({kind:"cloud",model:"test",approved:true})).ok,true);
 assert.equal((await send({kind:"prompt",text:"never send",approved:true})).ok,false);
 assert.equal((await send({kind:"prompt",text:"never send",approved:true,meteredApproved:true})).ok,false);
 assert.equal((await send({kind:"disconnect",approved:true})).ok,true);assert.equal(calls,1);
 }finally{const ended=once(child,"exit");child.stdin.end();await ended;lines.close();await new Promise(r=>server.close(r))}
});
