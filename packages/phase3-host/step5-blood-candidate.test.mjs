import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
const candidate=join(root,'tools/blood/migrations/0.0.28');
const prepare=join(candidate,'prepare.mjs');
const source=(path)=>readFileSync(join(root,path),'utf8');
test('exact isolated Blood 0.0.28 migration inputs and overlay validate; active pin and packaging remain 0.0.23',()=>{
  assert.match(execFileSync(process.execPath,[prepare,'--verify'],{encoding:'utf8'}),/active pin unchanged/);
  assert.match(source('native/macos/package.blood'),/toolchain: "0\.0\.23"/);
  assert.match(source('tools/blood/toolchain.lock.json'),/"version": "0\.0\.23"/);
  assert.match(source('native/macos/prove-beta.sh'),/"version":"0\.0\.23"/);
  assert.doesNotMatch(source('native/macos/prove-beta.sh'),/migrations\/0\.0\.28/);
});
test('prepare copies exact optimized sources and only isolated candidate metadata, rejects an existing destination',()=>{
  const temp=mkdtempSync(join(tmpdir(),'paradise-blood-candidate-test-'));
  const dest=join(temp,'candidate');
  try{
    assert.match(execFileSync(process.execPath,[prepare,dest],{encoding:'utf8'}),/isolated 0\.0\.28 candidate prepared/);
    for(const path of ['native/macos/main.blood','native/macos/layout_tests.blood','examples/first-blood-widget/main.blood'])
      assert.equal(readFileSync(join(dest,path),'utf8'),source(path));
    const pkg=readFileSync(join(dest,'native/macos/package.blood'),'utf8');
    assert.match(pkg,/toolchain: "0\.0\.28"/);
    assert.match(pkg,/c3b7430d145ebedb7248e0b92a86780d14c8c211/);
    assert.match(pkg,/caps: \[\.Fs, \.Stdio\]/);
    assert.equal(readFileSync(join(dest,'native/macos/package.lock'),'utf8'),readFileSync(join(candidate,'native-macos/package.lock'),'utf8'));
    assert.throws(()=>execFileSync(process.execPath,[prepare,dest],{stdio:'ignore'}));
    assert.match(source('native/macos/package.blood'),/toolchain: "0\.0\.23"/);
  }finally{rmSync(temp,{recursive:true,force:true})}
});
