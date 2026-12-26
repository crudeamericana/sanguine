// Exact local upstream bundle validation, safe to run offline. No external downloads.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=fileURLToPath(new URL('../../vendor/blood/0.0.23/',import.meta.url));
const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
const lock=fs.readFileSync(new URL('../../docs/blood-manual.lock',import.meta.url),'utf8').split(/\n/).filter(l=>/^[a-f0-9]{40}  /.test(l));
const expected=new Map(lock.map(l=>[l.slice(42),l.slice(0,40)]));
if(manifest.format!=='sanguine.blood.manual.v1'||manifest.version!=='0.0.23'||manifest.sourceCommit!=='f3fc22cb0beab5bef698feaf274a7d472deb61af'||manifest.license!=='MIT'||manifest.files.length!==expected.size)throw Error('unsupported manual manifest');
let total=0;const seen=new Set();
for(const f of manifest.files){
 if(!expected.has(f.path)||seen.has(f.path)||expected.get(f.path)!==f.git_blob||!/^([a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+$/.test(f.path)||f.path.split('/').includes('..'))throw Error('file is not from approved lock');
 seen.add(f.path);
 const full=path.join(root,f.path),stat=fs.lstatSync(full);if(!stat.isFile()||stat.isSymbolicLink())throw Error('invalid manual file');
 const bytes=fs.readFileSync(full),git=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),hash=createHash('sha256').update(bytes).digest('hex');
 if(bytes.length!==f.bytes||git!==f.git_blob||hash!==f.sha256)throw Error('manual file checksum mismatch: '+f.path);
 total+=bytes.length;
}
for(const entry of Object.values(manifest.entrypoints))if(!seen.has(entry))throw Error('missing guide entrypoint');
console.log('PASS: '+seen.size+' official Blood 0.0.23 manual/skill/license files, '+total+' bytes, exact Git blob and SHA-256 digests; offline discovery ready.');
