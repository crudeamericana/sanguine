import test from "node:test";import assert from "node:assert/strict";import fs from "node:fs";import os from "node:os";import path from "node:path";
import {CodingWorkspace} from "../coding-workspace/workspace.mjs";import {GlobalCleanup,FIXTURE_DUPLICATE} from "./cleanup.mjs";
function setup(text,verify){const d=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"cleanup-proof-")));fs.writeFileSync(path.join(d,"main.blood"),text);fs.writeFileSync(path.join(d,"package.blood"),"package");return {d,w:new CodingWorkspace(d,verify)}}
test("one global audit, scoped read-only verification, separate apply and exact undo",async()=>{
 const original="source"+FIXTURE_DUPLICATE,a=setup(original,async({source})=>source==="source"),b=setup("clean project",async()=>{throw new Error("no verifier needed")});
 try{
  const c=new GlobalCleanup([{id:"one",workspace:a.w},{id:"two",workspace:b.w}]);
  await assert.rejects(c.audit(),/denied/);
  const report=await c.audit({approved:true});assert.equal(report.length,2);
  assert.equal(report[0].state,"verified");assert.equal(report[0].savedBytes,Buffer.byteLength(FIXTURE_DUPLICATE));assert.equal(report[1].state,"no-known-safe-change");
  assert.equal(a.w.source(),original);assert.equal(b.w.source(),"clean project");
  assert.throws(()=>c.apply("one",report[0].digest),/denied/);c.apply("one",report[0].digest,{approved:true});
  assert.equal(a.w.source(),"source");assert.equal(b.w.source(),"clean project");
  c.undo("one",{approved:true});assert.equal(a.w.source(),original);
 }finally{for(const p of [a,b])fs.rmSync(p.d,{recursive:true,force:true})}
});
test("failed proposal rejected; verified stale change never overwrites user edit",async()=>{
 const original="source"+FIXTURE_DUPLICATE,a=setup(original,async()=>false),b=setup(original,async()=>true);
 try{
  const c=new GlobalCleanup([{id:"failed",workspace:a.w},{id:"stale",workspace:b.w}]);
  const r=await c.audit({approved:true});assert.equal(r[0].state,"rejected");assert.throws(()=>c.apply("failed",r[0].digest,{approved:true}),/denied/);
  fs.writeFileSync(path.join(b.d,"main.blood"),"user changed concurrently");
  assert.throws(()=>c.apply("stale",r[1].digest,{approved:true}),/changed/);
  assert.equal(b.w.source(),"user changed concurrently");assert.equal(a.w.source(),original);
 }finally{for(const p of [a,b])fs.rmSync(p.d,{recursive:true,force:true})}
});
