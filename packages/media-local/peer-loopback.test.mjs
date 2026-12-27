import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import {spawn} from "node:child_process";
import {createMediaStore,signedBytes} from "./store.mjs";
import {startLoopbackOffer,acceptLoopbackOffer} from "./peer-loopback.mjs";
function makeDescriptor(bytes){
 const {publicKey,privateKey}=generateKeyPairSync("ed25519");
 const d={version:1,postId:"b".repeat(64),author:publicKey.export({format:"der",type:"spki"}).subarray(-32).toString("hex"),sha256:createHash("sha256").update(bytes).digest("hex"),mime:"video/mp4",bytes:bytes.length,rights:"owner-authorized"};
 return {...d,signature:sign(null,signedBytes(d),privateKey).toString("hex")};
}
const childScript=`
import {createMediaStore} from ${JSON.stringify(new URL("./store.mjs",import.meta.url).href)};
import {acceptLoopbackOffer} from ${JSON.stringify(new URL("./peer-loopback.mjs",import.meta.url).href)};
let raw="";for await(const c of process.stdin)raw+=c;
const {root,offer}=JSON.parse(raw);
const destination=await createMediaStore(root);
const receipt=await acceptLoopbackOffer({destination,offer,approvedSignature:offer.descriptor.signature,rightsConfirmed:true});
process.stdout.write(JSON.stringify(receipt));
`;
function childReceiver(root,offer){
 return new Promise((resolve,reject)=>{
  const p=spawn(process.execPath,["--input-type=module","-e",childScript],{stdio:["pipe","pipe","pipe"]});
  let stdout="",stderr="";
  const timer=setTimeout(()=>p.kill(),15000);
  p.stdout.on("data",c=>stdout+=c);
  p.stderr.on("data",c=>stderr+=c);
  p.on("error",e=>{clearTimeout(timer);reject(e)});
  p.on("close",status=>{clearTimeout(timer);if(status!==0)reject(Error("receiver failed "+stderr.slice(0,500)));else try{resolve(JSON.parse(stdout))}catch(e){reject(e)}});
  p.stdin.end(JSON.stringify({root,offer})); // private fixture token never appears on argv/logs
 });
}
test("real loopback transfer to independent process and private store",async t=>{
 const root=await mkdtemp(join(tmpdir(),"paradise-loopback-"));t.after(()=>rm(root,{recursive:true,force:true}));
 const bytes=Buffer.alloc(4096);bytes.write("ftyp",4);bytes.write("original synthetic byte fixture",16);
 const d=makeDescriptor(bytes),sourceFile=join(root,"original");
 await writeFile(sourceFile,bytes);
 const source=await createMediaStore(join(root,"source"));
 await source.importOwned({source:sourceFile,descriptor:d,approved:true,rightsConfirmed:true});
 const options={source,descriptor:d,approvedSignature:d.signature,rightsConfirmed:true};
 await assert.rejects(startLoopbackOffer({...options,rightsConfirmed:false}),/consent/);
 const server=await startLoopbackOffer(options);t.after(()=>server.stop());
 const destRoot=join(root,"destination"),destination=await createMediaStore(destRoot);
 const args={destination,offer:server.offer,approvedSignature:d.signature,rightsConfirmed:true};
 await assert.rejects(acceptLoopbackOffer({...args,rightsConfirmed:false}),/consent/);
 await assert.rejects(acceptLoopbackOffer({...args,offer:{...server.offer,token:"0".repeat(64)}}),/rejected|unavailable|interrupted/);
 assert.equal(server.status(),"offered");
 const receipt=await childReceiver(destRoot,server.offer);
 assert.equal(receipt.sha256,d.sha256);assert.equal(receipt.bytes,bytes.length);
 assert.equal(server.status(),"sent");
 const reopened=await createMediaStore(destRoot);assert.deepEqual(await reopened.readPreview(d,{approved:true}),bytes);
 await assert.rejects(acceptLoopbackOffer(args),/unavailable|rejected|interrupted/);
 await reopened.remove(d.sha256,{approved:true});assert.deepEqual(await readFile(sourceFile),bytes);
 assert.deepEqual(await source.readPreview(d,{approved:true}),bytes);
 const stopped=await startLoopbackOffer(options);assert.equal(stopped.stop(),true);
 await assert.rejects(acceptLoopbackOffer({...args,offer:stopped.offer}),/unavailable|rejected|interrupted/);
 await assert.rejects(reopened.readPreview(d,{approved:true}));
});
test("aborted receiver cannot consume an offer, sourcestream tampering rejected",async t=>{
 const bytes=Buffer.alloc(128);bytes.write("ftyp",4);const d=makeDescriptor(bytes);
 let retains=0;
 const source={readPreview:async()=>Buffer.alloc(128)};
 const destination={receivePeer:async()=>{retains++;return {}}};
 const server=await startLoopbackOffer({source,descriptor:d,approvedSignature:d.signature,rightsConfirmed:true});t.after(()=>server.stop());
 const controller=new AbortController();controller.abort();
 const args={destination,offer:server.offer,approvedSignature:d.signature,rightsConfirmed:true};
 await assert.rejects(acceptLoopbackOffer({...args,signal:controller.signal}),/stopped/);
 assert.equal(server.status(),"offered");
 await assert.rejects(acceptLoopbackOffer(args),/unavailable|interrupted/);
 assert.equal(server.status(),"failed");assert.equal(retains,0);
});
test("actual loopback bytes and replay",async t=>{
 const bytes=Buffer.alloc(4096);bytes.write("ftyp",4);const d=makeDescriptor(bytes);
 const source={readPreview:async()=>bytes};let got;
 const destination={receivePeer:async({bytes})=>{got=bytes;return {bytes:bytes.length}}};
 const server=await startLoopbackOffer({source,descriptor:d,approvedSignature:d.signature,rightsConfirmed:true});t.after(()=>server.stop());
 const args={destination,offer:server.offer,approvedSignature:d.signature,rightsConfirmed:true};
 await assert.rejects(acceptLoopbackOffer({...args,offer:{...server.offer,token:"0".repeat(64)}}),/rejected|unavailable|interrupted/);
 assert.equal(server.status(),"offered");
 await acceptLoopbackOffer(args);assert.deepEqual(got,bytes);assert.equal(server.status(),"sent");
 await assert.rejects(acceptLoopbackOffer(args),/rejected|unavailable|interrupted/);
});
