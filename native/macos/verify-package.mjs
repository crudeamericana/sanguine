// Offline build-time verification of the staged app-owned JavaScript payload.
// Parse, but never evaluate, code. SourceTreeModule's static requests include
// reexports and side-effect imports as well as ordinary imports.
import {lstatSync,readdirSync,readFileSync,realpathSync} from 'node:fs';
import {isAbsolute,join,dirname,relative,resolve,sep} from 'node:path';
import {isBuiltin} from 'node:module';
import {SourceTextModule} from 'node:vm';
import {pathToFileURL} from 'node:url';

const REQUIRED=[
 'packages/agent-host/local-bridge.mjs','packages/paradise-cli/main.mjs',
 'packages/phase3-host/native-bridge.mjs','packages/phase3-host/paradise-search.mjs','packages/social-network/native-local-bridge.mjs',
 'packages/recall/native-bridge.mjs','packages/coding-workspace/native-bridge.mjs',
 'packages/global-cleanup/native-bridge.mjs','native/macos/bootstrap-local.mjs',
 'native/macos/prepare-projection.mjs','tools/blood/verify-manual.mjs','web/app.js',
 'AGENTS.md','agent-manifest.json','RUNTIME-LOCK.json','docs/blood-manual.lock','vendor/blood/0.0.23/manifest.json'
];
export function verifyResources(resources){
 if(!isAbsolute(resources)||realpathSync(resources)!==resources)throw Error('Canonical resource directory required');
 const files=new Map(),modules=[];
 function walk(p){
  const st=lstatSync(p);
  if(st.isDirectory()){for(const entry of readdirSync(p))walk(join(p,entry));return}
  if(!st.isFile()||st.isSymbolicLink())throw Error('App-owned package entry must be a regular file');
  const rel=relative(resources,p);files.set(p,st.size);
  if(/(?:^|\/)(?:node_modules)(?:\/|$)|(?:^|\/)(?:[^/]*\.test\.mjs|prove\.mjs|prove-[^/]+\.mjs|[^/]+-proof\.mjs|[^/]+\.gguf|[^/]+\.safetensors|ollama|chrome)$/u.test(rel))throw Error('QA or optional artifact leaked into package: '+rel);
  if(/\.m?js$/u.test(rel))modules.push(p);
 }
 for(const root of ['packages','web','native','tools','scripts'])walk(join(resources,root));
 for(const required of REQUIRED){
  const file=join(resources,required);
  if(!lstatSync(file).isFile()||realpathSync(file)!==file)throw Error('Missing or unsafe package file: '+required);
 }
 for(const file of modules){
  const module=new SourceTextModule(readFileSync(file,'utf8'));
  for(const request of module.moduleRequests){
   const spec=request.specifier;
   if(isBuiltin(spec))continue;
   if(!spec.startsWith('./')&&!spec.startsWith('../'))throw Error('Nonlocal package import: '+relative(resources,file));
   const target=resolve(dirname(file),spec);
   if(!target.startsWith(resources+sep)||!files.has(target))throw Error('Missing packaged dependency: '+relative(resources,file)+' → '+spec);
  }
 }
 return {modules:modules.length,files:files.size,bytes:[...files.values()].reduce((a,b)=>a+b,0)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 console.log('Verified package JavaScript closure and production resource inventory: '+JSON.stringify(verifyResources(process.argv[2])));
}
