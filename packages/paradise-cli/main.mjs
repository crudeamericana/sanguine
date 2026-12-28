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
export async function runOperator(argv,{root=process.env.PARADISE_HOME,stdin=process.stdin,stdout=process.stdout,stderr=process.stderr,signalSource=process,confirmationTimeoutMs=120000}={}){
 const io={stdout:s=>stdout.write(s),stderr:s=>stderr.write(s)};
 let parsed;try{parsed=parseCLI(argv)}catch{return runCLI(argv,io)}
 if(parsed.kind==="help")return runCLI(argv,io);
 if(!Number.isInteger(confirmationTimeoutMs)||confirmationTimeoutMs<1||confirmationTimeoutMs>120000){stderr.write("Invalid local confirmation timeout.\n");return 1}
 let host,rl,code=1,signalCode;
 const controller=new AbortController();
 function stop(status){if(signalCode===undefined)signalCode=status;controller.abort()}
 const interrupt=()=>stop(130),terminate=()=>stop(143),inputClosed=()=>stop(3);
 signalSource.on("SIGINT",interrupt);signalSource.on("SIGTERM",terminate);
 try{
  host=await openOperatorHost(root);
  const guarded={perform:m=>{
   if(controller.signal.aborted)throw Error("Local operator stopped");
   return host.perform(m);
  }};
  const confirm=async prompt=>{
   if(!stdin.isTTY||!stdout.isTTY)throw Error("Interactive terminal approval required");
   if(controller.signal.aborted)return "";
   if(!rl){
    rl=createInterface({input:stdin,output:stdout,terminal:true});
    rl.on("SIGINT",interrupt);rl.on("close",inputClosed);
   }
   // Exact digest must be typed; no automatic yes or piped approvals.
   // Ctrl-C, EOF, process signals and timeout all abandon pending consent.
   const timeout=new AbortController(),timer=setTimeout(()=>timeout.abort(),confirmationTimeoutMs);
   try{
    const value=await rl.question(prompt,{signal:AbortSignal.any([controller.signal,timeout.signal])});
    return controller.signal.aborted||timeout.signal.aborted?"":value;
   }catch{return ""}
   finally{clearTimeout(timer)}
  };
  if(!controller.signal.aborted)code=await runCLI(argv,{host:guarded,...io,confirm});
 }catch{
  if(!controller.signal.aborted)stderr.write("Paradise CLI unavailable: check the private workspace or close Tools before retrying.\n");
 }finally{
  if(rl){rl.removeListener("SIGINT",interrupt);rl.removeListener("close",inputClosed);rl.close();}
  // Keep process signal handlers attached until the canonical lease is closed.
  // A signal during an already-committed operation cannot undo that operation.
  try{if(host)await host.close()}catch{stderr.write("Paradise CLI could not finish workspace cleanup. Inspect the local lease before retrying.\n");code=1;signalCode=undefined}
  finally{signalSource.removeListener("SIGINT",interrupt);signalSource.removeListener("SIGTERM",terminate)}
 }
 return signalCode??code;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{process.exitCode=await runOperator(process.argv.slice(2));}catch{process.exitCode=1}
}
