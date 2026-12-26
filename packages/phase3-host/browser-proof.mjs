// Real integrated browser host fixture. Run only with a loopback-only OS namespace and reviewed installed Chrome.
import assert from "node:assert/strict";import {createRequire} from "node:module";import {mkdtemp,rm} from "node:fs/promises";import {tmpdir} from "node:os";import {join} from "node:path";
import {createWorkspaceHost} from "./host.mjs";
const exec=process.argv[2];if(!exec)throw Error("trusted installed Chromium required");
const {chromium}=createRequire(import.meta.url)("playwright");
const d=await mkdtemp(join(tmpdir(),"paradise-integrated-browser-"));
const host=await createWorkspaceHost(join(d,"state"),{browserRuntime:{chromium,executablePath:exec}});
const run=kind=>host.perform({kind,approved:true});
try{
 await assert.rejects(host.perform({kind:"browser-start"}),/explicit/);
 assert.match((await run("browser-start")).text,/Paradise isolated preview/);
 assert.match((await run("browser-details")).text,/Local workspace details/);
 assert.match((await run("browser-read")).text,/Local workspace details/);
 await run("browser-stop");await assert.rejects(run("browser-read"),/not active/);
 assert.match((await run("browser-start")).text,/Paradise isolated preview/);
 await run("browser-stop");
 console.log("PASS: integrated workspace host started, read, navigated, stopped and reopened actual isolated Chromium preview.");
}finally{await host.close();await rm(d,{recursive:true,force:true})}
