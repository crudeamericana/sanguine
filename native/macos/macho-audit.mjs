// Build-time macOS gate, not an app runtime dependency. Inspect native objects,
// never execute them. Real relocated offline smoke remains the loader proof.
import {open,readFile,realpath} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {basename,dirname,isAbsolute,join,resolve,relative,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
const magics=new Set(['feedface','cefaedfe','feedfacf','cffaedfe','cafebabe','bebafeca','cafebabf','bfbafeca']);
const system=p=>p.startsWith('/System/Library/')||p.startsWith('/usr/lib/')||p==='/usr/lib';
const within=(root,p)=>p===root||p.startsWith(root+sep);
export function assertInstallName(name,file,root,{executable=false,rpath=false}={}){
 if(typeof name!=='string'||!name||/[\x00-\x1f\x7f]/u.test(name))throw Error('Invalid Mach-O load path');
 if(isAbsolute(name)){if(resolve(name)!==name||!system(name))throw Error('Non-system absolute Mach-O load path: '+name);return}
 if(rpath&&(name==='@loader_path'||name==='@executable_path'))return;
 if(name.startsWith('@loader_path/')){
  if(!within(root,resolve(dirname(file),name.slice('@loader_path/'.length))))throw Error('Mach-O loader-relative escape');
  return;
 }
 if(name.startsWith('@executable_path/')){
  if(!name.slice('@executable_path/'.length)||name.slice('@executable_path/'.length).startsWith('/'))throw Error('Invalid executable-relative path');
  if(executable&&!within(root,resolve(dirname(file),name.slice('@executable_path/'.length))))throw Error('Mach-O executable-relative escape');
  return; // Dylib loader context is proved by relocated native smoke, not guessed.
 }
 if(name.startsWith('@rpath/')&&name.slice('@rpath/'.length).split('/').every(x=>x&&x!=='.'&&x!=='..'))return;
 throw Error('Unresolved/unsupported Mach-O load path: '+name);
}
function versionParts(v){if(!/^\d+\.\d+(?:\.\d+)?$/u.test(v))throw Error('Invalid Mach-O minimum OS');return v.split('.').map(Number)}
function atMost(v,target){const a=versionParts(v),b=versionParts(target);for(let i=0;i<3;i++){const d=(a[i]??0)-(b[i]??0);if(d)return d<0}return true}
export function verifyLoadCommands(text,file,root,{target='15.0',executable=false}={}){
 const chunks=text.split(/\nLoad command \d+\s*\n/u).slice(1);let minimum=null;
 for(const chunk of chunks){
  const cmd=chunk.match(/^\s*cmd\s+(LC_\w+)\s*$/mu)?.[1];
  if(cmd==='LC_BUILD_VERSION'){
   const platform=chunk.match(/^\s*platform\s+(\S+)\s*$/mu)?.[1];
   if(!['1','MACOS','macOS','macos'].includes(platform))throw Error('Non-macOS Mach-O target');
   const os=chunk.match(/^\s*minos\s+(\S+)\s*$/mu)?.[1];
   if(!os||!atMost(os,target))throw Error('Mach-O requires newer macOS: '+(os??'unknown'));
   minimum=os;
  }else if(cmd==='LC_VERSION_MIN_MACOSX'){
   const os=chunk.match(/^\s*version\s+(\S+)\s*$/mu)?.[1];
   if(!os||!atMost(os,target))throw Error('Mach-O requires newer macOS: '+(os??'unknown'));
   minimum=os;
  }else if(cmd==='LC_DYLD_ENVIRONMENT'||(cmd?.startsWith('LC_VERSION_MIN_')&&cmd!=='LC_VERSION_MIN_MACOSX'))throw Error('Unsupported Mach-O loader/platform command');
  else if(cmd==='LC_RPATH'||['LC_LOAD_DYLIB','LC_LOAD_WEAK_DYLIB','LC_REEXPORT_DYLIB','LC_LOAD_UPWARD_DYLIB','LC_LAZY_LOAD_DYLIB','LC_ID_DYLIB','LC_LOAD_DYLINKER','LC_ID_DYLINKER'].includes(cmd)){
   const key=cmd==='LC_RPATH'?'path':'name';
   const name=chunk.match(new RegExp('^\\s*'+key+'\\s+(.+?)\\s+\\(offset \\d+\\)\\s*$','mu'))?.[1];
   if(!name)throw Error('Missing Mach-O load path');
   // LC_ID_DYLIB names the dylib itself, not a dyld dependency. The pinned
   // Python Tcl extension uses a bare identity; accept only its own exact
   // safe basename. All actual load commands retain strict path validation.
   if(cmd==='LC_ID_DYLIB'&&name===basename(file)&&/^[A-Za-z0-9][A-Za-z0-9_.-]*\.dylib$/u.test(name))continue;
   assertInstallName(name,file,root,{executable,rpath:cmd==='LC_RPATH'});
  }
 }
 if(!minimum)throw Error('Missing native macOS minimum version');
 return minimum;
}
function tool(name,args){
 const r=spawnSync(name,args,{encoding:'utf8',timeout:15000,maxBuffer:1024*1024});
 if(r.status!==0)throw Error(name+' failed for bundled native object');return r.stdout;
}
export async function auditMachO(root,manifest){
 if(process.platform!=='darwin'||process.arch!=='arm64')throw Error('Mach-O audit requires actual Apple Silicon macOS');
 let objects=0,runtimes=0;const audited=new Set();
 for(const entry of manifest.entries){
  if(entry.kind!=='file'||entry.bytes<4)continue;
  const path=join(root,entry.path),file=await open(path,'r');let magic;
  try{const b=Buffer.alloc(4);await file.read(b,0,4,0);magic=b.toString('hex')}finally{await file.close()}
  if(!magics.has(magic))continue;
  if(++objects>4096)throw Error('Mach-O inventory exceeds audited bound');
  const header=tool('/usr/bin/otool',['-hv',path]);
  if(!/\b(?:MH_)?(?:EXECUTE|DYLIB|BUNDLE)\b/u.test(header)){
   if(!/\b(?:MH_)?OBJECT\b/u.test(header))throw Error('Unexpected Mach-O type in package');
   continue; // Intermediate object, not a dynamically loaded runtime.
  }
  tool('/usr/bin/lipo',['-verify_arch','arm64',path]);
  const armHeader=tool('/usr/bin/otool',['-arch','arm64','-hv',path]);
  if(!/\b(?:MH_)?(?:EXECUTE|DYLIB|BUNDLE)\b/u.test(armHeader))throw Error('ARM64 slice is not a runtime');
  verifyLoadCommands(tool('/usr/bin/otool',['-arch','arm64','-l',path]),path,root,{executable:/\b(?:MH_)?EXECUTE\b/u.test(armHeader)});
  runtimes++;audited.add(entry.path);
 }
 const required=['Contents/MacOS/Paradise',...['node','blood','freenet','blood-canvas','phase3-tools','sanguine-terminal','social-local','companion','node-control','chatgpt-credential'].map(x=>'Contents/Resources/bin/'+x),'Contents/Resources/python/bin/python3'];
 for(const path of required){
  const exact=await realpath(join(root,path));
  if(!within(root,exact)||!audited.has(relative(root,exact)))throw Error('Required native runtime is not an audited arm64 Mach-O: '+path);
 }
 return {objects,runtimes,target:'arm64-apple-macos15.0'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{if(process.argv.length!==4)throw Error('Invalid arguments');console.log('Mach-O architecture, deployment and load-path audit: '+JSON.stringify(await auditMachO(process.argv[2],JSON.parse(await readFile(process.argv[3],'utf8')))))}
 catch(e){console.error(e.message);process.exitCode=1}
}
