// Trusted native workspace control plane. Only explicit local file choices; no provider credentials or remote targets.
import {lstat,mkdir,open,writeFile,unlink,realpath,readdir,rmdir,rename} from "node:fs/promises";
import {constants} from "node:fs";
import {join,resolve} from "node:path";
import {createHash,generateKeyPairSync,sign,randomBytes} from "node:crypto";
import {createMediaStore,signedBytes} from "../media-local/store.mjs";
import {createLocalOfferController} from "../media-local/offer-file.mjs";
import {createRoomHost} from "../../web/room-host.mjs";
import {importCatalog,searchCatalog} from "../community-index/catalog.mjs";
import {inspectPublication} from "../community-index/publication.mjs";
import {createCommunityControls} from "../community-index/controls.mjs";
import {canonical,inspectPackage} from "../app-framework/protocol.mjs";
import {resolveTheme,listTemplates,createTemplatePackage} from "../app-framework/design.mjs";
import {AppStore} from "../app-framework/store.mjs";
import {createBrowserWorkspace} from "../browser-host/workspace.mjs";
import {inspectBoardProof,boardProofReview,MAX_BOARD_PROOF} from "../social-network/board-transfer.mjs";
import {createCanvasEditor} from "./canvas-editor.mjs";
const digest=b=>createHash("sha256").update(b).digest("hex");
async function privateDir(p){try{await mkdir(p,{mode:0o700})}catch(e){if(e.code!=="EEXIST")throw e}const s=await lstat(p);if(!s.isDirectory()||s.isSymbolicLink()||(s.mode&0o077)!==0||await realpath(p)!==p||(typeof process.getuid==="function"&&s.uid!==process.getuid()))throw Error("private directory required");return s}
async function readSelected(p,max){
 if(typeof p!=="string"||!p.startsWith("/")||p.length>4096)throw Error("explicit local path required");
 const h=await open(p,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const s=await h.stat();if(!s.isFile()||s.size<1||s.size>max)throw Error("selected file exceeds bound");const b=Buffer.alloc(s.size);let n=0;while(n<b.length){let v=await h.read(b,n,b.length-n,n);if(!v.bytesRead)throw Error("file changed");n+=v.bytesRead}const after=await h.stat();if(after.size!==s.size||after.mtimeMs!==s.mtimeMs||after.ctimeMs!==s.ctimeMs||after.dev!==s.dev||after.ino!==s.ino)throw Error("file changed");return b}finally{await h.close()}
}
export async function createWorkspaceHost(root,{browserRuntime=null,appStoreRoot=null,workspaceRoot=null,roomRuntime=null}={}){
 root=resolve(root);const rootIdentity=await privateDir(root);
 const lock=join(root,"host.lock");await mkdir(lock,{mode:0o700});const lockIdentity=await lstat(lock);let closed=false;
 const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
 async function verifyLease(){const r=await lstat(root),l=await lstat(lock);if(!r.isDirectory()||!l.isDirectory()||!same(r,rootIdentity)||!same(l,lockIdentity)||r.uid!==rootIdentity.uid||l.uid!==lockIdentity.uid||(r.mode&0o077)!==0||(l.mode&0o077)!==0||await realpath(root)!==root)throw Error("workspace lease changed")}
 async function releaseLease(){await verifyLease();await rmdir(lock)}
 try {
 const media=await createMediaStore(join(root,"media-cache")),preview=join(root,"media-preview");await privateDir(preview);
 // Only remove the app-owned ephemeral media copies from an interrupted session.
 for(const n of await readdir(preview)){if(!/^[a-f0-9]{24}\.(?:mp4|webm)$/.test(n))throw Error("unexpected preview file");const p=join(preview,n),s=await lstat(p);if(!s.isFile()||s.isSymbolicLink())throw Error("unexpected preview item");await unlink(p)}
 const store=new AppStore(appStoreRoot??join(root,"app-store"));
 const workspace=workspaceRoot?resolve(workspaceRoot):null;const workspaceIdentity=workspace?await privateDir(workspace):null;
 async function verifyWorkspace(){await verifyLease();if(workspace){const s=await lstat(workspace);if(!s.isDirectory()||!same(s,workspaceIdentity)||s.uid!==workspaceIdentity.uid||(s.mode&0o077)!==0||await realpath(workspace)!==workspace)throw Error("workspace root changed")}}
 const projection=workspace?join(workspace,"selected-widget.txt"):null;
 const themeFile=workspace?join(workspace,"selected-theme.txt"):null;
 const canvas=createCanvasEditor({root,workspace,store,readSelected});await canvas.initializeProvenance();
 async function themeAppearance(){if(!themeFile)throw Error("workspace theme unavailable");try{const t=await lstat(themeFile);if(!t.isFile()||t.nlink!==1||t.isSymbolicLink()||t.uid!==process.getuid?.()||(t.mode&0o077)!==0||t.size>32)throw Error("invalid private theme file");const v=(await readSelected(themeFile,32)).toString("utf8");if(v==="sanguine-theme-v1:dark\n")return "dark";if(v==="sanguine-theme-v1:light\n")return "light";throw Error("invalid theme projection")}catch(e){if(e.code==="ENOENT")return "dark";throw e}}
 async function applyTheme(appearance){await themeAppearance();const t=resolveTheme({appearance,accent:"#8C1D2C"});const temp=join(workspace,".theme-"+randomBytes(12).toString("hex"));try{await writeFile(temp,"sanguine-theme-v1:"+t.appearance+"\n",{flag:"wx",mode:0o600});await rename(temp,themeFile)}finally{await unlink(temp).catch(e=>{if(e.code!=="ENOENT")throw e})}return t}
 async function existingProjection(){if(!projection)throw Error("workspace projection unavailable");try{const s=await lstat(projection);if(!s.isFile()||s.nlink!==1||s.isSymbolicLink()||s.uid!==process.getuid?.()||(s.mode&0o077)!==0||s.size>1024)throw Error("invalid selected projection");return true}catch(e){if(e.code==="ENOENT")return false;throw e}}
 async function placeProjection(selected){
  if(!projection)throw Error("workspace projection unavailable");
  await existingProjection();const temp=join(workspace,".projection-"+randomBytes(12).toString("hex"));
  try{const file=await open(temp,"wx",0o600);try{await file.writeFile(selected.text);await file.sync()}finally{await file.close()}
   await rename(temp,projection)
  }finally{await unlink(temp).catch(e=>{if(e.code!=="ENOENT")throw e})}
  return {selectedId:selected.id,selectedVersion:selected.version,selectedDigest:selected.digest}
 }

 const community=createCommunityControls(store),browser=createBrowserWorkspace({runtime:browserRuntime}),room=roomRuntime?createRoomHost(roomRuntime):null;
 let catalog,pending,templatePending,remixPending,current,previewPath,busy=false;
 const mediaRecord=join(root,"media-current.json"),receivedRecord=join(root,"media-received.json");
 let receiver,offerController,received,activeOfferId;
 try{received=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await readSelected(receivedRecord,4096)))}catch(e){if(e.code!=="ENOENT")throw e}
 async function offers(){if(!offerController){receiver=await createMediaStore(join(root,"received-media-cache"));offerController=await createLocalOfferController({source:media,destination:receiver,root:join(root,"local-offers")})}return offerController}
 try{current=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await readSelected(mediaRecord,4096)))}catch(e){if(e.code!=="ENOENT")throw e}
 const result=(text,count=0)=>({ok:true,text,count});
 async function clearPreview(){if(previewPath){await unlink(previewPath).catch(e=>{if(e.code!=="ENOENT")throw e});previewPath=undefined}}
 async function openMedia(){if(!current)throw Error("no retained local video");await clearPreview();const exact=await media.readPreview(current,{approved:true});const path=join(preview,randomBytes(12).toString("hex")+(current.mime==="video/mp4"?".mp4":".webm"));await writeFile(path,exact,{flag:"wx",mode:0o600});previewPath=path;return result(path)}
 
 async function perform(m){
  if(!m||typeof m!=="object"||Array.isArray(m)||m.approved!==true)throw Error("explicit trusted control required");
  if(closed||busy)throw Error("workspace operation in progress or closed");busy=true;
  try{await verifyWorkspace();
   if(typeof m.kind==="string"&&m.kind.startsWith("canvas-"))return await canvas.perform(m);
   if(m.kind==="publication-retained-boards"){
    if(Object.keys(m).length!==2)throw Error("invalid retained board list request");
    const retainedBoards=await canvas.retainedBoards();return {...result("Verified retained boards",retainedBoards.length),retainedBoards};
   }
   if(m.kind==="publication-board-proof-preview"){
    if(Object.keys(m).length!==3||typeof m.path!=="string")throw Error("explicit verified board selection required");
    const v=inspectBoardProof(await readSelected(m.path,MAX_BOARD_PROOF));
    return result(boardProofReview(v)+"\nPreview only. The selected file is unchanged; no tools installed or imported.");
   }
   // Library browsing is read-only and must not cancel a separately staged Canvas review.
   if(m.kind==="publication-library"){
    if(Object.keys(m).length!==2)throw Error("invalid library request");const library=await canvas.enrichLibrary(store.library());return {...result("Verified offline installed tools",library.length),library}
   }
   if(m.kind==="publication-signed-origin"){
    if(Object.keys(m).length!==4||typeof m.id!=="string"||typeof m.expectedDigest!=="string"||!/^[a-f0-9]{64}$/.test(m.expectedDigest))throw Error("exact library selection required");
    const selected=store.projection(m.id);if(selected.digest!==m.expectedDigest)throw Error("installed version changed; refresh library");
    const details=await canvas.signedOriginDetails(selected.digest);return {...result(details.text),selectedDigest:selected.digest,signedOriginStatus:details.status,signedOriginCount:details.count}
   }
   if(m.kind==="publication-library-preview"){
    if(Object.keys(m).length!==4||typeof m.id!=="string"||typeof m.expectedDigest!=="string"||!/^[a-f0-9]{64}$/.test(m.expectedDigest))throw Error("exact library selection required");
    const selected=store.projection(m.id);if(selected.digest!==m.expectedDigest)throw Error("installed version changed; refresh library");return {...result(selected.text),selectedId:selected.id,selectedVersion:selected.version,selectedDigest:selected.digest}
   }
   canvas.cancel();
   switch(m.kind){
    case "theme-status":{const theme=resolveTheme({appearance:await themeAppearance(),accent:"#8C1D2C"});return {...result("Current appearance: "+theme.appearance+" · Sanguine "+theme.colors.accent),appearance:theme.appearance}}
    case "theme-apply":{
     if(!["dark","light"].includes(m.appearance))throw Error("unsupported native canvas appearance");
     const theme=await applyTheme(m.appearance);return {...result("Saved "+theme.appearance+" Sanguine theme. Canvas refresh applies appearance; permissions unchanged."),appearance:theme.appearance}
    }
    case "template-list":return {...result("Choose a local starter template. No code runs."),templates:listTemplates().map(x=>({id:x.id,title:x.title,description:x.description,sections:x.sections.map(s=>({key:s.key,label:s.label,example:s.example}))}))}
    case "template-draft":{
     templatePending=undefined;
     const bytes=createTemplatePackage(m.templateId,{id:m.id,version:m.version??"1.0.0",license:m.license,...(m.title===undefined?{}:{title:m.title}),...(m.values===undefined?{}:{values:m.values})}),p=inspectPackage(bytes);
     if(p.resources.length)throw Error("template must not request resources");
     const ticket=randomBytes(16).toString("hex");
     templatePending={bytes,p,ticket,expires:Date.now()+120000};
     return {...result("Local starter draft: "+p.manifest.title+" · "+p.manifest.version+"\nLicense: "+p.manifest.license+"\nExact manifest: "+p.digest+"\nPermissions: none\n"+p.widget.blocks.map(x=>x.text).join("\n")),reviewTicket:ticket,reviewDigest:p.digest};
    }
    case "agent-draft-inspect":{
     templatePending=undefined;
     const raw=await readSelected(m.path,32768),d=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)),p=inspectPackage(d.bytes);
     if(d.digest!==p.digest||d.installed!==false||d.published!==false||p.manifest.toolchain!=="data-v1"||p.manifest.license!=="UNLICENSED"||p.resources.length||p.bytes.source!==p.bytes.artifact||p.widget.blocks.some(b=>b.type!=="text"))throw Error("private literal external draft required");
     if(Buffer.byteLength(p.manifest.title+"\n"+p.widget.blocks.map(b=>b.text).join("\n"))>1024)throw Error("draft exceeds canvas limit");
     const ticket=randomBytes(16).toString("hex");templatePending={bytes:p.bytes,p,ticket,expires:Date.now()+120000};
     return {...result("External agent private draft: "+p.manifest.title+"\nLicense: UNLICENSED\nExact manifest: "+p.digest+"\nPermissions: none\n"+p.widget.blocks.map(x=>x.text).join("\n")),reviewTicket:ticket,reviewDigest:p.digest};
    }
    case "template-install-and-place":
    case "template-install":{
     const t=templatePending;templatePending=undefined;
     if(!t||Date.now()>t.expires||m.reviewTicket!==t.ticket||m.reviewDigest!==t.p.digest||m.licenseReviewed!==true)throw Error("fresh exact template review required");
     const place=m.kind==="template-install-and-place";
     if(place){
      if(!projection||t.p.resources.length||t.p.widget.blocks.some(x=>x.type!=="text"))throw Error("only approved literal local tools fit the canvas");
      const text=t.p.manifest.title+"\n"+t.p.widget.blocks.map(x=>x.text).join("\n");
      if(!text.trim()||Buffer.byteLength(text)>1024)throw Error("selected projection exceeds canvas bound");
      await existingProjection();
     }
     store.install(t.bytes,{digest:t.p.digest,resources:[]});
     if(place){
      // Install and display are separate durable operations. A failed placement
      // never claims the canvas changed or overwrites the previous good view.
      try{
       const selected=store.projection(t.p.manifest.id);
       if(selected.digest!==t.p.digest)throw Error("reviewed version changed");
       const placed=await placeProjection(selected);
       return {...result("Added "+t.p.manifest.title+" to your canvas. Refresh now or enable live refresh."),installedId:t.p.manifest.id,placement:"placed",...placed};
      }catch{return {...result("Installed locally, but the canvas did not change. Choose Show on canvas to try again."),installedId:t.p.manifest.id,placement:"installed-not-placed"}}
     }
     const view=store.render(t.p.manifest.id,new Map());
     return {...result("Installed local approved template\n"+view.title+"\n"+view.blocks.map(x=>x.text).join("\n")),installedId:t.p.manifest.id};
    }
    case "catalog-import":{
     catalog=importCatalog(await readSelected(m.path,4*1024*1024));return result("Blood Watch: "+catalog.rows.length+" discovery-only repositories\nCaptured "+catalog.capturedAt+"\nSHA256 "+catalog.sha256,catalog.rows.length)
    }
    case "catalog-search":{
     if(!catalog)throw Error("import the local Blood Watch snapshot first");
     const rows=searchCatalog(catalog,m.query,{limit:12});return result(rows.map(r=>r.name+" · "+r.disposition+"\n"+r.description+"\n"+r.source).join("\n\n")||"No matches",rows.length)
    }
    case "publication-inspect":{
     pending=undefined;remixPending=undefined;community.cancel();
     let raw=new TextDecoder("utf-8",{fatal:true}).decode(await readSelected(m.path,2*1024*1024));
     const value=JSON.parse(raw);
     if(value.format!=="paradise.community.bundle.v1"){
      const p=inspectPublication(value);if(p.body.parent!==null)throw Error("complete signed parent chain required");
      raw=canonical({format:"paradise.community.bundle.v1",chain:[value]})+"\n";
     }
     const review=community.inspect(raw);
     const leaf=inspectPublication(JSON.parse(raw).chain.at(-1));
     const blocks=leaf.package.widget.blocks.map((x,i)=>i+": "+(x.type==="text"?x.text:"[resource]")).join("\n");
     const lineage=review.lineage.map(x=>x.id+" "+x.version+" · author "+x.author+" · receipt "+x.publication).join("\n");
     const view="Signed local declaration: "+review.manifest.title+"\nLicense: "+review.manifest.license+"\nAttribution: "+review.attribution+"\nBundle: "+review.digest+"\nResources: "+(review.resources.join(", ")||"none")+"\nLineage:\n"+lineage+"\nLiteral block indices:\n"+blocks+"\nComplete license notice:\n"+review.licenseText;
     if(Buffer.byteLength(review.licenseText)>4000||Buffer.byteLength(view)>10000){community.cancel();throw Error("license notice too long for complete native review; import held")}
     pending=review;
     return {...result(view),reviewTicket:review.ticket,reviewDigest:review.digest,resources:review.resources};
    }
    case "publication-install":
    case "publication-rollback":
    case "publication-fork":
    case "publication-remix-draft":{
     const review=pending;pending=undefined;
     if(!review||m.licenseReviewed!==true||m.reviewTicket!==review.ticket||m.reviewDigest!==review.digest){community.cancel();throw Error("inspect then explicitly review exact license and capabilities")}
     if(review.resources.length){community.cancel();throw Error("resource-bearing publication requires separate grant UI")}
     const approval={approved:true,licenseReviewed:true,ticket:m.reviewTicket,digest:m.reviewDigest,resources:[]};
     if(m.kind==="publication-remix-draft"){
      const changed=community.remix({...approval,id:m.id,version:"1.0.0",title:m.title,edits:m.edits});
      const v=changed.review,text="Unsigned local remix: "+v.manifest.title+"\nExact child: "+v.digest+"\nInherited attribution: "+v.attribution+"\n"+v.blocks.map((b,i)=>i+": "+b.text).join("\n")+"\nComplete license notice:\n"+v.licenseText;
      if(Buffer.byteLength(text)>10000)throw Error("remix too large for complete native review");
      remixPending={draft:changed.draft,parentBundle:changed.parentBundle,ticket:v.ticket,digest:v.digest,expires:Date.now()+120000};
      return {...result(text),reviewTicket:v.ticket,reviewDigest:v.digest};
     }
     if(m.kind==="publication-fork"){
      const f=community.fork({...approval,id:m.id,version:"1.0.0",title:m.title});
      const path=join(root,"fork-"+randomBytes(12).toString("hex")+".json");
      await writeFile(path,JSON.stringify(f),{flag:"wx",mode:0o600});return result("Unsigned local fork draft saved (not installed or published): "+path)
     }
     if(m.kind==="publication-rollback")community.rollback(approval);else community.install(approval);
     const view=store.render(review.manifest.id,new Map());return {...result((m.kind==="publication-rollback"?"Restored":"Installed")+" local declaration\n"+view.title+"\n"+view.blocks.map(b=>b.text).join("\n")),installedId:review.manifest.id}
    }
    case "publication-remix-save":{
     const v=remixPending;remixPending=undefined;
     if(!v||Date.now()>v.expires||m.reviewTicket!==v.ticket||m.reviewDigest!==v.digest||m.licenseReviewed!==true)throw Error("fresh exact remix review required");
     const path=join(root,"remix-"+randomBytes(12).toString("hex")+".json");
     await writeFile(path,JSON.stringify({draft:v.draft,parentBundle:v.parentBundle}),{flag:"wx",mode:0o600});return result("Reviewed unsigned remix draft saved (not installed or published): "+path);
    }
    case "publication-list":{const items=store.list().filter(x=>x.enabled).map(x=>({id:x.id,version:x.version}));return {...result(items.length?"Installed local declarations":"No installed declaration",items.length),items}}
    case "workspace-status":return {...result("Local Paradise workspace; no agent or network session started by this CLI.",store.list().length),items:store.list(),projectionSelected:workspace?await existingProjection():false,appearance:workspace?await themeAppearance():null,agentSession:"not-attached",roomSession:room?room.status().state:"not-attached"};
    case "publication-preview":{
     if(typeof m.id!=="string")throw Error("approved installed declaration required");
     const selected=store.projection(m.id);return {...result(selected.text),selectedId:selected.id,selectedVersion:selected.version,selectedDigest:selected.digest};
    }
    case "publication-project-reviewed":
    case "publication-project":{
     if(!projection||typeof m.id!=="string")throw Error("approved installed declaration required");
     const selected=store.projection(m.id);
     if(m.kind==="publication-project-reviewed"&&m.expectedDigest!==selected.digest)throw Error("reviewed projection digest changed");
     const placed=await placeProjection(selected);
     return {...result("Selected "+selected.id+" · "+selected.version+" for Canvas refresh. Enable live refresh or choose Refresh now in the canvas."),...placed}
    }
    case "publication-clear-projection":{
     if(await existingProjection())await unlink(projection);
     return result("Selected widget cleared. Canvas refresh restores the original sample.")
    }
    case "room-status":{
     if(!room)return result("Optional reviewed local room runtime is not installed. No network started.",0);
     const v=room.status();return {...result("Local read-only gateway: "+v.state,v.state==="running"?1:0),roomURL:v.url}
    }
    case "room-review":{
     if(!room)throw Error("Optional reviewed local room runtime is not installed");
     const v=await room.review();
     const names=v.rooms.map(r=>r.name+" epoch "+r.epoch+(r.listed?" (listed)":" (unlisted)")).join("\n");
     return {...result("Reviewed read-only local room configuration\n"+names+"\nExact review: "+v.digest,v.rooms.length),reviewTicket:v.nonce,reviewDigest:v.digest}
    }
    case "room-start":{
     if(!room)throw Error("Optional reviewed local room runtime is not installed");
     const v=await room.start({approved:true,digest:m.reviewDigest,nonce:m.reviewTicket});return {...result("Local read-only gateway running. No public listener.",1),roomURL:v.url}
    }
    case "room-health":{
     if(!room)throw Error("Optional reviewed local room runtime is not installed");
     const v=await room.health();return result(v.rooms.map(r=>r.name+": "+(r.connected?"connected":"unavailable")).join("\n")||"No active rooms")
    }
    case "room-stop":{
     if(!room)throw Error("Optional reviewed local room runtime is not installed");await room.stop();return result("Local gateway stopped.")
    }
    case "media-copy-status":return result(received?"A separate local received copy is retained":"No received local copy",received?1:0)
    case "media-copy-start":{
     if(!current||received||m.rightsConfirmed!==true)throw Error("authorized video and empty local receiver required");
     const ctl=await offers();const o=await ctl.start({descriptor:current,approvedSignature:current.signature,rightsConfirmed:true});activeOfferId=o.id;
     return {...result("Local copy offer expires in 9 seconds. SHA256 "+o.descriptor.sha256+" · "+o.descriptor.bytes+" bytes. No public sharing."),reviewTicket:o.id,reviewDigest:o.descriptor.signature}
    }
    case "media-copy-accept":{
     if(received||m.rightsConfirmed!==true)throw Error("explicit local recipient approval required");
     const ctl=await offers(),o=await ctl.inspect(m.reviewTicket);
     if(m.reviewDigest!==o.descriptor.signature)throw Error("exact local recipient review required");
     const saved=await ctl.accept({id:o.id,approvedSignature:m.reviewDigest,rightsConfirmed:true});
     try{await writeFile(receivedRecord,JSON.stringify(o.descriptor),{flag:"wx",mode:0o600});received=o.descriptor}catch(e){if(saved.stored)await receiver.remove(o.descriptor.sha256,{approved:true});throw e}
     await ctl.stop(o.id).catch(()=>{});activeOfferId=undefined;
     return result("Independent local cache received exact signed bytes. Original unchanged.",1)
    }
    case "media-copy-stop":{
     if(!offerController)throw Error("no current offer");await offerController.stop(m.reviewTicket);activeOfferId=undefined;return result("Local offer stopped.")
    }
    case "media-copy-remove":{
     if(!received)throw Error("no local received copy");await offers();await receiver.remove(received.sha256,{approved:true});await unlink(receivedRecord);received=undefined;return result("Received cache removed. Source and original unchanged.")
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
     if(!current)throw Error("no selected local media");if(activeOfferId){await offerController?.stop(activeOfferId).catch(()=>{});activeOfferId=undefined}await clearPreview();await media.remove(current.sha256,{approved:true});await unlink(mediaRecord);current=undefined;return result("Local cached video removed; source untouched.")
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
 return Object.freeze({perform,async close(){if(closed)return;closed=true;canvas.cancel();try{await verifyLease();await room?.close();await offerController?.close();await browser.close();await clearPreview()}finally{await releaseLease()}}})
 }catch(e){await releaseLease();throw e}
}
