import assert from "node:assert/strict";
import {test} from "node:test";
import {createBrowserWorkspace} from "./workspace.mjs";
const digest="a".repeat(64);
function fixture(){
 let opened=0,stopped=0,origins=[],scope;
 const runtime={id:"chromium-preview-v1",reviewDigest:digest,async openIsolated(s){
  opened++;scope=s;origins.push(s.origin);let path,ended=false;
  return {async run(a){assert.equal(ended,false);if(a.kind==="navigate")path=a.path;else if(a.kind==="click-link"){assert.equal(a.name,"Details");path="/details"}else if(a.kind==="read"){const r=await fetch(s.origin+path);assert.equal(r.status,200);assert.match(r.headers.get("content-security-policy"),/default-src 'none'/);return {text:await r.text()}}},async close(){ended=true;stopped++}}
 }};
 return {runtime,counts:()=>({opened,stopped,origins,scope})}
}
const approval=s=>({kind:"browser-start",approved:true,runtimeId:s.review.id,reviewDigest:s.review.reviewDigest,approvalNonce:s.approvalNonce});
test("uninstalled runtime fails closed; no discovery",async()=>{
 const b=createBrowserWorkspace();assert.equal(b.status().available,false);
 await assert.rejects(b.perform({kind:"browser-start",approved:true}),/not installed/);await b.close();
});
test("exact review consent, real local fixture, fresh stop and reopen",async()=>{
 const f=fixture(),b=createBrowserWorkspace({runtime:f.runtime});
 try {
  const s=b.status(),a=approval(s);
  await assert.rejects(b.perform({...a,approved:false}),/approval/);
  await assert.rejects(b.perform({...a,reviewDigest:"b".repeat(64)}),/approve/);
  assert.equal(f.counts().opened,0);
  await assert.rejects(b.perform(a),/approve/);
  assert.match((await b.perform(approval(b.status()))).text,/Paradise isolated preview/);
  assert.equal(b.status().active,true);
  await assert.rejects(b.perform({kind:"navigate",path:"/other",approved:true}),/unsupported/);
  assert.match((await b.perform({kind:"browser-details",approved:true})).text,/Local workspace details/);
  await b.perform({kind:"browser-stop",approved:true});
  assert.equal(b.status().active,false);assert.equal(f.counts().stopped,1);
  await assert.rejects(b.perform({kind:"browser-read",approved:true}),/not active/);
  await b.perform(approval(b.status()));assert.equal(f.counts().opened,2);
 }finally{await b.close()}
 assert.equal(f.counts().stopped,2)
});
test("runtime identity validation; failed launch closes",async()=>{
 assert.throws(()=>createBrowserWorkspace({runtime:{id:"arbitrary"}}),/reviewed/);
 const b=createBrowserWorkspace({runtime:{id:"chromium-preview-v1",reviewDigest:digest,async openIsolated(){throw Error("fixture failed")}}});
 await assert.rejects(b.perform(approval(b.status())),/fixture failed/);
 assert.equal(b.status().active,false);await b.close();
});
