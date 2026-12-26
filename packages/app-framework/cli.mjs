// Operator-only local interface. No remote API or calls into arbitrary code.
import fs from 'node:fs';
import path from 'node:path';
import {AppStore} from './store.mjs';
import {MAX_MANIFEST,MAX_ARTIFACT,MAX_SOURCE} from './protocol.mjs';
function read(file,cap){
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const stat=fs.fstatSync(fd);if(!stat.isFile()||stat.size>cap)throw Error('invalid package file');const b=Buffer.alloc(stat.size+1);const n=fs.readSync(fd,b,0,b.length,0);if(n!==stat.size)throw Error('package changed during read');return b.subarray(0,n);}finally{fs.closeSync(fd);}
}
function packageBytes(dir){
 if(!path.isAbsolute(dir)||!fs.lstatSync(dir).isDirectory()||fs.lstatSync(dir).isSymbolicLink())throw Error('explicit local package directory required');
 return {manifest:read(path.join(dir,'manifest.json'),MAX_MANIFEST),artifact:read(path.join(dir,'widget.json'),MAX_ARTIFACT),source:read(path.join(dir,'source.txt'),MAX_SOURCE)};
}
function approval(digest,resources){return {digest,resources:resources==='-'?[]:resources.split(',')};}
function print(v){console.log(JSON.stringify(v,null,2));}
try{
 const [root,op,...args]=process.argv.slice(2);
 if(!root||!op)throw Error('usage: cli.mjs <absolute store> inspect|install|list|render|disable|rollback|uninstall ...');
 const store=new AppStore(root);
 switch(op){
 case 'inspect':if(args.length!==1)throw Error('inspect <package-dir>');print(store.inspect(packageBytes(args[0])));break;
 case 'install':if(args.length!==3)throw Error('install <package-dir> <approved-digest> <comma-resources-or-dash>');print({digest:store.install(packageBytes(args[0]),approval(args[1],args[2]))});break;
 case 'list':if(args.length)throw Error('list');print(store.list());break;
 case 'render':if(args.length!==2||Buffer.byteLength(args[1])>16384)throw Error('render <app-id> <trusted-host-context-json>');{const v=JSON.parse(args[1]);if(!v||typeof v!=='object'||Array.isArray(v))throw Error('context object required');print(store.render(args[0],new Map(Object.entries(v))));}break;
 case 'disable':if(args.length!==1)throw Error('disable <id>');store.disable(args[0]);break;
 case 'rollback':if(args.length!==4)throw Error('rollback <id> <version> <approved-digest> <comma-resources-or-dash>');print({digest:store.rollback(args[0],args[1],approval(args[2],args[3]))});break;
 case 'uninstall':if(args.length!==1)throw Error('uninstall <id>');store.uninstall(args[0]);break;
 default:throw Error('unsupported operator command');
 }
}catch(e){console.error(e.message);process.exitCode=1;}
