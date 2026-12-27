// Trusted host for the local reviewed room gateway. No public binding or write capability.
// The owner-operated native launcher supplies packaged runtime paths; requests cannot change them.
import {createHash,randomBytes} from "node:crypto";
import {open,lstat,realpath} from "node:fs/promises";
import {constants} from "node:fs";
import {dirname,isAbsolute,join} from "node:path";
import {createReviewedGateway,readReviewedManifest} from "./room-config.mjs";
import {createBoardAdapter} from "./command-adapter.mjs";
const hex=b=>Buffer.from(b).toString("hex");
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hash=b=>createHash("sha256").update(b).digest("hex");
const uid=()=>process.getuid?.();
const privateMode=s=>s.uid===uid()&&(s.mode&0o077)===0;
const MAX_RUNTIME=256*1024*1024;
function check(ok,text){if(!ok)throw Error(text)}
async function checkRoot(root){
 const s=await lstat(root);check(s.isDirectory()&&privateMode(s)&&await realpath(root)===root,"canonical private room directory required");
}
async function readExact(path,max,{privateFile=false,text=false}={}){
 check(typeof path==="string"&&isAbsolute(path)&&await realpath(path)===path,"canonical fixed file required");
 const h=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{
  const s=await h.stat();
  check(s.isFile()&&(privateFile?privateMode(s):(s.mode&0o022)===0)&&s.size>=1&&s.size<=max,"reviewed bounded file required");
  const sha=createHash("sha256"),parts=[],buf=Buffer.alloc(Math.min(s.size,65536));let offset=0;
  while(offset<s.size){
   const r=await h.read(buf,0,Math.min(buf.length,s.size-offset),offset);check(r.bytesRead>0,"reviewed file changed");
   const piece=buf.subarray(0,r.bytesRead);sha.update(piece);if(text)parts.push(Buffer.from(piece));offset+=r.bytesRead;
  }
  const after=await h.stat(),end=await lstat(path);
  check(end.isFile()&&end.dev===s.dev&&end.ino===s.ino&&after.size===s.size&&after.mtimeMs===s.mtimeMs&&after.ctimeMs===s.ctimeMs,"reviewed file changed");
  return {sha:sha.digest("hex"),text:text?new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts)):undefined};
 }finally{await h.close()}
}
function boundRoster(p,r){
 const key=x=>Array.isArray(x)&&x.length===32&&x.every(n=>Number.isInteger(n)&&n>=0&&n<=255);
 return key(p?.room_id)&&key(p?.moderator)&&Array.isArray(p?.writers)&&p.writers.every(key)&&hex(p.room_id)===r.roomId&&hex(p.moderator)===r.moderator&&same(p.writers.map(hex),r.writers);
}
async function load({root,executable,wasm,port}){
 await checkRoot(root);
 const manifest=await readExact(join(root,"manifest.json"),131072,{privateFile:true,text:true});
 const config=await readExact(join(root,"adapters.json"),16384,{privateFile:true,text:true});
 const records=readReviewedManifest(manifest.text),active=records.filter(r=>!r.retired);
 const v=JSON.parse(config.text);
 check(v&&Object.keys(v).sort().join(",")==="adapters,executable,wasm"&&v.executable===executable&&v.wasm===wasm&&Array.isArray(v.adapters)&&v.adapters.length===active.length,"fixed reviewed runtime and adapter config required");
 const runtimes=await Promise.all([readExact(executable,MAX_RUNTIME),readExact(wasm,MAX_RUNTIME)]);
 const params=[],adapters=new Map(),seen=new Set();
 for(const a of v.adapters){
  check(a&&typeof a==="object"&&Object.keys(a).sort().join(",")==="node,params,roomId"&&active.some(r=>r.roomId===a.roomId)&&!seen.has(a.roomId)&&typeof a.node==="string"&&/^127\.0\.0\.1:[1-9]\d{0,4}$/.test(a.node)&&Number(a.node.split(":")[1])<=65535&&typeof a.params==="string"&&dirname(a.params)===root&&a.params!==join(root,"manifest.json")&&a.params!==join(root,"adapters.json"),"invalid fixed room adapter mapping");
  const p=await readExact(a.params,16384,{privateFile:true,text:true});seen.add(a.roomId);
  params.push({roomId:a.roomId,sha:p.sha});
  adapters.set(a.roomId,createBoardAdapter({executable,wasm,node:a.node,params:a.params}));
 }
 const digest=hash(JSON.stringify({format:"paradise.room-review.v1",port,manifest:manifest.sha,config:config.sha,runtimes:runtimes.map(r=>r.sha),params}));
 const rooms=active.map(r=>Object.freeze({name:r.name,epoch:r.epoch,listed:r.listed,writeEnabled:false}));
 return {digest,manifestText:manifest.text,active,rooms:Object.freeze(rooms),adapters};
}
async function closeServer(server){
 if(!server.listening)return;
 await new Promise((resolve,reject)=>{
  server.close(error=>error?reject(error):resolve());
  server.closeAllConnections();
 });
}
// Native constructor obtains the trusted packaged paths and canonical owner-only room directory.
// Never expose this constructor or methods to downloaded widgets or remote requests.
export function createRoomHost({root,executable,wasm,port=8780}={}){
 check([root,executable,wasm].every(x=>typeof x==="string"&&isAbsolute(x))&&Number.isInteger(port)&&port>=1024&&port<=65535,"fixed local room configuration required");
 const origin="http://127.0.0.1:"+port,options=Object.freeze({root,executable,wasm,port});
 let pending,running,operation,closed=false; 
 function exclusive(fn){
  check(!closed,"room host closed");check(!operation,"room operation in progress");
  const p=Promise.resolve().then(fn);operation=p;
  return p.finally(()=>{if(operation===p)operation=undefined});
 }
 function status(){return Object.freeze({state:closed?"closed":running?"running":operation?"working":"stopped",localOnly:true,writeEnabled:false,port,url:running?origin+"/sanguine":null,rooms:running?.rooms??[]})}
 async function preflight(setup){
  await Promise.all(setup.active.map(async r=>check(boundRoster(await setup.adapters.get(r.roomId).params(),r),"reviewed room binding mismatch")));
 }
 return Object.freeze({
  status,
  review(){return exclusive(async()=>{
   check(!running,"stop the gateway before changing review");pending=undefined;
   const s=await load(options);check(!closed,"room host closed");
   const nonce=randomBytes(16).toString("hex");pending={digest:s.digest,nonce};
   return Object.freeze({digest:s.digest,nonce,port,rooms:s.rooms,readOnly:true,localOnly:true});
  })},
  start(approval){return exclusive(async()=>{
   const reviewed=pending;pending=undefined;
   check(!running&&reviewed&&approval?.approved===true&&approval.digest===reviewed.digest&&approval.nonce===reviewed.nonce,"fresh exact local room approval required");
   const s=await load(options);check(s.digest===reviewed.digest,"reviewed room files changed; review again");
   await preflight(s);
   // Ensure the bytes inspected by the operator did not change during preflight.
   check((await load(options)).digest===reviewed.digest,"reviewed room files changed; review again");
   check(!closed,"room host closed");
   const {server}=createReviewedGateway({manifestText:s.manifestText,resolveAdapter:id=>s.adapters.get(id),origin,allowWrites:false});
   server.maxConnections=32;
   await new Promise((resolve,reject)=>{
    const fail=e=>{server.removeListener("listening",ready);reject(e)};
    const ready=()=>{server.removeListener("error",fail);resolve()};
    server.once("error",fail);server.once("listening",ready);
    server.listen(port,"127.0.0.1");
   });
   if(closed){await closeServer(server);throw Error("room host closed")}
   const session={...s,server};running=session;
   server.on("error",()=>{if(running===session)running=undefined;void closeServer(server).catch(()=>{})});
   return status();
  })},
  health(){return exclusive(async()=>{
   check(running,"local room gateway stopped");const s=running;
   const rooms=await Promise.all(s.active.map(async r=>{
    let connected=false;
    try{const a=s.adapters.get(r.roomId);connected=boundRoster(await a.params(),r)&&(await a.status()).connected===true}catch{}
    return {name:r.name,epoch:r.epoch,connected};
   }));
   return {state:running===s&&s.server.listening?"running":"stopped",localOnly:true,writeEnabled:false,rooms};
  })},
  stop(){return exclusive(async()=>{
   pending=undefined;const s=running;running=undefined;
   if(s)await closeServer(s.server);
   return {state:"stopped",localOnly:true,writeEnabled:false,port,url:null,rooms:[]};
  })},
  async close(){
   if(closed)return;closed=true;pending=undefined;
   await operation?.catch(()=>{});
   const s=running;running=undefined;if(s)await closeServer(s.server);
  }
 })
}
