import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,writeFile,readFile,lstat,symlink,chmod,rm,realpath} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import {createMediaStore,signedBytes} from "./store.mjs";
import {createLocalOfferController} from "./offer-file.mjs";
async function fixture(t){
 const root=await realpath(await mkdtemp(join(tmpdir(),"paradise-offer-")));

 const bytes=Buffer.alloc(4096);bytes.write("ftyp",4);
 const {publicKey,privateKey}=generateKeyPairSync("ed25519");
 const d={version:1,postId:"b".repeat(64),author:publicKey.export({format:"der",type:"spki"}).subarray(-32).toString("hex"),
 sha256:createHash("sha256").update(bytes).digest("hex"),mime:"video/mp4",bytes:bytes.length,rights:"owner-authorized"};
 const descriptor={...d,signature:sign(null,signedBytes(d),privateKey).toString("hex")};
 const original=join(root,"original");await writeFile(original,bytes);
 const source=await createMediaStore(join(root,"source")),destination=await createMediaStore(join(root,"destination"));
 await source.importOwned({source:original,descriptor,approved:true,rightsConfirmed:true});
 const dir=join(root,"exchange"),sender=await createLocalOfferController({root:dir,source}),receiver=await createLocalOfferController({root:dir,destination});
 t.after(async()=>{try{await sender.close();await receiver.close()}finally{await rm(root,{recursive:true,force:true})}});
 return {root,dir,original,bytes,descriptor,source,destination,sender,receiver,consent:{approvedSignature:descriptor.signature,rightsConfirmed:true}};
}
test("owner-only handoff, exact consent, independent stores, replay and cache removal",async t=>{
 const f=await fixture(t);
 await assert.rejects(f.sender.start({descriptor:f.descriptor}),/consent/);
 const offer=await f.sender.start({descriptor:f.descriptor,...f.consent});
 assert.deepEqual(Object.keys(offer).sort(),["descriptor","expiresAt","id"]);
 const path=join(f.dir,offer.id+".offer");
 assert.equal((await lstat(path)).mode&0o777,0o600);
 assert.deepEqual(await f.receiver.inspect(offer.id),offer);
 await assert.rejects(f.receiver.accept({id:offer.id}),/consent/);
 await assert.rejects(f.receiver.accept({id:offer.id,...f.consent,approvedSignature:"0".repeat(128)}),/consent/);
 const receipt=await f.receiver.accept({id:offer.id,...f.consent});
 assert.equal(receipt.sha256,f.descriptor.sha256);assert.deepEqual(await f.destination.readPreview(f.descriptor,{approved:true}),f.bytes);
 await assert.rejects(f.receiver.accept({id:offer.id,...f.consent}));
 await f.sender.stop(offer.id);
 await assert.rejects(lstat(path),{code:"ENOENT"});
 await f.destination.remove(f.descriptor.sha256,{approved:true});assert.deepEqual(await readFile(f.original),f.bytes);
 assert.deepEqual(await f.source.readPreview(f.descriptor,{approved:true}),f.bytes);
});
test("unsafe roots, symlinks, mode, expired metadata and stop fail closed",async t=>{
 const f=await fixture(t);
 const unsafe=join(f.root,"unsafe");await mkdir(unsafe,{mode:0o755});
 await assert.rejects(createLocalOfferController({root:unsafe}),/private/);
 const link=join(f.root,"link");await symlink(f.dir,link);await assert.rejects(createLocalOfferController({root:link}),/private/);
 const offer=await f.sender.start({descriptor:f.descriptor,...f.consent});
 const path=join(f.dir,offer.id+".offer");
 await chmod(path,0o644);await assert.rejects(f.receiver.inspect(offer.id));
 await chmod(path,0o600);
 const record=JSON.parse(await readFile(path,"utf8"));record.expiresAt=Date.now()-1;await writeFile(path,JSON.stringify(record));
 await assert.rejects(f.receiver.inspect(offer.id));await assert.rejects(f.receiver.accept({id:offer.id,...f.consent}));
 await f.sender.stop(offer.id);
 const id="a".repeat(32);await symlink(f.original,join(f.dir,id+".offer"));
 await assert.rejects(f.receiver.inspect(id));await assert.rejects(f.receiver.inspect("../original"));
 assert.deepEqual(await readFile(f.original),f.bytes);
});
