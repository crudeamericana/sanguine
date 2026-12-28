import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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
 assert.match(terminal,/cli\.deletingLastPathComponent\(\)\.path==bin\.path/);
});
