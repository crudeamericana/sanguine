// Optional, installed-provider ACP presets. This is not an entitlement or raw-model API.
// Trusted local host must supply reviewed runtime isolation and launch capability.
// No credential reads, discovery, installation, login, shell, or external calls here.
import {createHash} from "node:crypto";
import {lstatSync, realpathSync, openSync, closeSync, fstatSync, readSync, constants} from "node:fs";
import {basename, dirname, normalize, isAbsolute} from "node:path";
import {acpAdapter} from "./acp.mjs";

const presets = Object.freeze({
  antigravity: Object.freeze({label:"Google Antigravity",binary:"agy",args:Object.freeze(["acp","--process-per-session","--sandbox"]),officialUrl:"https://antigravity.google/docs/ide/extensions/acp/"}),
  grok: Object.freeze({label:"Grok Build",binary:"grok",args:Object.freeze(["--no-auto-update","agent","stdio"]),officialUrl:"https://docs.grok.com/build/cli/headless-scripting"})
});
export function providerACPOptions() {
  return Object.entries(presets).map(([id,p])=>({id,label:p.label,binary:p.binary,officialUrl:p.officialUrl,auth:"provider-managed",kind:"installed-agent",status:"requires-reviewed-runtime",metering:"provider controls plan, model and overages"}));
}
function digest(value) {return createHash("sha256").update(JSON.stringify(value)).digest("hex")}
function selectedPath(p) {
  if(typeof p!=="string"||!isAbsolute(p)||normalize(p)!==p||p.includes("\\")||/[\x00-\x1f]/.test(p)||p.length>4096||realpathSync(p)!==p)throw new Error("canonical selected path required");
  return p;
}
function inspectPath(p,uid,kind) {
  selectedPath(p);
  const st=lstatSync(p);
  const owned=st.uid===uid||st.uid===0;
  if(!owned||st.isSymbolicLink()||(st.mode&0o022)!==0)throw new Error("unsafe owner or permissions");
  if(kind==="binary"&&(!st.isFile()||!(st.mode&0o111)||(st.mode&0o6000)||st.nlink!==1||st.size<1||st.size>1024*1024*1024))throw new Error("unsafe executable");
  if(kind!=="binary"&&(!st.isDirectory()||st.uid!==uid||(kind==="cwd"&&(st.mode&0o077)!==0)))throw new Error("private selected directory required");
  for(let q=dirname(p);;q=dirname(q)){
    const s=lstatSync(q);
    if(!s.isDirectory()||(s.uid!==uid&&s.uid!==0)||((s.mode&0o022)!==0 && !(s.uid===0&&(s.mode&0o1000)!==0)))throw new Error("unsafe path ancestor");
    if(q===dirname(q))break;
  }
  return {dev:st.dev,ino:st.ino,uid:st.uid,mode:st.mode,size:st.size,ctime:st.ctimeMs,mtime:st.mtimeMs};
}
function binaryHash(p,expected){
  const fd=openSync(p,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{
    const stamp=s=>({dev:s.dev,ino:s.ino,uid:s.uid,mode:s.mode,size:s.size,ctime:s.ctimeMs,mtime:s.mtimeMs});
    if(digest(stamp(fstatSync(fd)))!==digest(expected))throw new Error("executable changed");
    const h=createHash("sha256"),b=Buffer.alloc(1024*1024);let size=0,n;
    while((n=readSync(fd,b,0,b.length,null))!==0){size+=n;if(size>expected.size)throw new Error("executable changed");h.update(b.subarray(0,n))}
    if(size!==expected.size||digest(stamp(fstatSync(fd)))!==digest(expected))throw new Error("executable changed");
    return h.digest("hex");
  }finally{closeSync(fd)}
}
export function prepareProviderACP({provider,executable,cwd,home,alreadyAuthenticated=false}, {runtimeReviewed=false,spawnProcess,now=Date.now}={}) {
  const p=Object.hasOwn(presets,provider)?presets[provider]:null;
  if(alreadyAuthenticated!==true)throw new Error("sign in through the official provider first");
  if(!p||typeof process.getuid!=="function"||process.getuid()===0)throw new Error("unsupported provider or host user");
  if(basename(executable)!==p.binary)throw new Error("select the official executable");
  const uid=process.getuid(),token=()=> {
    const binary=inspectPath(executable,uid,"binary"),dir=inspectPath(cwd,uid,"cwd"),homeDir=inspectPath(home,uid,"home");
    if(cwd===home||cwd===dirname(executable)||executable.startsWith(cwd+"/"))throw new Error("dedicated private workspace required");
    return {binary,dir,home:{dev:homeDir.dev,ino:homeDir.ino,uid:homeDir.uid,mode:homeDir.mode},sha256:binaryHash(executable,binary)};
  };
  const initial=token(), expiresAt=now()+120_000;
  const review=Object.freeze({provider,executable,cwd,home,args:[...p.args],sha256:initial.sha256,expiresAt,access:"Provider agent can use its own configuration, account and tools; not a raw model proxy.",metering:"Provider account may charge usage; approve provider plan and overages separately.",approvalDigest:digest([provider,executable,cwd,home,p.args,initial,expiresAt])});
  Object.freeze(review.args);
  let consumed=false;
  return {review,launch({approved,approvalDigest}={}){
    if(consumed||approved!==true||approvalDigest!==review.approvalDigest||now()>expiresAt)throw new Error("exact fresh launch approval required");
    consumed=true;
    if(runtimeReviewed!==true||typeof spawnProcess!=="function")throw new Error("reviewed provider runtime isolation unavailable");
    if(digest(token())!==digest(initial))throw new Error("selected executable or directory changed");
    // HOME is necessary for provider-managed credentials; no inherited API keys or runtime injection.
    // Host's spawn capability must enforce isolation, actual provider config/overage review and
    // owned-process-tree teardown. Private cwd and controlled ACP requests are not an OS sandbox.
    const env={HOME:home,PATH:"/usr/bin:/bin:/usr/sbin:/sbin",LANG:"en_US.UTF-8"};
    const child=spawnProcess(executable,[...p.args],{cwd,env,shell:false,stdio:["pipe","pipe","ignore"],detached:false});
    let stopped=false,busy=false;
    function close(){
      if(stopped)return;stopped=true;
      child.stdin?.destroy();child.stdout?.destroy();
      if(child.exitCode==null)child.kill("SIGTERM");
    }
    if(!child.stdin||!child.stdout){close();throw new Error("private ACP streams unavailable")}
    child.on("error",close);child.on("exit",close);
    const adapter=acpAdapter({input:child.stdout,output:child.stdin,cwd,allowAdvertisedAuth:true});
    return {close,async turn(request){
      if(stopped||busy)throw new Error("provider ACP unavailable or busy");
      const prompt=request?.prompt;
      if(typeof prompt!=="string"||!prompt.trim()||Buffer.byteLength(prompt)>8192||request.toolResult)throw new Error("bounded text prompt required");
      busy=true;
      try{return await adapter.turn({prompt})}catch{close();throw new Error("provider ACP failed; check official sign-in and compatibility")}finally{busy=false}
    }};
  }};
}
