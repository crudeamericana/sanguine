import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {makePackage} from './protocol.mjs';
const cli=fileURLToPath(new URL('./cli.mjs',import.meta.url));
test('operator inspects, explicitly approves, renders, disables, and restarts local CLI',()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'sanguine-cli-test-'));
 try {
  const pkgDir=path.join(temp,'package'),store=path.join(temp,'store');fs.mkdirSync(pkgDir);
  const bytes=makePackage({id:'fixture-widget',version:'1.0.0',title:'Fixture',license:'MIT',blocks:[{type:'value',label:'Count',resource:'sample-count'}],resources:['sample-count']});
  for(const [name,data] of [['manifest.json',bytes.manifest],['widget.json',bytes.artifact],['source.txt',bytes.source]])fs.writeFileSync(path.join(pkgDir,name),data);
  const run=(...args)=>JSON.parse(execFileSync(process.execPath,[cli,store,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
  const info=run('inspect',pkgDir);
  assert.throws(()=>run('install',pkgDir,info.digest,'-'));
  run('install',pkgDir,info.digest,'sample-count');
  assert.equal(run('render','fixture-widget','{"sample-count":"3"}').blocks[0].text,'3');
  execFileSync(process.execPath,[cli,store,'disable','fixture-widget']);
  assert.throws(()=>run('render','fixture-widget','{"sample-count":"3"}'));
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
