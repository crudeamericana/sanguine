import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,mkdir,readFile,writeFile,lstat,readdir,rename,symlink,unlink,chmod,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {retainPackage} from '../../native/macos/private-package.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const hash=b=>createHash('sha256').update(b).digest('hex');
async function fixture(t){
 const d=await realpath(await mkdtemp(join(tmpdir(),'paradise-package-')));
 t.after(()=>rm(d,{recursive:true,force:true}));return d;
}
test('real production resource staging and packaged CLI work without repository imports; bad closure fails',async t=>{
 const d=await fixture(t),resources=join(d,'Resources'),owner=join(d,'owner');
 await mkdir(resources,{mode:0o700});await mkdir(owner,{mode:0o700});
 const staged=spawnSync('bash',[join(root,'native/macos/prove-beta.sh'),'--stage-resources',resources],{encoding:'utf8',timeout:30000});
 assert.equal(staged.status,0,staged.stderr);assert.match(staged.stdout,/Verified package JavaScript closure/);
 const execute=(args)=>spawnSync(process.execPath,[join(resources,'packages/paradise-cli/main.mjs'),...args],{env:{PATH:'/usr/bin:/bin',PARADISE_HOME:owner},encoding:'utf8',timeout:10000});
 assert.equal(execute(['help']).status,0);const status=execute(['status']);assert.equal(status.status,0,status.stderr);assert.match(status.stdout,/PARADISE · local workspace/);
 const verify=()=>spawnSync(process.execPath,['--experimental-vm-modules',join(root,'native/macos/verify-package.mjs'),resources],{encoding:'utf8',timeout:10000});
 const dependency=join(resources,'packages/app-framework/protocol.mjs'),held=join(d,'held.mjs');
 await rename(dependency,held);let v=verify();assert.notEqual(v.status,0);assert.match(v.stderr,/Missing packaged dependency/);
 await symlink(held,dependency);v=verify();assert.notEqual(v.status,0);assert.match(v.stderr,/regular file/);
 await unlink(dependency);await rename(held,dependency);assert.equal(verify().status,0);
 const leaked=join(resources,'packages/agent-host/leaked.test.mjs');await writeFile(leaked,'export {};');v=verify();assert.notEqual(v.status,0);assert.match(v.stderr,/QA or optional artifact leaked/);
 await unlink(leaked);assert.equal(verify().status,0);
 // A foreign dependency must fail before signing rather than become an implicit dependency.
 const bridge=join(resources,'packages/paradise-cli/main.mjs');
 await writeFile(bridge,(await readFile(bridge,'utf8'))+'\nimport "unreviewed-package";\n');
 v=verify();assert.notEqual(v.status,0);assert.match(v.stderr,/Nonlocal package import/);
});
test('explicit private package handoff checks bytes, private mode, canonical location and never overwrites',async t=>{
 const d=await fixture(t),dest=join(d,'dest'),source=join(d,'build.dmg'),body=Buffer.from('synthetic QA package bytes');
 await mkdir(dest,{mode:0o700});await writeFile(source,body,{mode:0o600});
 assert.deepEqual(await retainPackage(source,dest,hash(body)),{bytes:body.length,sha256:hash(body)});
 const target=join(dest,'Paradise.dmg');assert.deepEqual(await readFile(target),body);assert.equal((await lstat(target)).mode&0o777,0o600);
 assert.deepEqual(await readdir(dest),['Paradise.dmg']);
 await assert.rejects(retainPackage(source,dest,hash(body)),/already exists/);assert.deepEqual(await readFile(target),body);
});
test('private handoff denies changed source, alias, broad directory and dangling output, without residue',async t=>{
 const d=await fixture(t),dest=join(d,'dest'),source=join(d,'build.dmg'),body=Buffer.from('fixture');
 await mkdir(dest,{mode:0o700});await writeFile(source,body,{mode:0o600});
 await assert.rejects(retainPackage(source,dest,hash('changed')),/bytes changed/);assert.deepEqual(await readdir(dest),[]);
 const alias=join(d,'alias');await symlink(dest,alias);
 await assert.rejects(retainPackage(source,alias,hash(body)),/Canonical/);
 await chmod(dest,0o755);await assert.rejects(retainPackage(source,dest,hash(body)),/Owner-only/);await chmod(dest,0o700);
 const sourceAlias=join(d,'sourcealias');await symlink(source,sourceAlias);
 await assert.rejects(retainPackage(sourceAlias,dest,hash(body)));assert.deepEqual(await readdir(dest),[]);
 const target=join(dest,'Paradise.dmg');await symlink(join(d,'not-existing'),target);
 await assert.rejects(retainPackage(source,dest,hash(body)),/already exists/);assert.equal((await lstat(target)).isSymbolicLink(),true);
});
test('concurrent private export has exactly one race-safe winner',async t=>{
 const d=await fixture(t),dest=join(d,'dest'),a=join(d,'a.dmg'),b=join(d,'b.dmg');
 await mkdir(dest,{mode:0o700});await writeFile(a,'a');await writeFile(b,'b');
 const winners=await Promise.allSettled([retainPackage(a,dest,hash('a')),retainPackage(b,dest,hash('b'))]);
 assert.equal(winners.filter(x=>x.status==='fulfilled').length,1);assert.deepEqual(await readdir(dest),['Paradise.dmg']);
 const bytes=await readFile(join(dest,'Paradise.dmg'));assert.equal(hash(bytes),winners.find(x=>x.status==='fulfilled').value.sha256);
});

test('native entry preserves explicit consent and provides single-action termination and child error feedback', async()=>{
 const launcher=await readFile(join(root,'native/macos/launcher.swift'),'utf8');
 const terminal=await readFile(join(root,'native/macos/terminal.swift'),'utf8');
 assert.match(launcher,/title:"Open Canvas"/);
 assert.match(launcher,/title:"Choose a template"/);
 assert.match(launcher,/title:"Approve and install sample widget"/);
 assert.match(launcher,/self\.children\[id\] === finished/);
 assert.match(launcher,/finished\.terminationStatus != 0/);
 assert.match(terminal,/if pid>0\{terminateGracefully\(\);status\.stringValue="Stopping shell and closing…";return false\}/);
 assert.match(terminal,/guard a\.runModal\(\) == \.alertSecondButtonReturn,!terminateWhenStopped/);
 assert.doesNotMatch(terminal,/Close again when stopped/);
});
