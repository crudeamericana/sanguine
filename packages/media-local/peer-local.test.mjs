import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import {createMediaStore,signedBytes} from "./store.mjs";
import {createLocalOffer} from "./peer-local.mjs";
const descriptor=bytes=>{
 const {publicKey,privateKey}=generateKeyPairSync("ed25519");
 const d={version:1,postId:"a".repeat(64),author:publicKey.export({format:"der",type:"spki"}).subarray(-32).toString("hex"),sha256:createHash("sha256").update(bytes).digest("hex"),mime:"video/mp4",bytes:bytes.length,rights:"owner-authorized"};
 return {...d,signature:sign(null,signedBytes(d),privateKey).toString("hex")};
};
test("two private peer stores: one exact consented transfer, retained restart, explicit cache deletion",async t=>{
 const root=await mkdtemp(join(tmpdir(),"paradise-peer-"));t.after(()=>rm(root,{recursive:true,force:true}));
 // Synthetic byte fixture tests transfer only, not media decoding.
 const bytes=Buffer.alloc(1024);bytes.write("ftyp",4);bytes.write("original fixture",16);const d=descriptor(bytes);
 const file=join(root,"original");await writeFile(file,bytes);
 const source=await createMediaStore(join(root,"source")),destination=await createMediaStore(join(root,"destination"));
 await source.importOwned({source:file,descriptor:d,approved:true,rightsConfirmed:true});
 const options={source,destination,descriptor:d,approvedSignature:d.signature,rightsConfirmed:true};
 assert.throws(()=>createLocalOffer({...options,rightsConfirmed:false}),/sender consent/);
 const offer=createLocalOffer(options),accept={approvedSignature:d.signature,rightsConfirmed:true};
 await assert.rejects(offer.accept({approvedSignature:"bad",rightsConfirmed:true}),/receiver consent/);
 assert.equal(offer.status(),"offered");
 const receipt=await offer.accept(accept);assert.equal(receipt.sha256,d.sha256);assert.equal(offer.status(),"completed");assert.equal(offer.stop(),false);
 await assert.rejects(offer.accept(accept),/no longer/);
 const reopened=await createMediaStore(join(root,"destination"));assert.deepEqual(await reopened.readPreview(d,{approved:true}),bytes);
 await reopened.remove(d.sha256,{approved:true});assert.deepEqual(await source.readPreview(d,{approved:true}),bytes);assert.deepEqual(await readFile(file),bytes);
 await assert.rejects(reopened.readPreview(d,{approved:true}));
 const stopped=createLocalOffer(options);assert.equal(stopped.stop(),true);await assert.rejects(stopped.accept(accept),/no longer/);
 await assert.rejects(reopened.readPreview(d,{approved:true}));
 await assert.rejects(reopened.receivePeer({bytes,descriptor:d,approvedSignature:"bad",rightsConfirmed:true}),/consent/);
 await assert.rejects(reopened.receivePeer({bytes:Buffer.alloc(1024),descriptor:d,...accept}),/mismatch/);
 await assert.rejects(reopened.receivePeer({bytes:Buffer.alloc(1025),descriptor:d,...accept}),/length/);
});
test("stop during pending read prevents retention and integrity rejects altered transport bytes",async()=>{
 const bytes=Buffer.alloc(128);bytes.write("ftyp",4);const d=descriptor(bytes);
 let resume,retains=0;
 const source={readPreview:()=>new Promise(r=>{resume=r})};
 const destination={receivePeer:async()=>{retains++;return {}}};
 const options={source,destination,descriptor:d,approvedSignature:d.signature,rightsConfirmed:true};
 const accept={approvedSignature:d.signature,rightsConfirmed:true},offer=createLocalOffer(options);
 const pending=offer.accept(accept);assert.equal(offer.status(),"reading");assert.equal(offer.stop(),true);
 resume(bytes);await assert.rejects(pending,/stopped/);assert.equal(retains,0);
 const corrupted=createLocalOffer({...options,source:{readPreview:async()=>Buffer.alloc(128)}});
 await assert.rejects(corrupted.accept(accept),/integrity/);assert.equal(corrupted.status(),"failed");assert.equal(retains,0);
});
