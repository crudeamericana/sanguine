// Trusted native workspace control plane. Only explicit local file choices; no provider credentials or remote targets.
import {lstat,mkdir,open,writeFile,unlink,realpath,readdir,rmdir,rename} from "node:fs/promises";
import {constants} from "node:fs";
import {join,resolve} from "node:path";
import {createHash,generateKeyPairSync,sign,randomBytes} from "node:crypto";
import {createMediaStore,signedBytes} from "../media-local/store.mjs";
import {importCatalog,searchCatalog} from "../community-index/catalog.mjs";
import {inspectPublication} from "../community-index/publication.mjs";
import {createCommunityControls} from "../community-index/controls.mjs";
import {canonical} from "../app-framework/protocol.mjs";
import {AppStore} from "../app-framework/store.mjs";
import {createBrowserWorkspace} from "../browser-host/workspace.mjs";
const digest=b=>createHash("sha256").update(b).digest("hex");
async function privateDir(p){try{await mkdir(p,{mode:0o700})}catch(e){if(e.code!=="EEXIST")throw e}const s=await lstat(p);if(!s.isDirectory()||s.isSymbolicLink()||(s.mode&0o077)!==0||await realpath(p)!==p||(typeof process.getuid==="function"&&s.uid!==process.getuid()))throw Error("private directory required")}
async function readSelected(p,max){
 if(typeof p!=="string"||!p.startsWith("/")||p.length>4096)throw Error("explicit local path required");
 const h=await open(p,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const s=await h.stat();if(!s.isFile()||s.size<1||s.size>max)throw Error("selected file exceeds bound");const b=Buffer.alloc(s.size);let n=0;while(n<b.length){let v=await h.read(b,n,b.length-n,n);if(!v.bytesRead)throw Error("file changed");n+=v.bytesRead}const after=await h.stat();if(after.size!==s.size||after.mtimeMs!==s.mtimeMs)throw Error("file changed");return b}finally{await h.close()}
}
export async function createWorkspaceHost(root,{browserRuntime=null,appStoreRoot=null,workspaceRoot=null}={}){
 root=resolve(root);await privateDir(root);
 const lock=join(root,"host.lock");await mkdir(lock,{mode:0o700});let closed=false;
 try {
 const media=await createMediaStore(join(root,"media-cache")),preview=join(root,"media-preview");await privateDir(preview);
 // Only remove the app-owned ephemeral media copies from an interrupted session.
 for(const n of await readdir(preview)){if(!/^[a-f0-9]{24}\.(?:mp4|webm)$/.test(n))throw Error("unexpected preview file");const p=join(preview,n),s=await lstat(p);if(!s.isFile()||s.isSymbolicLink())throw Error("unexpected preview item");await unlink(p)}
 const store=new AppStore(appStoreRoot??join(root,"app-store"));
 const workspace=workspaceRoot?resolve(workspaceRoot):null;if(workspace)await privateDir(workspace);
 const projection=workspace?join(workspace,"selected-widget.txt"):null;
 async function existingProjection(){if(!projection)throw Error("workspace projection unavailable");try{const s=await lstat(projection);if(!s.isFile()||s.isSymbolicLink()||s.uid!==process.getuid?.()||(s.mode&0o077)!==0||s.size>1024)throw Error("invalid selected projection");return true}catch(e){if(e.code==="ENOENT")return false;throw e}}
 const community=createCommunityControls(store),browser=createBrowserWorkspace({runtime:browserRuntime});
 let catalog,pending,current,previewPath,busy=false;
 const mediaRecord=join(root,"media-current.json");
 try{current=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await readSelected(mediaRecord,4096)))}catch(e){if(e.code!=="ENOENT")throw e}
 const result=(text,count=0)=>({ok:true,text,count});
 async function clearPreview(){if(previewPath){await unlink(previewPath).catch(e=>{if(e.code!=="ENOENT")throw e});previewPath=undefined}}
 async function openMedia(){if(!current)throw Error("no retained local video");await clearPreview();const exact=await media.readPreview(current,{approved:true});const path=join(preview,randomBytes(12).toString("hex")+(current.mime==="video/mp4"?".mp4":".webm"));await writeFile(path,exact,{flag:"wx",mode:0o600});previewPath=path;return result(path)}
 
 async function perform(m){
  if(!m||typeof m!=="object"||Array.isArray(m)||m.approved!==true)throw Error("explicit trusted control required");
  if(closed||busy)throw Error("workspace operation in progress or closed");busy=true;
  try{
   switch(m.kind){
    case "catalog-import":{
     catalog=importCatalog(await readSelected(m.path,4*1024*1024));return result("Blood Watch: "+catalog.rows.length+" discovery-only repositories\nCaptured "+catalog.capturedAt+"\nSHA256 "+catalog.sha256,catalog.rows.length)
    }
    case "catalog-search":{
     if(!catalog)throw Error("import the local Blood Watch snapshot first");
     const rows=searchCatalog(catalog,m.query,{limit:12});return result(rows.map(r=>r.name+" · "+r.disposition+"\n"+r.description+"\n"+r.source).join("\n\n")||"No matches",rows.length)
    }
    case "publication-inspect":{
     pending=undefined;community.cancel();
     let raw=new TextDecoder("utf-8",{fatal:true}).decode(await readSelected(m.path,2*1024*1024));
     const value=JSON.parse(raw);
     if(value.format!=="paradise.community.bundle.v1"){
      const p=inspectPublication(value);if(p.body.parent!==null)throw Error("complete signed parent chain required");
      raw=canonical({format:"paradise.community.bundle.v1",chain:[value]})+"\n";
     }
     const review=community.inspect(raw);
     const lineage=review.lineage.map(x=>x.id+" "+x.version+" · author "+x.author+" · receipt "+x.publication).join("\n");
     const view="Signed local declaration: "+review.manifest.title+"\nLicense: "+review.manifest.license+"\nAttribution: "+review.attribution+"\nBundle: "+review.digest+"\nResources: "+(review.resources.join(", ")||"none")+"\nLineage:\n"+lineage+"\nComplete license notice:\n"+review.licenseText;
     if(Buffer.byteLength(review.licenseText)>4000||Buffer.byteLength(view)>10000){community.cancel();throw Error("license notice too long for complete native review; import held")}
     pending=review;
     return {...result(view),reviewTicket:review.ticket,reviewDigest:review.digest,resources:review.resources};
    }
    case "publication-install":
    case "publication-rollback":
    case "publication-fork":{
     const review=pending;pending=undefined;
     if(!review||m.licenseReviewed!==true||m.reviewTicket!==review.ticket||m.reviewDigest!==review.digest){community.cancel();throw Error("inspect then explicitly review exact license and capabilities")}
     if(review.resources.length){community.cancel();throw Error("resource-bearing publication requires separate grant UI")}
     const approval={approved:true,licenseReviewed:true,ticket:m.reviewTicket,digest:m.reviewDigest,resources:[]};
     if(m.kind==="publication-fork"){
      const f=community.fork({...approval,id:m.id,version:"1.0.0",title:m.title});
      const path=join(root,"fork-"+randomBytes(12).toString("hex")+".json");
      await writeFile(path,JSON.stringify(f),{flag:"wx",mode:0o600});return result("Unsigned local fork draft saved (not installed or published): "+path)
     }
     if(m.kind==="publication-rollback")community.rollback(approval);else community.install(approval);
     const view=store.render(review.manifest.id,new Map());return {...result((m.kind==="publication-rollback"?"Restored":"Installed")+" local declaration\n"+view.title+"\n"+view.blocks.map(b=>b.text).join("\n")),installedId:review.manifest.id}
    }
    case "publication-list":{const items=store.list().filter(x=>x.enabled).map(x=>({id:x.id,version:x.version}));return {...result(items.length?"Installed local declarations":"No installed declaration",items.length),items}}
    case "publication-project":{
     if(!projection||typeof m.id!=="string"||!store.list().some(x=>x.id===m.id&&x.enabled))throw Error("approved installed declaration required");
     const view=store.render(m.id,new Map());
     if(view.blocks.some(b=>b.type!=="text"))throw Error("only literal approved widget projection supported");
     const text=view.title+"\n"+view.blocks.map(b=>b.text).join("\n");
     if(!text.trim()||Buffer.byteLength(text)>1024)throw Error("selected projection exceeds canvas bound");
     await existingProjection();const temp=join(workspace,".projection-"+randomBytes(12).toString("hex"));
     try{await writeFile(temp,text,{flag:"wx",mode:0o600});await rename(temp,projection)}finally{await unlink(temp).catch(e=>{if(e.code!=="ENOENT")throw e})}
     return result("Selected approved widget for canvas. Reopen workspace to view it.")
    }
    case "publication-clear-projection":{
     if(await existingProjection())await unlink(projection);
     return result("Selected widget cleared. Reopen workspace to restore original sample.")
    }
    case "media-status":return result(current?"Retained local video available":"No retained local video",current?1:0)
    case "media-open":return openMedia()
    case "media-import":{
     if(current)throw Error("remove the retained video before importing another");
     if(m.rightsConfirmed!==true)throw Error("explicit authorization to use the selected video required");
     const b=await readSelected(m.path,32*1024*1024);
     const mime=b.subarray(4,8).toString()==="ftyp"?"video/mp4":"video/webm";
     const {privateKey,publicKey}=generateKeyPairSync("ed25519");
     const d={version:1,postId:randomBytes(32).toString("hex"),author:publicKey.export({format:"der",type:"spki"}).subarray(-32).toString("hex"),sha256:digest(b),mime,bytes:b.length,rights:"owner-authorized"};
     const descriptor={...d,signature:sign(null,signedBytes(d),privateKey).toString("hex")};
     const saved=await media.importOwned({source:m.path,descriptor,approved:true,rightsConfirmed:true});
     try{await writeFile(mediaRecord,JSON.stringify(descriptor),{flag:"wx",mode:0o600});current=descriptor}catch(e){if(saved.stored)await media.remove(descriptor.sha256,{approved:true});throw e}
     // Disposable local descriptor is not a real user identity or network publication.
     return openMedia()
    }
    case "media-remove":{
     if(!current)throw Error("no selected local media");await clearPreview();await media.remove(current.sha256,{approved:true});await unlink(mediaRecord);current=undefined;return result("Local cached video removed; source untouched.")
    }
    case "browser-status":{
     const status=browser.status();return {...result(status.reason,status.available?1:0),runtimeId:status.review?.id,reviewDigest:status.review?.reviewDigest,approvalNonce:status.approvalNonce}
    }
    case "browser-start":
    case "browser-read":
    case "browser-details":
    case "browser-stop":return result((await browser.perform(m)).text)
    default:throw Error("unsupported workspace operation");
   }
  }finally{busy=false}
 }
 return Object.freeze({perform,async close(){if(closed)return;closed=true;try{await browser.close();await clearPreview()}finally{await rmdir(lock)}}})
 }catch(e){await rmdir(lock);throw e}
}
