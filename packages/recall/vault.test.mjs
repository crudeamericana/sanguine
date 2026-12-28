import test from "node:test";import assert from "node:assert/strict";import fs from "node:fs";import os from "node:os";import path from "node:path";
import {RecallVault} from "./vault.mjs";
const PASS="synthetic local passphrase not used anywhere";
const dir=()=>fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"recall-test-")));
test("default pause, explicit selected reference, encrypted reopen, transfer and deletion",()=>{
 const d=dir();try{
  let v=new RecallVault(d,PASS);assert.equal(v.paused,true);
  assert.throws(()=>v.addSelected({label:"ref",text:"synthetic private string"},{approved:true}),/denied/);
  v.setPaused(false,{approved:true});
  assert.throws(()=>v.addSelected({label:"ref",text:"synthetic private string"}),/denied/);
  const id=v.addSelected({label:"Reference",text:"synthetic private string",url:"https://example.invalid/item"},{approved:true});
  assert.throws(()=>v.prepareTransfer([id]),/denied/);
  assert.equal(v.prepareTransfer([id],{approved:true})[0].text,"synthetic private string");
  assert.equal(v.search("private").length,1);
  v.setPaused(true,{approved:true});v.close();
  const p=path.join(d,"recall.v1.enc");const bytes=fs.readFileSync(p,"utf8");
  assert.ok(!bytes.includes("synthetic private string")&&!bytes.includes("example.invalid"));
  assert.equal(fs.statSync(p).mode&0o777,0o600);
  assert.throws(()=>new RecallVault(d,"wrong passphrase long enough"),/locked/);
  v=new RecallVault(d,PASS);assert.equal(v.paused,true);assert.equal(v.search("private")[0].id,id);
  assert.throws(()=>v.remove(id),/denied/);v.remove(id,{approved:true});v.close();
  v=new RecallVault(d,PASS);assert.deepEqual(v.search("private"),[]);v.close();
 }finally{fs.rmSync(d,{recursive:true,force:true})}
});
test("tamper rejected and conflicting open writer cannot overwrite",()=>{
 const d=dir();try{
  const a=new RecallVault(d,PASS);a.setPaused(false,{approved:true});const b=new RecallVault(d,PASS);
  a.addSelected({label:"new",text:"one"},{approved:true});
  assert.throws(()=>b.addSelected({label:"stale",text:"two"},{approved:true}),/changed/);
  a.close();b.close();
  const p=path.join(d,"recall.v1.enc"),o=JSON.parse(fs.readFileSync(p,"utf8"));
  const data=Buffer.from(o.data,"base64");data[0]^=1;o.data=data.toString("base64");fs.writeFileSync(p,JSON.stringify(o));
  assert.throws(()=>new RecallVault(d,PASS),/damaged/);
 }finally{fs.rmSync(d,{recursive:true,force:true})}
});
test("refuse nonprivate directory, unapproved capture, unsafe URL and unknown transfer",()=>{
 const d=dir();try{
  fs.chmodSync(d,0o755);assert.throws(()=>new RecallVault(d,PASS),/owner-only/);fs.chmodSync(d,0o700);
  const v=new RecallVault(d,PASS);assert.throws(()=>v.setPaused(false),/denied/);v.setPaused(false,{approved:true});
  assert.throws(()=>v.addSelected({label:"bad",text:"x",url:"file:///etc/passwd"},{approved:true}),/invalid/);
  assert.throws(()=>v.prepareTransfer(["0".repeat(32)],{approved:true}),/denied/);v.close();
 }finally{fs.rmSync(d,{recursive:true,force:true})}
});
test('stale recall snapshots cannot search or transfer deleted data; hardlinks and replaced root rejected',()=>{
 const d=dir(),other=d+'-old';try{
  const a=new RecallVault(d,PASS);a.setPaused(false,{approved:true});const id=a.addSelected({label:'Private',text:'selected secret'},{approved:true}),b=new RecallVault(d,PASS);
  a.remove(id,{approved:true});assert.throws(()=>b.search('selected'),/changed/);assert.throws(()=>b.prepareTransfer([id],{approved:true}),/changed/);assert.throws(()=>b.paused,/changed/);b.close();
  const f=path.join(d,'recall.v1.enc'),hard=path.join(d,'link');fs.linkSync(f,hard);assert.throws(()=>new RecallVault(d,PASS),/invalid vault file/);fs.unlinkSync(hard);
  fs.renameSync(d,other);fs.mkdirSync(d,{mode:0o700});assert.throws(()=>a.search('selected'),/directory changed/);a.close()
 }finally{fs.rmSync(d,{recursive:true,force:true});fs.rmSync(other,{recursive:true,force:true})}
});
