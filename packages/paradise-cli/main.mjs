// Local operator CLI. No network, credentials, shell execution, or agent authorization.
import {lstat,realpath} from "node:fs/promises";
import {join,isAbsolute} from "node:path";
import {pathToFileURL} from "node:url";
import {createInterface} from "node:readline/promises";
import {createWorkspaceHost} from "../phase3-host/host.mjs";
import {runCLI,parseCLI} from "./cli.mjs";

export async function openOperatorHost(root){
 if(typeof root!=="string"||!isAbsolute(root)||root.length>4096||await realpath(root)!==root)throw Error("Canonical private Paradise root required");
 const s=await lstat(root);if(!s.isDirectory()||s.isSymbolicLink()||(s.mode&0o077)!==0||s.uid!==process.getuid())throw Error("Owner-only Paradise root required");
 for(const name of ["phase3-tools","app-store","workspace"]){const child=join(root,name);try{const st=await lstat(child);if(!st.isDirectory()||st.isSymbolicLink()||(st.mode&0o077)!==0||st.uid!==process.getuid()||await realpath(child)!==child)throw Error("Owner-only workspace required")}catch(e){if(e.code!=="ENOENT")throw e}}
 return createWorkspaceHost(join(root,"phase3-tools"),{appStoreRoot:join(root,"app-store"),workspaceRoot:join(root,"workspace")});
}
export async function runOperator(argv,{root=process.env.PARADISE_HOME,stdin=process.stdin,stdout=process.stdout,stderr=process.stderr}={}){
 let host,rl;
 try{
  const io={stdout:s=>stdout.write(s),stderr:s=>stderr.write(s)};
  let parsed;try{parsed=parseCLI(argv)}catch{return runCLI(argv,io)}
  if(parsed.kind==="help")return runCLI(argv,io);
  host=await openOperatorHost(root);
  const confirm=async prompt=>{
   if(!stdin.isTTY||!stdout.isTTY)throw Error("Interactive terminal approval required");
   rl??=createInterface({input:stdin,output:stdout,terminal:true});
   // Exact digest must be typed; no automatic yes or piped approvals.
   return rl.question(prompt);
  };
  return await runCLI(argv,{host,...io,confirm});
 }catch{
  stderr.write("Paradise CLI unavailable: check the private workspace or close Tools before retrying.\n");return 1;
 }finally{rl?.close();if(host)await host.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{process.exitCode=await runOperator(process.argv.slice(2));}catch{process.exitCode=1}
}
