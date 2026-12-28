import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,mkdirSync,symlinkSync,realpathSync,chmodSync,lstatSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url));
test('native package allowlist includes only production local social dependency closure, no fixtures',()=>{
 const script=readFileSync(join(root,'native/macos/prove-beta.sh'),'utf8'),launcher=readFileSync(join(root,'native/macos/launcher.swift'),'utf8');
 const match=script.match(/cp "\$ROOT\/packages\/social-network\/"\{([^}]+)\}\.mjs "\$RES\/packages\/social-network\/"/);
 assert.ok(match,'explicit social module allowlist');const list=match[1].split(',').map(x=>x+'.mjs'),set=new Set(list);assert.equal(set.size,list.length);
 for(const required of ['native-local-bridge.mjs','vault.mjs','private-state.mjs','local-social-host.mjs','graph.mjs'])assert.ok(set.has(required));
 for(const name of list){assert.doesNotMatch(name,/fixture|test|preview|proof|personhood|peer-exchange/i);const src=readFileSync(join(root,'packages/social-network',name),'utf8');for(const m of src.matchAll(/from\s+['"]\.\/([^'"]+\.mjs)['"]/g))assert.ok(set.has(m[1]),name+' missing '+m[1]);}
 assert.match(script,/social-local\.swift/);assert.match(launcher,/openSocialLocal/);assert.match(launcher,/native-local-bridge\.mjs/);assert.doesNotMatch(launcher,/social-network\/preview\.mjs/);
});

test('QA proof binaries and browser proof script are not included in installed package',()=>{
 const script=readFileSync(join(root,'native/macos/prove-beta.sh'),'utf8');
 assert.doesNotMatch(script,/cp[^\n]*\{native-smoke,first-widget\}/);
 assert.doesNotMatch(script,/\$R\/bin\/(native-smoke|first-widget)/);
 assert.match(script,/\$SANGUINE_NATIVE_OUTPUT\/native-smoke/);assert.match(script,/\$SANGUINE_NATIVE_OUTPUT\/first-widget/);
 assert.match(script,/-name "prove\.mjs"/);
 assert.match(script,/stat -f "Compressed DMG bytes: %z"/);
 assert.match(script,/du -sk "\$RES"\/\*/);
});

test('installed terminal smoke receives the same canonical resource root as launcher',()=>{
 const script=readFileSync(join(root,'native/macos/prove-beta.sh'),'utf8');
 const terminal=readFileSync(join(root,'native/macos/terminal.swift'),'utf8');
 assert.match(script,/R="\$\(cd "\$INST\/Contents\/Resources" && pwd -P\)"/);
 assert.match(script,/--pty-smoke "\$STATE\/terminal" "\$R\/bin\/paradise"/);
 assert.match(terminal,/\(cliPath as NSString\)\.deletingLastPathComponent==binPath/);
});

test('POSIX path normalization model and staged installed terminal smoke keep strict authority',()=>{
 const launcher=readFileSync(join(root,'native/macos/launcher.swift'),'utf8'),terminal=readFileSync(join(root,'native/macos/terminal.swift'),'utf8'),script=readFileSync(join(root,'native/macos/prove-beta.sh'),'utf8');
 for(const source of [launcher,terminal])assert.match(source,/realpath\(value,nil\)/);
 assert.match(terminal,/canonicalPath\(path\)==path/);assert.match(terminal,/st\.st_uid != getuid\(\)/);assert.match(terminal,/st\.st_mode & 0o777\) != 0o700/);
 assert.match(terminal,/cliPath==args\[1\]/);assert.match(terminal,/refusePreflight\("cli-sibling"\)/);
 assert.match(launcher,/\(st\.st_mode & mode_t\(S_IFMT\)\)==mode_t\(S_IFDIR\)/);
 assert.match(launcher,/--window-smoke/);assert.match(terminal,/panel\.window\.isVisible,panel\.shellStopped/);
 for(const stage of ['owner-terminal-directory','cli-path-canonical','cli-sibling'])assert.ok(script.includes('expect_terminal_refusal '+stage));
 const fixture=mkdtempSync(join(tmpdir(),'paradise-terminal-path-'));try{
  const parent=realpathSync.native(fixture),owner=join(parent,'terminal'),alias=join(parent,'alias');
  mkdirSync(owner,{mode:0o700});symlinkSync(owner,alias);
  assert.equal(realpathSync.native(owner),owner);assert.notEqual(realpathSync.native(alias),alias);assert.equal(lstatSync(alias).isSymbolicLink(),true);
  chmodSync(owner,0o755);assert.notEqual(lstatSync(owner).mode&0o777,0o700);chmodSync(owner,0o700);
  assert.equal(lstatSync(owner).mode&0o777,0o700);
  const bin=join(parent,'bin'),other=join(parent,'other');mkdirSync(bin,{mode:0o700});mkdirSync(other,{mode:0o700});
  const cli=join(bin,'paradise'),wrong=join(other,'paradise');writeFileSync(cli,'fixture',{mode:0o700});writeFileSync(wrong,'fixture',{mode:0o700});
  assert.equal(dirname(realpathSync.native(cli)),bin);assert.notEqual(dirname(realpathSync.native(wrong)),bin);
 }finally{rmSync(fixture,{recursive:true,force:true})}
});

test('living profile ships fixed native renderer and reviewed data-only module without optional runtime',()=>{
 const script=readFileSync(join(root,'native/macos/prove-beta.sh'),'utf8'),check=readFileSync(join(root,'native/macos/check-swift.sh'),'utf8'),launcher=readFileSync(join(root,'native/macos/launcher.swift'),'utf8');
 assert.match(script,/social-local\.swift" "\$ROOT\/native\/macos\/living-profile-view\.swift"/);
 assert.match(script,/--living-profile-self-test/);assert.match(check,/living-profile-view\.swift/);
 assert.match(launcher,/func openAppearance\(\)\{openSocial\("profile"\)\}/);
 assert.match(launcher,/owner\+"\/local-social",route,owner\+"\/app-store"/);
 assert.doesNotMatch(script,/install-blood|blood-cages|blood-wasm|blood-factory/);
});

test('companion renderer is shared by fixed native entry points; trusted heartbeat module is packaged without external assets',()=>{
 const script=readFileSync(join(root,'native/macos/prove-beta.sh'),'utf8'),check=readFileSync(join(root,'native/macos/check-swift.sh'),'utf8'),comp=readFileSync(join(root,'native/macos/companion.swift'),'utf8');
 assert.match(script,/companion\.swift" "\$ROOT\/native\/macos\/companion-pet-view\.swift"/);
 assert.match(script,/social-local\.swift" "\$ROOT\/native\/macos\/living-profile-view\.swift" "\$ROOT\/native\/macos\/companion-pet-view\.swift"/);
 assert.match(script,/mcp-local,heartbeat,local-bridge/);assert.match(script,/--companion-pet-self-test/);
 assert.match(check,/check companion\.swift.*companion-pet-view\.swift/);
 assert.match(comp,/heartbeatTimer=Timer.scheduledTimer\(withTimeInterval:30,repeats:false/);
 assert.doesNotMatch(script,/dropet|steam-sdk|blood-cages/);
 const renderer=readFileSync(join(root,'native/macos/companion-pet-view.swift'),'utf8');assert.match(renderer,/private var petAppearance=Appearance\.initial/);assert.doesNotMatch(renderer,/\bvar appearance\s*=/);
});
