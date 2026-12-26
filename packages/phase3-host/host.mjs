// Trusted native workspace control plane. Only explicit local file choices; no provider credentials or remote targets.
import {lstat,mkdir,open,writeFile,unlink,realpath,readdir,rmdir} from "node:fs/promises";
import {constants} from "node:fs";
import {join,resolve} from "node:path";
import {createHash,generateKeyPairSync,sign,randomBytes} from "node:crypto";
import http from "node:http";
import {createMediaStore,signedBytes} from "../media-local/store.mjs";
import {importCatalog,searchCatalog} from "../community-index/catalog.mjs";
import {inspectPublication,installPublication,forkDeclaration} from "../community-index/publication.mjs";
import {AppStore} from "../app-framework/store.mjs";
import {openPreview} from "../browser-host/host.mjs";
const digest=b=>createHash("sha256").update(b).digest("hex");
async function privateDir(p){try{await mkdir(p,{mode:0o700})}catch(e){if(e.code!=="EEXIST")throw e}const s=await lstat(p);if(!s.isDirectory()||s.isSymbolicLink()||(s.mode&0o077)!==0||await realpath(p)!==p||(typeof process.getuid==="function"&&s.uid!==process.getuid()))throw Error("private directory required")}
async function readSelected(p,max){
 if(typeof p!=="string"||!p.startsWith("/")||p.length>4096)throw Error("explicit local path required");
 const h=await open(p,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const s=await h.stat();if(!s.isFile()||s.size<1||s.size>max)throw Error("selected file exceeds bound");const b=Buffer.alloc(s.size);let n=0;while(n<b.length){let v=await h.read(b,n,b.length-n,n);if(!v.bytesRead)throw Error("file changed");n+=v.bytesRead}const after=await h.stat();if(after.size!==s.size||after.mtimeMs!==s.mtimeMs)throw Error("file changed");return b}finally{await h.close()}
}
export async function createWorkspaceHost(root,{browserRuntime=null,appStoreRoot=null}={}){
 root=resolve(root);await privateDir(root);
 const lock=join(root,"host.lock");await mkdir(lock,{mode:0o700});let closed=false;
 try {
 const media=await createMediaStore(join(root,"media-cache")),preview=join(root,"media-preview");await privateDir(preview);
 // Only remove the app-owned ephemeral media copies from an interrupted session.
 for(const n of await readdir(preview)){if(!/^[a-f0-9]{24}\.(?:mp4|webm)$/.test(n))throw Error("unexpected preview file");const p=join(preview,n),s=await lstat(p);if(!s.isFile()||s.isSymbolicLink())throw Error("unexpected preview item");await unlink(p)}
 const store=new AppStore(appStoreRoot??join(root,"app-store"));
 let catalog,pending,current,previewPath,browser,server,busy=false;
 const mediaRecord=join(root,"media-current.json");
 try{current=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await readSelected(mediaRecord,4096)))}catch(e){if(e.code!=="ENOENT")throw e}
 const result=(text,count=0)=>({ok:true,text,count});
 async function clearPreview(){if(previewPath){await unlink(previewPath).catch(e=>{if(e.code!=="ENOENT")throw e});previewPath=undefined}}
 async function openMedia(){if(!current)throw Error("no retained local video");await clearPreview();const exact=await media.readPreview(current,{approved:true});const path=join(preview,randomBytes(12).toString("hex")+(current.mime==="video/mp4"?".mp4":".webm"));await writeFile(path,exact,{flag:"wx",mode:0o600});previewPath=path;return result(path)}
 async function stopBrowser(){await browser?.close();browser=undefined;if(server){await new Promise(r=>server.close(r));server=undefined}}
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
     pending=undefined;
     const env=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await readSelected(m.path,220000)));
     const p=inspectPublication(env);if(Buffer.byteLength(env.licenseText)>4000)throw Error("license notice too long for complete native review; import held");pending={env,p};
     return result("Signed local publication: "+p.package.manifest.title+"\nLicense: "+p.body.license+"\nAttribution: "+p.body.attribution+"\nManifest: "+p.package.digest+"\nResources: "+(p.package.resources.join(", ")||"none")+"\nLicense notice:\n"+env.licenseText)
    }
    case "publication-install":{
     if(!pending||m.licenseReviewed!==true)throw Error("inspect then explicitly review license and capabilities");
     const {p,env}=pending;const id=p.package.manifest.id;
     if(p.package.resources.length)throw Error("resource-bearing publication requires separate grant UI");
     installPublication(store,env,{approval:{digest:p.package.digest,resources:[]},licenseReviewed:true});pending=undefined;
     const view=store.render(id,new Map());return result("Installed local declaration\n"+view.title+"\n"+view.blocks.map(b=>b.text).join("\n"))
    }
    case "publication-fork":{
     if(!pending||m.licenseReviewed!==true)throw Error("inspect then explicitly review license and ancestry");
     const f=forkDeclaration(pending.env,{id:m.id,version:"1.0.0",title:m.title,approved:true});
     const path=join(root,"fork-"+randomBytes(12).toString("hex")+".json");
     await writeFile(path,JSON.stringify(f),{flag:"wx",mode:0o600});return result("Unsigned local fork draft saved (not installed or published): "+path)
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
    case "browser-start":{
     if(browser)throw Error("preview already active");if(!browserRuntime)throw Error("Reviewed local Chromium adapter not installed; no automatic download");
     server=http.createServer((q,r)=>{r.setHeader("content-type","text/html; charset=utf-8");r.end(q.url==="/details"?"<h1>Local workspace details</h1>":'<h1>Paradise isolated preview</h1><a href="/details">Details</a>')});
     await new Promise((r,j)=>server.once("error",j).listen(0,"127.0.0.1",r));
     try{browser=await openPreview({...browserRuntime,origin:"http://127.0.0.1:"+server.address().port,paths:["/","/details"],approved:true});
      await browser.run({kind:"navigate",path:"/"},{approved:true});return result((await browser.run({kind:"read"})).text)
     }catch(e){await stopBrowser();throw e}
    }
    case "browser-read":if(!browser)throw Error("preview not active");return result((await browser.run({kind:"read"})).text)
    case "browser-details":if(!browser)throw Error("preview not active");await browser.run({kind:"click-link",name:"Details"},{approved:true});return result((await browser.run({kind:"read"})).text)
    case "browser-stop":await stopBrowser();return result("Browser preview stopped.")
    default:throw Error("unsupported workspace operation");
   }
  }finally{busy=false}
 }
 return Object.freeze({perform,async close(){if(closed)return;closed=true;try{await stopBrowser();await clearPreview()}finally{await rmdir(lock)}}})
 }catch(e){await rmdir(lock);throw e}
}
