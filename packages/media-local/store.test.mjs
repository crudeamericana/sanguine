import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,readFile,symlink,rm,rename,mkdir,realpath} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import {execFileSync} from "node:child_process";
import {createMediaStore,signedBytes} from "./store.mjs";
function descriptor(bytes,mime="video/mp4"){
 const {publicKey,privateKey}=generateKeyPairSync("ed25519");
 const d={version:1,postId:"a".repeat(64),author:publicKey.export({format:"der",type:"spki"}).subarray(-32).toString("hex"),sha256:createHash("sha256").update(bytes).digest("hex"),mime,bytes:bytes.length,rights:"owner-authorized"};
 return {...d,signature:sign(null,signedBytes(d),privateKey).toString("hex")};
}
test("actual original visual-only local video import, exact hash, preview and deletion",async t=>{
 const root=await mkdtemp(join(tmpdir(),"paradise-media-"));t.after(()=>rm(root,{recursive:true,force:true}));
 const source=join(root,"original.mp4"),preview=join(root,"preview.mp4");
 // Original synthetic geometry/color frames, no audio or external source.
 execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","testsrc2=size=160x90:rate=10:duration=1","-an","-c:v","mpeg4","-y",source]);
 const bytes=await readFile(source),d=descriptor(bytes),cache=await createMediaStore(join(root,"private"));
 await assert.rejects(cache.importOwned({source,descriptor:d}),/confirmation/);
 await assert.rejects(cache.importOwned({source,descriptor:{...d,postId:"b".repeat(64)},approved:true,rightsConfirmed:true}),/signature/);
 const saved=await cache.importOwned({source,descriptor:d,approved:true,rightsConfirmed:true});assert.equal(saved.stored,true);
 assert.equal((await cache.importOwned({source,descriptor:d,approved:true,rightsConfirmed:true})).stored,false);
 await assert.rejects(cache.readPreview(d),/permission/);
 const reopened=await createMediaStore(join(root,"private"));
 const exact=await reopened.readPreview(d,{approved:true});assert.deepEqual(exact,bytes);await writeFile(preview,exact);
 const streams=JSON.parse(execFileSync("ffprobe",["-v","error","-show_streams","-of","json",preview],{encoding:"utf8"})).streams;
 assert.equal(streams.length,1);assert.equal(streams[0].codec_type,"video");
 execFileSync("ffmpeg",["-v","error","-i",preview,"-f","null","-"]);
 const link=join(root,"symlink.mp4");await symlink(source,link);
 await assert.rejects(cache.importOwned({source:link,descriptor:d,approved:true,rightsConfirmed:true}));
 await assert.rejects(cache.remove(d.sha256),/denied/);await cache.remove(d.sha256,{approved:true});
 await assert.rejects(cache.readPreview(d,{approved:true}));
 assert.deepEqual(await readFile(source),bytes);
});
test("reject malformed MIME, size and invalid cache paths",async t=>{
 const root=await mkdtemp(join(tmpdir(),"paradise-media-"));t.after(()=>rm(root,{recursive:true,force:true}));
 const source=join(root,"fake"),bytes=Buffer.from("not video"),d=descriptor(bytes),cache=await createMediaStore(join(root,"private"));
 await writeFile(source,bytes);
 await assert.rejects(cache.importOwned({source,descriptor:d,approved:true,rightsConfirmed:true}),/mismatch/);
 await assert.rejects(cache.remove("../outside",{approved:true}),/identifier/);
 assert.throws(()=>signedBytes({...d,bytes:33*1024*1024}),/invalid/);
});

test("hard total store byte cap and exact eviction",async t=>{
 const root=await mkdtemp(join(tmpdir(),"paradise-media-quota-"));t.after(()=>rm(root,{recursive:true,force:true}));
 const cache=await createMediaStore(join(root,"private")),source=join(root,"fixture"),ids=[];
 // Synthetic byte fixture for quota only, not a playable video.
 const bytes=Buffer.alloc(32*1024*1024);bytes.write("ftyp",4);
 for(let n=0;n<5;n++){
  bytes[12]=n;await writeFile(source,bytes);const d=descriptor(bytes);
  if(n<4){await cache.importOwned({source,descriptor:d,approved:true,rightsConfirmed:true});ids.push(d.sha256)}
  else{await assert.rejects(cache.importOwned({source,descriptor:d,approved:true,rightsConfirmed:true}),/quota/);await cache.remove(ids[0],{approved:true});assert.equal((await cache.importOwned({source,descriptor:d,approved:true,rightsConfirmed:true})).stored,true)}
 }
});

test("a second store instance cannot overlap the same private store mutation",async t=>{
 const root=await mkdtemp(join(tmpdir(),"paradise-media-lock-"));t.after(()=>rm(root,{recursive:true,force:true}));
 const source=join(root,"fixture"),bytes=Buffer.alloc(1024);bytes.write("ftyp",4);await writeFile(source,bytes);
 const d=descriptor(bytes),a=await createMediaStore(join(root,"private")),b=await createMediaStore(join(root,"private"));
 const args={source,descriptor:d,approved:true,rightsConfirmed:true},results=await Promise.allSettled([a.importOwned(args),b.importOwned(args)]);
 assert.equal(results.filter(r=>r.status==="fulfilled").length,1);assert.equal(results.filter(r=>r.status==="rejected").length,1);
 assert.deepEqual(await b.readPreview(d,{approved:true}),bytes);
});

test("imports pin the verified descriptor and reject externally swapped private cache roots",async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),"paradise-media-boundary-")));t.after(()=>rm(root,{recursive:true,force:true}));
 const source=join(root,"fixture"),bytes=Buffer.alloc(1024);bytes.write("ftyp",4);await writeFile(source,bytes);const d=descriptor(bytes),target=join(root,"private"),cache=await createMediaStore(target);
 const pinned={...d},attempt=cache.importOwned({source,descriptor:pinned,approved:true,rightsConfirmed:true});pinned.sha256="b".repeat(64);assert.equal((await attempt).sha256,d.sha256);
 const view={...d},preview=cache.readPreview(view,{approved:true});view.sha256="b".repeat(64);assert.deepEqual(await preview,bytes);
 await rename(target,join(root,"original-private"));await mkdir(target,{mode:0o700});await writeFile(join(target,d.sha256),bytes,{mode:0o600});
 await assert.rejects(cache.readPreview(d,{approved:true}),/root changed/);await assert.rejects(cache.remove(d.sha256,{approved:true}),/root changed/);assert.deepEqual(await readFile(join(target,d.sha256)),bytes);
});
