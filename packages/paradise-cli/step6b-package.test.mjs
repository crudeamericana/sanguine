import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,mkdir,writeFile,symlink,rename,unlink,chmod,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {inventoryApp,verifyInventory,verifyImageLayout} from '../../native/macos/bundle-inventory.mjs';
import {assertInstallName,verifyLoadCommands} from '../../native/macos/macho-audit.mjs';
import {preflightHandoff} from '../../native/macos/private-package.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
async function fixture(t){const dir=await realpath(await mkdtemp(join(tmpdir(),'p6b-')));t.after(()=>rm(dir,{force:true,recursive:true}));return dir}
async function syntheticApp(dir){
 const app=join(dir,'Paradise.app'),resources=join(app,'Contents','Resources'),bin=join(resources,'bin');
 await mkdir(bin,{recursive:true});
 for(const p of ['Contents/MacOS/Paradise',...['node','blood','blood-dev','freenet','blood-canvas','paradise','phase3-tools','sanguine-terminal','social-local','companion','node-control','chatgpt-credential'].map(x=>'Contents/Resources/bin/'+x),'Contents/Resources/python/bin/python3.13']){
  const file=join(app,p);await mkdir(dirname(file),{recursive:true});await writeFile(file,'fixture:'+p,{mode:0o755});
 }
 await symlink('python3.13',join(resources,'python','bin','python3'));
 for(const p of ['bin/std-store','bin/share','sample-package','vendor/blood/0.0.23'])await mkdir(join(resources,p),{recursive:true});
 for(const p of ['NODE-LICENSE','FREENET-LICENSE.md','RUNTIME-NOTICES.txt','RUNTIME-LOCK.json','BUILD-PROVENANCE.json','agent-manifest.json','vendor/blood/0.0.23/manifest.json'])await writeFile(join(resources,p),'fixture:'+p);
 await writeFile(join(app,'Contents','Info.plist'),'fixture plist');
 await mkdir(join(app,'Contents','_CodeSignature'));await writeFile(join(app,'Contents','_CodeSignature','CodeResources'),'fixture seal');
 return app;
}
test('exact drag-to-Applications image layout requires only app and fixed shortcut',async t=>{
 const d=await fixture(t),app=await syntheticApp(d);await symlink('/Applications',join(d,'Applications'));
 assert.equal(await verifyImageLayout(d),app);
 await writeFile(join(d,'installer.sh'),'no');await assert.rejects(verifyImageLayout(d),/only Paradise.app/);await unlink(join(d,'installer.sh'));
 await unlink(join(d,'Applications'));await symlink('/tmp',join(d,'Applications'));await assert.rejects(verifyImageLayout(d),/Invalid Applications/);
});
test('signed app inventory detects content, executable bit, path additions and relocation',async t=>{
 const d=await fixture(t),app=await syntheticApp(d),before=await inventoryApp(app);
 const relocated=join(d,'relocated');await rename(app,relocated);
 assert.deepEqual(await verifyInventory(relocated,before),{entries:before.entries.length,bytes:before.bytes});
 const file=join(relocated,'Contents/Resources/bin/node');await chmod(file,0o644);await assert.rejects(verifyInventory(relocated,before),/Missing executable/);await chmod(file,0o755);
 const exact=await readFile(file);await writeFile(file,'changed');await assert.rejects(verifyInventory(relocated,before),/differs/);await writeFile(file,exact);
 await writeFile(join(relocated,'unexpected'),'x');await assert.rejects(verifyInventory(relocated,before),/differs/);await unlink(join(relocated,'unexpected'));
 assert.equal((await verifyInventory(relocated,before)).bytes,before.bytes);
 assert.equal(Object.values(before.components).reduce((a,b)=>a+b,0),before.bytes);
});
test('inventory allows only internal relative links, rejects dangling and escaping links',async t=>{
 const d=await fixture(t),app=await syntheticApp(d),link=join(app,'Contents/Resources/python/bin/python3');
 assert.ok((await inventoryApp(app)).entries.some(x=>x.kind==='link'));
 await unlink(link);await symlink('/usr/bin/python3',link);await assert.rejects(inventoryApp(app),/Unsafe bundle symlink/);
 await unlink(link);await symlink('../../../../../outside',link);await assert.rejects(inventoryApp(app),/Unsafe bundle symlink/);
 await unlink(link);await symlink('missing',link);await assert.rejects(inventoryApp(app));
});
test('required runtime closure fails if interpreter/runtime or provenance missing',async t=>{
 const d=await fixture(t),app=await syntheticApp(d);
 await unlink(join(app,'Contents/Resources/BUILD-PROVENANCE.json'));await assert.rejects(inventoryApp(app),/Missing bundled runtime component/);
 await writeFile(join(app,'Contents/Resources/BUILD-PROVENANCE.json'),'restored');await unlink(join(app,'Contents/Resources/bin/blood-dev'));
 await assert.rejects(inventoryApp(app),/Missing bundled runtime component/);
});
const f='/tmp/Paradise.app/Contents/MacOS/Paradise',a='/tmp/Paradise.app';
const load=(os='15.0',name='/usr/lib/libSystem.B.dylib',platform='MACOS')=>`header
Load command 0
      cmd LC_BUILD_VERSION
  cmdsize 32
 platform ${platform}
    minos ${os}
      sdk 15.4
Load command 1
          cmd LC_LOAD_DYLIB
      cmdsize 56
         name ${name} (offset 24)
`;
test('Mach-O audit parses deployment and denies non-macOS, too-new or external load paths',()=>{
 assert.equal(verifyLoadCommands(load(),f,a,{executable:true}),'15.0');
 assert.equal(verifyLoadCommands(load('13.3','@loader_path/../Resources/lib.dylib'),f,a),'13.3');
 assert.throws(()=>verifyLoadCommands(load('15.1'),f,a),/newer macOS/);
 assert.throws(()=>verifyLoadCommands(load('15.0','/usr/lib/libSystem.B.dylib','IOS'),f,a),/Non-macOS/);
 assert.throws(()=>verifyLoadCommands(load('15.0','/opt/homebrew/lib/foo.dylib'),f,a),/Non-system absolute/);
 assert.throws(()=>verifyLoadCommands(load('15.0','/usr/lib/../../tmp/foo.dylib'),f,a),/Non-system absolute/);
 assert.throws(()=>verifyLoadCommands(load('15.0','@loader_path/../../../escape.dylib'),f,a),/escape/);
 assert.throws(()=>assertInstallName('@executable_path/../../../escape.dylib',f,a,{executable:true}),/escape/);
 assert.throws(()=>verifyLoadCommands('header',f,a),/Missing native macOS minimum/);
 assert.doesNotThrow(()=>assertInstallName('@loader_path',f,a,{rpath:true}));
 assert.throws(()=>assertInstallName('@loader_path',f,a));
 assert.throws(()=>verifyLoadCommands(load()+'\nLoad command 2\n cmd LC_DYLD_ENVIRONMENT\n',f,a),/Unsupported Mach-O loader/);
 assert.throws(()=>verifyLoadCommands(load('15.0','relative.dylib'),f,a),/unsupported/);
});
test('canonical driver pins unchanged official runtimes, private handoff before downloading, no install-time bootstrap',async()=>{
 const p=join(root,'native/macos'),read=x=>readFile(join(p,x),'utf8');
 const lock=JSON.parse(await read('runtime-lock.json')),blood=JSON.parse(await readFile(join(root,'tools/blood/toolchain.lock.json'),'utf8'));
 assert.equal(lock.target,'arm64-apple-macos15.0');assert.equal(lock.blood.version,blood.version);assert.equal(lock.blood.sha256,blood.assets['macos-arm64'].sha256);
 assert.equal(lock.node.version,'24.24.0');assert.equal(lock.python.version,'3.13.18');assert.equal(lock.freenet.version,'1.0.0');
 const driver=await read('build-private-dmg.sh'),fetcher=await read('fetch-runtime.sh'),proof=await read('prove-beta.sh');
 assert.ok(driver.indexOf('preflightHandoff(')<driver.indexOf('fetch-runtime.sh'));
 assert.match(fetcher,/--proto '=https' --proto-redir '=https'/);assert.match(fetcher,/shasum -a 256 -c -/);
 assert.match(driver,/status --porcelain --untracked-files=all/);assert.match(driver,/test "\$\(uname -s\)" = Darwin/);
 assert.match(proof,/ln -s \/Applications "\$TMP\/build\/Applications"/);
 assert.match(proof,/LSMinimumSystemVersion<\/key><string>15\.0/);
 assert.match(proof,/hdiutil verify "\$TMP\/Paradise.dmg"/);
 assert.match(proof,/codesign --verify --deep --strict "\$MOUNT\/Paradise.app"/);
 assert.match(proof,/bundle-inventory\.mjs" compare "\$\(cd "\$MOUNT\/Paradise.app"/);
 assert.match(proof,/bundle-inventory\.mjs" compare "\$\(cd "\$INST"/);
 assert.match(proof,/SANGUINE_EXPECTED_SOURCE_SHA/);assert.doesNotMatch(await read('launcher.swift'),/fetch-runtime|build-private-dmg|curl\s|brew install/i);
});
test('private build preflight refuses aliases and existing output before work',async t=>{
 const d=await fixture(t),out=join(d,'out');await mkdir(out,{mode:0o700});
 assert.equal((await preflightHandoff(out)).target,join(out,'Paradise.dmg'));
 await symlink(out,join(d,'alias'));await assert.rejects(preflightHandoff(join(d,'alias')),/Canonical/);
 await writeFile(join(out,'Paradise.dmg'),'existing');await assert.rejects(preflightHandoff(out),/already exists/);
});

test('Mach-O bare self-identity is not permission to load a bare dependency',()=>{
 const dylib=join(a,'Contents/Resources/python/lib/libitcl4.3.9.dylib');
 const id=load('15.0','libitcl4.3.9.dylib').replace('LC_LOAD_DYLIB','LC_ID_DYLIB');
 assert.equal(verifyLoadCommands(id,dylib,a),'15.0');
 assert.throws(()=>verifyLoadCommands(load('15.0','libitcl4.3.9.dylib'),dylib,a),/unsupported/);
 assert.throws(()=>verifyLoadCommands(id.replace('libitcl4.3.9.dylib','other.dylib'),dylib,a),/unsupported/);
});
