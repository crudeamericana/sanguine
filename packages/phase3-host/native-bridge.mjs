// Fixed child of the trusted native panel; no dynamic provider or browser runtime discovery.
import {createReadStream} from "node:fs";
const LIMIT=12000, RESPONSE_LIMIT=50000, REVIEW_LIMIT=40000;
async function* boundedLines(input){let parts=[],size=0;for await(const chunk of input){const b=Buffer.from(chunk);let start=0;for(let i=0;i<b.length;i++){if(b[i]!==10)continue;const part=b.subarray(start,i);if(size+part.length>LIMIT)return;parts.push(part);let line=Buffer.concat(parts,size+part.length);if(line.at(-1)===13)line=line.subarray(0,-1);yield new TextDecoder("utf-8",{fatal:true}).decode(line);parts=[];size=0;start=i+1}const rest=b.subarray(start);if(size+rest.length>LIMIT)return;if(rest.length){parts.push(rest);size+=rest.length}}}
async function fileDigest(p,max){const hash=createHash("sha256");let n=0;for await(const chunk of createReadStream(p,{flags:"r",highWaterMark:64*1024})){n+=chunk.length;if(n>max)throw Error("runtime byte bound");hash.update(chunk)}return hash.digest("hex")}
import {fileURLToPath} from "node:url";import {dirname,resolve,join} from "node:path";import {lstat,realpath,readFile,mkdir} from "node:fs/promises";import {createHash} from "node:crypto";
import {createWorkspaceHost} from "./host.mjs";
const root=process.argv[2];if(!root||!root.startsWith("/"))throw Error("trusted local state path required");
const appStoreRoot=process.argv[3];if(!appStoreRoot||!appStoreRoot.startsWith("/"))throw Error("trusted application store path required");
const workspaceRoot=process.argv[4];if(!workspaceRoot||!workspaceRoot.startsWith("/"))throw Error("trusted workspace path required");
// Only a reviewed optional runtime shipped in the trusted package can be exposed.
// No arbitrary runtime paths received through the native pipe.
async function packagedRoomRuntime(){
 const base=resolve(dirname(fileURLToPath(import.meta.url)),"../../room-runtime"),executable=join(base,"sanguine-board-cli"),wasm=join(base,"sanguine_contract.wasm");
 try{
  const mp=join(base,"runtime.json"),ms=await lstat(mp);if(!ms.isFile()||ms.isSymbolicLink()||ms.size<1||ms.size>4096||(ms.mode&0o022)!==0)return null;const manifest=JSON.parse(await readFile(mp,"utf8"));
  if(Object.keys(manifest).sort().join(",")!=="executableSha256,wasmSha256")return null;
  for(const [p,d] of [[executable,manifest.executableSha256],[wasm,manifest.wasmSha256]]){
   const s=await lstat(p);if(!s.isFile()||s.isSymbolicLink()||(s.mode&0o022)!==0||s.size<1||s.size>256*1024*1024||await realpath(p)!==p||!(/^[a-f0-9]{64}$/.test(d))||await fileDigest(p,256*1024*1024)!==d)return null
  }
  const dir=join(root,"rooms");try{await mkdir(dir,{mode:0o700})}catch(e){if(e.code!=="EEXIST")throw e}
  return {root:dir,executable,wasm,port:8780}
 }catch{return null}
}
const host=await createWorkspaceHost(root,{appStoreRoot,workspaceRoot,roomRuntime:await packagedRoomRuntime()});
try{
 for await(const line of boundedLines(process.stdin)){
  try{
   const r=await host.perform(JSON.parse(line));
   // A confirmation token must never accompany truncated review text. Match
   // the native confirmation pane's bound and the complete IPC frame bound.
   const reviewing=r.reviewTicket!==undefined||r.reviewDigest!==undefined||r.approvalNonce!==undefined;
   const text=reviewing?r.text:r.text.slice(0,12000);
   const wire=JSON.stringify({...r,text});
   if((reviewing&&Buffer.byteLength(text)>REVIEW_LIMIT)||Buffer.byteLength(wire)+1>RESPONSE_LIMIT)throw Error("Complete workspace response exceeds native review bound; no approval offered. Narrow the request.");
   console.log(wire)
  }
  catch(e){console.log(JSON.stringify({ok:false,text:String(e.message).slice(0,500),count:0}))}
 }
}finally{await host.close()}
