// Local operator entrypoint for reviewed room routes. No public bind, remote admission, raw peer socket or federation.
import {open,lstat,realpath} from "node:fs/promises";
import {constants} from "node:fs";
import {isAbsolute} from "node:path";
import {createReviewedGateway,readReviewedManifest} from "./room-config.mjs";
import {createWriteAdapter} from "./command-adapter.mjs";
async function privateText(path,max){
 if(!isAbsolute(path)||await realpath(path)!==path)throw Error("canonical operator path required");
 const h=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const s=await h.stat();if(!s.isFile()||s.uid!==process.getuid?.()||(s.mode&0o077)!==0||s.size<1||s.size>max)throw Error("private operator file required");const b=Buffer.alloc(s.size);let n=0;while(n<b.length){const r=await h.read(b,n,b.length-n,n);if(!r.bytesRead)throw Error("operator file changed");n+=r.bytesRead}const after=await h.stat();if(after.size!==s.size||after.mtimeMs!==s.mtimeMs)throw Error("operator file changed");return new TextDecoder("utf-8",{fatal:true}).decode(b)}finally{await h.close()}
}
const [manifestPath,configPath,portText,mode]=process.argv.slice(2);
const port=Number(portText);if(!Number.isInteger(port)||port<1024||port>65535||!["read-only","reviewed-writes"].includes(mode))throw Error("explicit local port and operator mode required");
const manifestText=await privateText(manifestPath,131072),records=readReviewedManifest(manifestText),config=JSON.parse(await privateText(configPath,16384));
if(!config||Object.keys(config).sort().join(",")!=="adapters,executable,wasm"||![config.executable,config.wasm].every(x=>typeof x==="string"&&isAbsolute(x))||!Array.isArray(config.adapters)||config.adapters.length>8)throw Error("invalid fixed local adapter config");
for(const p of [config.executable,config.wasm]){const s=await lstat(p);if(!s.isFile()||s.isSymbolicLink()||await realpath(p)!==p)throw Error("reviewed fixed runtime files required")}
const active=records.filter(r=>!r.retired),map=new Map();
for(const r of config.adapters){
 if(!r||Object.keys(r).sort().join(",")!=="node,params,roomId"||!active.some(x=>x.roomId===r.roomId)||map.has(r.roomId)||!/^127\.0\.0\.1:\d{1,5}$/.test(r.node)||!isAbsolute(r.params))throw Error("invalid immutable adapter mapping");
 await privateText(r.params,16384);
 const adapter=createWriteAdapter({executable:config.executable,wasm:config.wasm,node:r.node,params:r.params});
 const p=await adapter.params({});const record=active.find(x=>x.roomId===r.roomId),hex=x=>Buffer.from(x).toString("hex");
 if(hex(p.room_id)!==record.roomId||hex(p.moderator)!==record.moderator||JSON.stringify(p.writers.map(hex))!==JSON.stringify(record.writers))throw Error("adapter preflight binding mismatch");
 map.set(r.roomId,adapter)
}
if(map.size!==active.length)throw Error("missing reviewed adapter");
const origin="http://127.0.0.1:"+port;
const registry=createReviewedGateway({manifestText,resolveAdapter:id=>map.get(id),origin,allowWrites:mode==="reviewed-writes"});
registry.server.listen(port,"127.0.0.1",()=>console.log("Local reviewed room gateway ready",origin,mode));
for(const signal of ["SIGINT","SIGTERM"])process.once(signal,()=>registry.server.close(()=>process.exit(0)));
