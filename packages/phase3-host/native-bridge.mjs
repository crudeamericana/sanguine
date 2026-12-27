// Fixed child of the trusted native panel; no dynamic provider or browser runtime discovery.
import readline from "node:readline";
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
  const manifest=JSON.parse(await readFile(join(base,"runtime.json"),"utf8"));
  if(Object.keys(manifest).sort().join(",")!=="executableSha256,wasmSha256")return null;
  for(const [p,d] of [[executable,manifest.executableSha256],[wasm,manifest.wasmSha256]]){
   const s=await lstat(p);if(!s.isFile()||s.isSymbolicLink()||(s.mode&0o022)!==0||s.size<1||s.size>256*1024*1024||await realpath(p)!==p||!(/^[a-f0-9]{64}$/.test(d))||createHash("sha256").update(await readFile(p)).digest("hex")!==d)return null
  }
  const dir=join(root,"rooms");try{await mkdir(dir,{mode:0o700})}catch(e){if(e.code!=="EEXIST")throw e}
  return {root:dir,executable,wasm,port:8780}
 }catch{return null}
}
const host=await createWorkspaceHost(root,{appStoreRoot,workspaceRoot,roomRuntime:await packagedRoomRuntime()});
try{
 for await(const line of readline.createInterface({input:process.stdin,crlfDelay:Infinity})){
  if(Buffer.byteLength(line)>12000)break;
  try{const r=await host.perform(JSON.parse(line));console.log(JSON.stringify({...r,text:r.text.slice(0,12000)}))}
  catch(e){console.log(JSON.stringify({ok:false,text:String(e.message).slice(0,500),count:0}))}
 }
}finally{await host.close()}
