import test from "node:test";import assert from "node:assert/strict";import {mkdtemp,writeFile,rm,realpath} from "node:fs/promises";import {tmpdir} from "node:os";import {join} from "node:path";import net from "node:net";import {spawn} from "node:child_process";import {once} from "node:events";
test("operator entrypoint validates fixed adapter before local read-only launch",async()=>{
 const tmp=await mkdtemp(join(tmpdir(),"paradise-room-run-")),d=await realpath(tmp);
 const reserve=net.createServer();await new Promise(r=>reserve.listen(0,"127.0.0.1",r));const port=reserve.address().port;await new Promise(r=>reserve.close(r));
 const roomId="01".repeat(32),moderator="02".repeat(32),params=join(d,"params.json"),manifest=join(d,"manifest.json"),config=join(d,"config.json"),bin=join(d,"fixture"),wasm=join(d,"fixture.wasm");
 const fixture={room_id:Array(32).fill(1),moderator:Array(32).fill(2),writers:[Array(32).fill(2)],next_slots:{[moderator]:0}};
 await writeFile(params,JSON.stringify(fixture),{mode:0o600});await writeFile(wasm,"synthetic",{mode:0o600});
 await writeFile(bin,"#!"+process.execPath+"\nconst fs=require('node:fs');const p=JSON.parse(fs.readFileSync(process.argv[5],'utf8'));if(process.argv[2]==='params')console.log(JSON.stringify(p));else console.log(JSON.stringify({posts:[{id:'fixture',author:'synthetic',text:'Reviewed room'}]}));",{mode:0o700});
 await writeFile(manifest,JSON.stringify({version:1,records:[{approved:true,epoch:1,listed:true,moderator,name:"demo",retired:false,roomId,writeApproved:true,writers:[moderator]}]}),{mode:0o600});
 await writeFile(config,JSON.stringify({executable:bin,wasm,adapters:[{roomId,node:"127.0.0.1:7509",params}]}),{mode:0o600});
 const child=spawn(process.execPath,[new URL("./room-run.mjs",import.meta.url).pathname,manifest,config,String(port),"read-only"],{stdio:["ignore","pipe","pipe"]});let diagnostics="";child.stderr.on("data",x=>diagnostics+=x);
 try{
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error("gateway not ready "+diagnostics)),5000);child.once("exit",()=>{clearTimeout(timer);reject(Error("gateway exited "+diagnostics))});child.stdout.on("data",x=>{if(x.toString().includes("ready")){clearTimeout(timer);resolve()}})});
 const origin="http://127.0.0.1:"+port;
 assert.equal((await fetch(origin+"/sanguine/api/rooms")).status,200);
 assert.equal((await (await fetch(origin+"/sanguine/rooms/demo/1/api/board")).json()).posts[0].text,"Reviewed room");
 assert.equal((await fetch(origin+"/sanguine/rooms/demo/1/api/posts",{method:"POST",headers:{origin,"content-type":"application/json"},body:'{}'})).status,503);
 }finally{if(child.exitCode===null){const ended=once(child,"exit");child.kill("SIGTERM");await ended}await rm(d,{recursive:true,force:true})}
});
