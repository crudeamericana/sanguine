import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync} from "node:crypto";
import {canonical,makePackage,inspectPackage,sha256,renderWidget} from "../app-framework/protocol.mjs";
import {createCommunityControls,inspectBundle} from "./controls.mjs";
import {exportPublication,remixDeclaration} from "./publication.mjs";
function pair(){const {publicKey,privateKey}=generateKeyPairSync("ed25519");return {privateKey,author:publicKey.export({format:"der",type:"spki"}).subarray(-32).toString("hex")}}
const licenseText="Synthetic MIT notice, test only",attribution="Synthetic original author";
const resources=["task-count"],blocks=[{type:"text",text:"Original heading"},{type:"value",label:"Tasks",resource:"task-count"},{type:"text",text:"Original notes"}];
const bytes=makePackage({id:"original-widget",version:"1.0.0",title:"Original",license:"MIT",blocks,resources});
const original=inspectPackage(bytes),signer=pair(),rootEnv=exportPublication(bytes,{...signer,licenseText,attribution,approval:{digest:original.digest,resources},licenseReviewed:true});
const root=canonical({format:"paradise.community.bundle.v1",chain:[rootEnv]})+"\n";
const approval=r=>({approved:true,licenseReviewed:true,ticket:r.ticket,digest:r.digest,resources:r.resources});
const store={install(){throw Error("remix must not install")},rollback(){throw Error("remix must not roll back")}};
function stage(c,extra={}){return c.remix({...approval(c.inspect(root)),id:"my-remix",version:"1.0.0",title:"My remix",edits:[{index:0,text:"My new heading"}],...extra})}
test("remix replaces literal text, preserves original, exact inherited grants and complete signed lineage",()=>{
 const c=createCommunityControls(store,{signingIdentity:signer});
 const {draft,parentBundle,review}=stage(c,{edits:[{index:0,text:"Plan <script>literal only</script>"},{index:2,text:"My notes"}]});
 assert.equal(parentBundle,root);assert.equal(review.canSign,true);assert.equal(review.signingAuthor,signer.author);
 assert.equal(review.manifest.id,"my-remix");assert.equal(review.manifest.version,"1.0.0");assert.equal(review.manifest.title,"My remix");
 assert.deepEqual(review.resources,resources);assert.equal(review.licenseText,licenseText);assert.equal(review.attribution,attribution);
 assert.deepEqual(review.blocks,[{type:"text",text:"Plan <script>literal only</script>"},blocks[1],{type:"text",text:"My notes"}]);
 const changed=inspectPackage(draft.bytes);
 assert.equal(changed.digest,review.digest);assert.equal(changed.manifest.source.kind,"declarative");
 assert.deepEqual(renderWidget(changed,new Map([["task-count","3"]])).blocks[1],{type:"value",label:"Tasks",text:"3"});
 assert.deepEqual(inspectPackage(bytes).widget.blocks,blocks);
 const signed=c.publishRemix(draft.bytes,approval(review)),info=inspectBundle(signed);
 assert.equal(info.lineage.length,2);assert.equal(info.lineage[0].publication,review.parent);
 assert.equal(info.lineage[1].manifest,review.digest);assert.equal(info.attribution,attribution);assert.deepEqual(info.resources,resources);
 assert.deepEqual(JSON.parse(signed).chain[0],rootEnv);
 assert.throws(()=>c.publishRemix(draft.bytes,approval(review)),/fresh exact remix/);
});
test("reject value edits, unknown edit shapes, duplicate and unchanged edits, excessive text and nondeclarative parents",()=>{
 const c=createCommunityControls(store);
 for(const edits of [
  [{index:1,text:"change resource"}],[{index:3,text:"out of bounds"}],[{index:-1,text:"negative"}],
  [{index:0,text:"first"},{index:0,text:"second"}],[{index:0,text:"Original heading"}],
  [{index:0,text:"x".repeat(1025)}],[{index:0,text:"\u0000"}],[{index:0,text:"literal",resource:"new"}],[],
 ])assert.throws(()=>stage(c,{edits}),/remix edit|invalid text/);
 assert.throws(()=>stage(c,{id:"original-widget"}),/duplicate/);
 assert.throws(()=>stage(c,{version:"latest"}),/id\/version/);
 assert.throws(()=>remixDeclaration(rootEnv,{approved:true,id:"child",title:"Child",version:"1.0.0",edits:[{index:0,text:"New"}],resources:["secret"]}),/exact remix approval/);
 const blood=makePackage({id:"blood-app",title:"Blood source",version:"1.0.0",license:"MIT",sourceKind:"blood",source:"synthetic code, never executed",blocks:[{type:"text",text:"Sample"}]});
 const bp=inspectPackage(blood),be=exportPublication(blood,{...signer,licenseText,attribution,approval:{digest:bp.digest,resources:bp.resources},licenseReviewed:true});
 const raw=canonical({format:"paradise.community.bundle.v1",chain:[be]})+"\n";
 assert.throws(()=>c.remix({...approval(c.inspect(raw)),id:"child",title:"Child",version:"1.0.0",edits:[{index:0,text:"New"}]}),/separate declarative remix/);
});
test("signing requires second exact one-use content approval; new inspection/cancel invalidate",()=>{
 const c=createCommunityControls(store,{signingIdentity:signer});
 let s=stage(c);const tampered=makePackage({id:"my-remix",version:"1.0.0",title:"My remix",license:"MIT",blocks:[{type:"text",text:"Different"},blocks[1],blocks[2]],resources});
 assert.throws(()=>c.publishRemix(tampered,approval(s.review)),/differ/);
 assert.throws(()=>c.publishRemix(s.draft.bytes,approval(s.review)),/fresh exact/);
 s=stage(c);assert.throws(()=>c.publishRemix(s.draft.bytes,{...approval(s.review),resources:["secret"]}),/resources differ/);
 s=stage(c);c.inspect(root);assert.throws(()=>c.publishRemix(s.draft.bytes,approval(s.review)),/fresh exact/);
 s=stage(c);c.cancel();assert.throws(()=>c.publishRemix(s.draft.bytes,approval(s.review)),/fresh exact/);
 s=stage(c);assert.throws(()=>c.publishRemix(s.draft.bytes,{...approval(s.review),approved:false}),/fresh exact/);
 const unsigned=createCommunityControls(store),d=stage(unsigned);assert.equal(d.review.canSign,false);
 assert.throws(()=>unsigned.publishRemix(d.draft.bytes,approval(d.review)),/signing identity/);
});
test("signed lineage cannot reuse ancestor IDs or introduce new capability",()=>{
 const c=createCommunityControls(store,{signingIdentity:signer});
 const s=stage(c),signed=c.publishRemix(s.draft.bytes,approval(s.review));
 assert.throws(()=>c.remix({...approval(c.inspect(signed)),id:"original-widget",version:"2.0.0",title:"Duplicate ancestor",edits:[{index:0,text:"New"}]}),/duplicate lineage ID/);
 const extra=makePackage({id:"unsafe-child",version:"1.0.0",title:"Unsafe",license:"MIT",blocks:[{type:"value",label:"Secret",resource:"secret"}],resources:["secret"]});
 const p=inspectPackage(extra),bad=exportPublication(extra,{...pair(),parent:inspectBundle(root).publication,licenseText,attribution,approval:{digest:p.digest,resources:p.resources},licenseReviewed:true});
 assert.throws(()=>inspectBundle(canonical({format:"paradise.community.bundle.v1",chain:[rootEnv,bad]})),/may not add capabilities/);
});
