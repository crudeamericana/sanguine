// Fixed child of the trusted native panel; no dynamic provider or browser runtime discovery.
import readline from "node:readline";
import {createWorkspaceHost} from "./host.mjs";
const root=process.argv[2];if(!root||!root.startsWith("/"))throw Error("trusted local state path required");
const appStoreRoot=process.argv[3];if(!appStoreRoot||!appStoreRoot.startsWith("/"))throw Error("trusted application store path required");
const workspaceRoot=process.argv[4];if(!workspaceRoot||!workspaceRoot.startsWith("/"))throw Error("trusted workspace path required");
const host=await createWorkspaceHost(root,{appStoreRoot,workspaceRoot});
try{
 for await(const line of readline.createInterface({input:process.stdin,crlfDelay:Infinity})){
  if(Buffer.byteLength(line)>12000)break;
  try{const r=await host.perform(JSON.parse(line));console.log(JSON.stringify({...r,text:r.text.slice(0,12000)}))}
  catch(e){console.log(JSON.stringify({ok:false,text:String(e.message).slice(0,500),count:0}))}
 }
}finally{await host.close()}
