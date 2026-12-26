// Package exact bounded output from the reviewed, locally compiled Step 9 fixture.
// Never executes supplied source or artifact. The host validates before install.
import fs from 'node:fs';
import path from 'node:path';
import {makePackage,inspectPackage,canonical,sha256,MAX_ARTIFACT,MAX_SOURCE} from '../../packages/app-framework/protocol.mjs';
const [sourcePath,artifactPath,outputDir]=process.argv.slice(2);
function read(file,limit){const s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.size>limit)throw Error('invalid file');return fs.readFileSync(file);}
if(!sourcePath||!artifactPath||!outputDir)throw Error('usage: package-widget.mjs <blood source> <actual stdout JSON> <new package dir>');
const source=read(sourcePath,MAX_SOURCE),artifact=read(artifactPath,MAX_ARTIFACT);
const parsed=JSON.parse(artifact.toString('utf8'));
if(parsed.format!=='sanguine.widget.v1'||!Array.isArray(parsed.blocks)||artifact.toString('utf8')!==canonical(parsed)+'\n')throw Error('compiler output must be exact canonical data-only widget JSON plus newline');
const generated=makePackage({id:'first-blood-widget',version:'0.1.0',title:'First Blood Widget',license:'UNLICENSED (local proof only)',sourceKind:'blood',source,blocks:parsed.blocks,resources:[]});
if(!Buffer.from(generated.artifact).equals(artifact))throw Error('artifact bytes differ from verified output');
const p=inspectPackage(generated);
fs.mkdirSync(outputDir,{mode:0o700});
for(const [name,data] of [['source.txt',source],['widget.json',artifact],['manifest.json',generated.manifest]])fs.writeFileSync(path.join(outputDir,name),data,{flag:'wx',mode:0o600});
console.log(JSON.stringify({manifestDigest:p.digest,sourceSha256:sha256(source),widgetSha256:sha256(artifact),resources:p.resources}));
