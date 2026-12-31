// Build-time only. Byte inventory of an already signed app, separate from the
// app itself. No package execution, upload, or trust in a mounted image.
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,realpath,readdir,readlink,open,readFile,writeFile} from 'node:fs/promises';
import {join,relative,isAbsolute,resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
const MAX_FILES=100000,MAX_BYTES=2*1024**3,MAX_FILE=512*1024**2;
const stable=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
const required=[
 'Contents/Info.plist','Contents/_CodeSignature/CodeResources','Contents/MacOS/Paradise','Contents/Resources/bin/node',
 'Contents/Resources/bin/blood','Contents/Resources/bin/blood-dev','Contents/Resources/bin/freenet',
 'Contents/Resources/bin/blood-canvas','Contents/Resources/bin/paradise','Contents/Resources/bin/phase3-tools',
 'Contents/Resources/bin/sanguine-terminal','Contents/Resources/bin/social-local','Contents/Resources/bin/companion',
 'Contents/Resources/bin/node-control','Contents/Resources/bin/chatgpt-credential',
 'Contents/Resources/python/bin/python3','Contents/Resources/bin/std-store','Contents/Resources/bin/share',
 'Contents/Resources/NODE-LICENSE','Contents/Resources/FREENET-LICENSE.md','Contents/Resources/RUNTIME-NOTICES.txt',
 'Contents/Resources/RUNTIME-LOCK.json','Contents/Resources/BUILD-PROVENANCE.json','Contents/Resources/agent-manifest.json',
 'Contents/Resources/vendor/blood/0.0.23/manifest.json','Contents/Resources/sample-package'
];
async function canonicalDirectory(root){
 if(!isAbsolute(root)||await realpath(root)!==root||!(await lstat(root)).isDirectory())throw Error('Canonical directory required');
}
const inside=(root,p)=>p===root||p.startsWith(root+sep);
export async function verifyImageLayout(root){
 await canonicalDirectory(root);
 const names=(await readdir(root)).sort();
 if(names.join('\n')!=='Applications\nParadise.app')throw Error('DMG must contain only Paradise.app and Applications');
 const link=join(root,'Applications'),app=join(root,'Paradise.app');
 if(!(await lstat(link)).isSymbolicLink()||await readlink(link)!=='/Applications')throw Error('Invalid Applications shortcut');
 await canonicalDirectory(app);
 return app;
}
export async function inventoryApp(root,{requireRuntime=true}={}){
 await canonicalDirectory(root);
 const entries=[],components=Object.create(null);
 let bytes=0;
 async function walk(p){
  const st=await lstat(p),path=relative(root,p);
  if(path){
   if(entries.length>=MAX_FILES||/[\x00-\x1f\x7f]/u.test(path))throw Error('Bundle inventory bound or invalid path');
  }
  if(st.isSymbolicLink()){
   const target=await readlink(p);
   if(isAbsolute(target)||/[\x00-\x1f\x7f]/u.test(target)||!inside(root,resolve(p,'..',target)))throw Error('Unsafe bundle symlink');
   let resolved;try{resolved=await realpath(p)}catch{throw Error('Unsafe bundle symlink')}
   if(!inside(root,resolved))throw Error('Unsafe bundle symlink');
   entries.push({path,kind:'link',target});return;
  }
  if(st.isDirectory()){
   if(path)entries.push({path,kind:'directory'});
   for(const name of (await readdir(p)).sort())await walk(join(p,name));
   return;
  }
  if(!st.isFile()||st.size>MAX_FILE||bytes+st.size>MAX_BYTES)throw Error('Unsupported or oversized bundle entry');
  if(st.mode&0o6000)throw Error('Privileged bundle mode');
  const input=await open(p,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const hash=createHash('sha256');let size=0;
  try{
   if(!stable(st,await input.stat()))throw Error('Bundle entry changed before read');
   for await(const chunk of input.createReadStream({autoClose:false})){
    size+=chunk.length;if(size>st.size)throw Error('Bundle entry grew during read');hash.update(chunk);
   }
   if(size!==st.size||!stable(st,await input.stat())||!stable(st,await lstat(p)))throw Error('Bundle entry changed during read');
  }finally{await input.close()}
  bytes+=size;
  const component=path.startsWith('Contents/Resources/bin/')?path.split('/').slice(0,4).join('/'):path.startsWith('Contents/Resources/')?path.split('/').slice(0,3).join('/'):'Contents/Other';
  components[component]=(components[component]??0)+size;
  entries.push({path,kind:'file',bytes:size,executable:st.mode&0o111,sha256:hash.digest('hex')});
 }
 await walk(root);
 if(requireRuntime){
  const rows=new Map(entries.map(e=>[e.path,e]));
  for(const path of required){
   const row=rows.get(path);
   if(!row)throw Error('Missing bundled runtime component: '+path);
   const directory=path.endsWith('/std-store')||path.endsWith('/share')||path.endsWith('/sample-package');
   if(directory?row.kind!=='directory':path.endsWith('/python/bin/python3')? !['link','file'].includes(row.kind):row.kind!=='file')throw Error('Invalid bundled runtime component type: '+path);
  }
  for(const path of required.filter(p=>p==='Contents/MacOS/Paradise'||/^Contents\/Resources\/(?:bin\/(?!std-store$|share$)|python\/bin\/python3$)/u.test(p))){
   const st=await lstat(await realpath(join(root,path)));
   if(!st.isFile()||!(st.mode&0o111))throw Error('Missing executable bundled runtime: '+path);
  }
 }
 return {version:1,bytes,entries,components:Object.fromEntries(Object.entries(components).sort(([a],[b])=>a<b?-1:a>b?1:0))};
}
export async function verifyInventory(root,expected){
 const manifest=await inventoryApp(root);
 if(JSON.stringify(manifest)!==JSON.stringify(expected))throw Error('Installed app inventory differs from verified signed build');
 return {entries:manifest.entries.length,bytes:manifest.bytes};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const [action,root,file]=process.argv.slice(2);
  if(action==='layout'&&process.argv.length===4){await verifyImageLayout(root);console.log('Verified drag-to-Applications image layout.')}
  else if(action==='capture'&&process.argv.length===5){
   const manifest=await inventoryApp(root);await writeFile(file,JSON.stringify(manifest),{flag:'wx',mode:0o600});
   console.log('Signed app logical payload bytes: '+manifest.bytes+'; entries: '+manifest.entries.length);
   console.log('Exact logical component bytes: '+JSON.stringify(manifest.components));
  }else if(action==='compare'&&process.argv.length===5)console.log('Verified exact signed app inventory: '+JSON.stringify(await verifyInventory(root,JSON.parse(await readFile(file,'utf8')))));
  else throw Error('Invalid inventory arguments');
 }catch(e){console.error(e.message);process.exitCode=1}
}
