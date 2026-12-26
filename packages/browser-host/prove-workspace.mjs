// Distinct workspace consent proof; run only inside standard loopback-only OS namespace.
// No browser profile access, downloads, external sites or accounts.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {networkInterfaces} from "node:os";
import {createBrowserWorkspace,reviewedChromiumFixture} from "./workspace.mjs";
assert.ok(Object.values(networkInterfaces()).flat().every(i=>i.internal),"loopback-only isolation required");
const executablePath=process.argv[2],reviewDigest=process.argv[3];
assert.ok(executablePath&&reviewDigest,"reviewed runtime and digest required");
const {chromium}=createRequire(import.meta.url)("playwright");
const b=createBrowserWorkspace({runtime:reviewedChromiumFixture({chromium,executablePath,reviewDigest})});
const run=(kind,other={})=>b.perform({kind,approved:true,...other});
const start=()=>{const s=b.status();return run("browser-start",{approvalNonce:s.approvalNonce,runtimeId:s.review.id,reviewDigest:s.review.reviewDigest})};
try{
 await assert.rejects(run("browser-start"),/approve start/);
 assert.match((await start()).text,/Paradise isolated preview/);
 assert.match((await run("browser-details")).text,/Local workspace details/);
 assert.match((await run("browser-read")).text,/Local workspace details/);
 await run("browser-stop");await assert.rejects(run("browser-read"),/not active/);
 assert.match((await start()).text,/Paradise isolated preview/);
 console.log("PASS: reviewed optional isolated Chromium runtime; exact approval, native-host scope, stop/reopen.");
}finally{await b.close()}
