// Synthetic two-page localhost fixture; invoke only in an isolated network namespace.
import assert from "node:assert/strict";
import http from "node:http";
import {createRequire} from "node:module";
import {openPreview} from "./host.mjs";
const {chromium}=createRequire(import.meta.url)("playwright");
const exec=process.argv[2];if(!exec)throw Error("trusted installed Chromium required");
let writes=0,external=0;
const externalServer=http.createServer((q,r)=>{external++;r.end("forbidden")});
await new Promise(r=>externalServer.listen(0,"127.0.0.1",r));
const foreign="http://127.0.0.1:"+externalServer.address().port;
const server=http.createServer((q,r)=>{
 if(q.method!=="GET")writes++;
 r.setHeader("Content-Type","text/html");
 if(q.url==="/"){r.end('<h1>Paradise fixture</h1><a href="/details">Details</a><a href="'+foreign+'/">External</a><a href="/redirect">Redirect</a><form method="POST"><button>Send</button></form><script>document.cookie="session=synthetic"</script>')}
 else if(q.url==="/details")r.end("<h1>Local details</h1>");
 else if(q.url==="/storage")r.end("<h1>Fresh session</h1><p>"+(q.headers.cookie||"no cookie")+"</p>");
 else if(q.url==="/redirect"){r.statusCode=302;r.setHeader("Location",foreign);r.end()}
 else r.end("not allowed");
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const origin="http://127.0.0.1:"+server.address().port,args={chromium,executablePath:exec,origin,paths:["/","/details","/storage","/redirect"]};
let a,b;
try{
 await assert.rejects(openPreview(args),/permission/);
 a=await openPreview({...args,approved:true});
 await assert.rejects(a.run({kind:"navigate",path:"/"}),/denied/);
 await a.run({kind:"navigate",path:"/"},{approved:true});
 assert.match((await a.run({kind:"read"})).text,/Paradise fixture/);
 await assert.rejects(a.run({kind:"click-link",name:"External"},{approved:true}),/denied/);
 await assert.rejects(a.run({kind:"click-link",name:"Details"}),/denied/);
 await a.run({kind:"click-link",name:"Details"},{approved:true});
 assert.match((await a.run({kind:"read"})).text,/Local details/);
 await a.run({kind:"navigate",path:"/storage"},{approved:true});
 assert.match((await a.run({kind:"read"})).text,/session=synthetic/);
 await assert.rejects(a.run({kind:"submit"},{approved:true}),/unsupported/);
 await assert.rejects(a.run({kind:"navigate",path:"/redirect"},{approved:true}));
 assert.equal(writes,0);assert.equal(external,0);
 await a.close();await assert.rejects(a.run({kind:"read"}),/expired/);
 b=await openPreview({...args,approved:true});
 await b.run({kind:"navigate",path:"/storage"},{approved:true});
 assert.match((await b.run({kind:"read"})).text,/no cookie/);
 console.log("PASS: real Chromium fresh preview profiles; exact origin, explicit actions, forbidden redirect/submit, no cross-profile cookie.");
}finally{await a?.close();await b?.close();await new Promise(r=>server.close(r));await new Promise(r=>externalServer.close(r))}
