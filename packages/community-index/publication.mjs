// Local signed export, not remote publication. Signature proves key use, NOT license/safety or human identity.
import {createPublicKey,verify,sign} from "node:crypto";
import {canonical,inspectPackage,approvedPackage,makePackage,sha256} from "../app-framework/protocol.mjs";
const H=/^[a-f0-9]{64}$/;
const eligible=new Set(["MIT","Apache-2.0","BSD-2-Clause","BSD-3-Clause","ISC","MIT-0","CC0-1.0"]);
function payload(p,meta){
 if(!meta||!H.test(meta.author)||meta.parent!==null&&!H.test(meta.parent)||!H.test(meta.licenseTextSha256)||!eligible.has(p.manifest.license)||typeof meta.attribution!=="string"||!meta.attribution.trim()||Buffer.byteLength(meta.attribution)>4096)throw Error("reviewed license/attribution required");
 return {format:"sanguine.local-publication.v1",author:meta.author,parent:meta.parent,license:p.manifest.license,licenseTextSha256:meta.licenseTextSha256,attribution:meta.attribution,manifest:p.digest,source:p.manifest.source.sha256,artifact:p.manifest.artifact.sha256};
}
const message=p=>Buffer.from("sanguine.local-publication.v1\0"+canonical(p));
function publicKey(author){return createPublicKey({key:Buffer.concat([Buffer.from("302a300506032b6570032100","hex"),Buffer.from(author,"hex")]),type:"spki",format:"der"})}
function licenseHash(text){if(typeof text!=="string"||!text.trim()||Buffer.byteLength(text)>65536)throw Error("license text required");return sha256(Buffer.from(text))}
export function exportPublication(bytes,{author,parent=null,licenseText,attribution,approval,privateKey,licenseReviewed=false}={}){
 if(licenseReviewed!==true)throw Error("explicit license review required");
 const p=approvedPackage(inspectPackage(bytes),approval),body=payload(p,{author,parent,licenseTextSha256:licenseHash(licenseText),attribution});
 const signature=sign(null,message(body),privateKey).toString("hex");
 if(!verify(null,message(body),publicKey(author),Buffer.from(signature,"hex")))throw Error("signing identity mismatch");
 return {body,signature,package:p.bytes,licenseText};
}
export function inspectPublication(env){
 if(!env||Object.keys(env).sort().join(",")!=="body,licenseText,package,signature"||typeof env.signature!=="string"||!/^[a-f0-9]{128}$/.test(env.signature))throw Error("invalid envelope");
 const p=inspectPackage(env.package),body=payload(p,{...env.body,licenseTextSha256:licenseHash(env.licenseText)});
 if(canonical(env.body)!==canonical(body)||!verify(null,message(body),publicKey(body.author),Buffer.from(env.signature,"hex")))throw Error("publication mismatch");
 return {package:p,body,publicationDigest:sha256(message(body))};
}
export function installPublication(store,env,{approval,licenseReviewed=false}={}){
 if(licenseReviewed!==true)throw Error("explicit import license review required");
 const p=inspectPublication(env);return store.install(p.package.bytes,approval)
}
export function forkDeclaration(env,{id,version,title,approved=false}={}){
 if(approved!==true)throw Error("fork approval required");
 const p=inspectPublication(env);
 if(id===p.package.manifest.id||p.package.manifest.source.kind!=="declarative")throw Error("only separate declarative fork supported");
 const bytes=makePackage({id,version,title,license:p.body.license,blocks:p.package.widget.blocks,resources:p.package.resources});
 return {bytes,parent:p.publicationDigest,licenseText:env.licenseText,attribution:p.body.attribution};
}

/** Replace existing literal text only. No resource, source-code, license or attribution edits. */
export function remixDeclaration(env,options={}){
 const keys=['approved','edits','id','title','version'];
 if(!options||typeof options!=="object"||Array.isArray(options)||Object.keys(options).sort().join(",")!==keys.join(",")||options.approved!==true)throw Error("explicit exact remix approval required");
 const {id,version,title,edits}=options,p=inspectPublication(env);
 if(id===p.package.manifest.id||p.package.manifest.source.kind!=="declarative")throw Error("only separate declarative remix supported");
 if(!Array.isArray(edits)||edits.length<1||edits.length>32)throw Error("literal remix edits required");
 const blocks=p.package.widget.blocks.map(b=>({...b})),seen=new Set();
 for(const e of edits){
  if(!e||typeof e!=="object"||Array.isArray(e)||Object.keys(e).sort().join(",")!=="index,text"||!Number.isInteger(e.index)||e.index<0||e.index>=blocks.length||seen.has(e.index)||blocks[e.index].type!=="text"||typeof e.text!=="string"||!e.text.trim()||Buffer.byteLength(e.text)>1024||e.text===blocks[e.index].text)throw Error("invalid or unchanged literal remix edit");
  seen.add(e.index);blocks[e.index]={type:"text",text:e.text};
 }
 // makePackage enforces canonical bytes, bounded literal text and exact inherited resources.
 const bytes=makePackage({id,version,title,license:p.body.license,blocks,resources:p.package.resources});
 return {bytes,parent:p.publicationDigest,licenseText:env.licenseText,attribution:p.body.attribution};
}
