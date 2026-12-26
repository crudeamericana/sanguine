// Trusted host-only API. A runtime is injected by packaging, never selected by untrusted input.
import http from "node:http";
import {randomBytes} from "node:crypto";
import {openPreview} from "./host.mjs";
const ID="chromium-preview-v1";
const MAX_AGE=90_000;
export function createBrowserWorkspace({runtime=null}={}){
 // Runtime installation and OS-level loopback isolation are separate prerequisites.
 // This controller does not install, discover, or attest either; callers must supply a reviewed launcher.
 if(runtime&&(
  runtime.id!==ID||!/^([a-f0-9]{64})$/.test(runtime.reviewDigest)||
  typeof runtime.openIsolated!=="function"))throw Error("reviewed browser runtime required");
 const review=runtime?Object.freeze({id:runtime.id,reviewDigest:runtime.reviewDigest}):null;
 let server,session,busy=false,closed=false,timer,expires=0,challenge=null,finished=Promise.resolve(),finish;
 const state=()=>({available:Boolean(review),active:Boolean(session)&&Date.now()<expires,review,
  reason:review?"Local preview only. Fresh profile; no accounts, downloads or public sites.":"Optional reviewed browser runtime not installed."});
 function status(){
  if(closed)throw Error("browser workspace closed");
  if(review&&!session&&!busy)challenge={nonce:randomBytes(16).toString("hex"),deadline:Date.now()+60_000};
  return {...state(),approvalNonce:challenge?.nonce??null};
 }
 async function release(){
  clearTimeout(timer);timer=undefined;expires=0;challenge=null;
  const old=session,fixture=server;session=undefined;server=undefined;
  try{await old?.close()}finally{
   if(fixture){fixture.closeAllConnections?.();await new Promise(r=>fixture.close(()=>r()))}
  }
 }
 async function perform(cmd){
  if(closed||busy)throw Error("browser workspace busy or closed");
  if(!cmd||Array.isArray(cmd)||typeof cmd!=="object"||cmd.approved!==true)throw Error("explicit trusted approval required");
  busy=true;finished=new Promise(r=>{finish=r});
  try{
   if(cmd.kind==="browser-start"){
    if(!review)throw Error("optional browser runtime not installed");
    if(session)throw Error("preview already active");
    const c=challenge;challenge=null;
    if(!c||Date.now()>c.deadline||cmd.approvalNonce!==c.nonce||cmd.reviewDigest!==review.reviewDigest||cmd.runtimeId!==review.id)throw Error("review exact runtime and approve start");
    server=http.createServer((q,r)=>{
     const pages={"/":"<h1>Paradise isolated preview</h1><a href='/details'>Details</a>","/details":"<h1>Local workspace details</h1>"};
     r.setHeader("Cache-Control","no-store");r.setHeader("Content-Type","text/html; charset=utf-8");r.setHeader("Content-Security-Policy","default-src 'none'; base-uri 'none'; form-action 'none'");
     if(q.method!=="GET"||!Object.hasOwn(pages,q.url)){r.statusCode=404;r.end("Not found");return}r.end(pages[q.url]);
    });
    try{
     await new Promise((r,j)=>server.once("error",j).listen(0,"127.0.0.1",r));
     const origin="http://127.0.0.1:"+server.address().port;
     session=await runtime.openIsolated({origin,paths:["/","/details"],approved:true});
     if(!session||typeof session.run!=="function"||typeof session.close!=="function")throw Error("invalid reviewed runtime session");
     await session.run({kind:"navigate",path:"/"},{approved:true});
     expires=Date.now()+MAX_AGE;timer=setTimeout(()=>{release().catch(()=>{})},MAX_AGE);timer.unref?.();
     return {text:(await session.run({kind:"read"})).text};
    }catch(e){await release();throw e}
   }
   if(cmd.kind==="browser-stop"){await release();return {text:"Browser preview stopped."}}
   if(!session||Date.now()>=expires){await release();throw Error("preview not active")}
   if(cmd.kind==="browser-details")await session.run({kind:"click-link",name:"Details"},{approved:true});
   else if(cmd.kind!=="browser-read")throw Error("unsupported browser operation");
   return {text:(await session.run({kind:"read"})).text};
  }finally{busy=false;finish()}
 }
 return Object.freeze({status,perform,async close(){if(closed)return;closed=true;await finished;await release()}})
}
// The proof caller must already be inside a reviewed loopback-only OS isolation boundary.
// Never expose this factory to widgets, agent requests or arbitrary runtime paths.
export function reviewedChromiumFixture({chromium,executablePath,reviewDigest}){
 return Object.freeze({id:ID,reviewDigest,openIsolated:scope=>openPreview({...scope,chromium,executablePath})});
}
