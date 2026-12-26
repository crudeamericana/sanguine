import test from "node:test";import assert from "node:assert/strict";import fs from "node:fs";import os from "node:os";import path from "node:path";
import {CodingWorkspace} from "./workspace.mjs";
function setup(){const d=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"code-proof-")));fs.writeFileSync(path.join(d,"main.blood"),"original");fs.writeFileSync(path.join(d,"package.blood"),"package");return d}
test("isolated verify, exact approval, apply and undo",async()=>{const d=setup();try{
 const w=new CodingWorkspace(d,async({stage})=>{assert.notEqual(stage,d);assert.equal(fs.readFileSync(path.join(stage,"main.blood"),"utf8"),"new");assert.equal(w.source(),"original");return true});
 assert.throws(()=>w.proposal({name:"../outside",source:"new"},{approved:true}),/denied/);
 const p=w.proposal({name:"main.blood",source:"new"},{approved:true});
 assert.throws(()=>w.apply(p.digest,{approved:true}),/denied/);
 assert.equal((await w.verify({approved:true})).passed,true);
 assert.throws(()=>w.apply("wrong",{approved:true}),/denied/);
 assert.equal(w.apply(p.digest,{approved:true}),"new");
 const reopened=new CodingWorkspace(d,async()=>false);assert.throws(()=>reopened.undo(),/denied/);assert.equal(reopened.undo({approved:true}),"original");
 }finally{fs.rmSync(d,{recursive:true,force:true})}});
test("failed verify and concurrent edit preserve source",async()=>{const d=setup();try{
 const w=new CodingWorkspace(d,async()=>false);const p=w.proposal({name:"main.blood",source:"bad"},{approved:true});assert.equal((await w.verify({approved:true})).passed,false);assert.throws(()=>w.apply(p.digest,{approved:true}),/denied/);
 const v=new CodingWorkspace(d,async()=>true);const q=v.proposal({name:"main.blood",source:"new"},{approved:true});await v.verify({approved:true});
 fs.writeFileSync(path.join(d,"main.blood"),"concurrent");assert.throws(()=>v.apply(q.digest,{approved:true}),/changed/);assert.equal(v.source(),"concurrent");
 }finally{fs.rmSync(d,{recursive:true,force:true})}});
test("cancellation and unapproved source remain unchanged",()=>{const d=setup();try{const w=new CodingWorkspace(d,async()=>true);assert.throws(()=>w.proposal({name:"main.blood",source:"new"}),/denied/);w.proposal({name:"main.blood",source:"new"},{approved:true});w.cancel();assert.throws(()=>w.preview(),/no proposal/);assert.equal(w.source(),"original")}finally{fs.rmSync(d,{recursive:true,force:true})}});
