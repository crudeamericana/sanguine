import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = name => readFileSync(new URL('../../'+name,import.meta.url),'utf8');
const entry = name => 'native/macos/'+name;
const sourceFiles = ['launcher.swift','phase3-tools.swift','social-local.swift','companion.swift'];

test('every themed native entry compiles with the same generated presentation adapter',()=>{
 const typecheck=read(entry('check-swift.sh'));
 const packageProof=read(entry('prove-beta.sh'));
 for(const file of sourceFiles){
  const checkLine=typecheck.split('\n').find(line=>line.startsWith('check '+file+' '));
  const buildLine=packageProof.split('\n').find(line=>line.startsWith('swiftc ')&&line.includes('/'+file+'"'));
  assert.ok(checkLine?.includes('/paradise-theme.swift"'),file+' typecheck adapter');
  assert.ok(buildLine?.includes('/paradise-theme.swift"'),file+' package adapter');
  assert.match(read(entry(file)),/@main\s+struct\s+/u,file+' multi-source entry point');
 }
 const proof=read(entry('prove-companion.sh'));
 assert.match(proof,/swiftc[^\n]*paradise-theme\.swift[^\n]*companion\.swift[^\n]*companion-pet-view\.swift/u);
});

test('visual refactor preserves pinned compiler and isolated resource build',()=>{
 const theme=read(entry('paradise-theme.swift'));
 // The native theme is presentation only and must not gain access to host state.
 assert.doesNotMatch(theme,/\b(?:Process|URLSession|FileHandle|FileManager|SecItem|DispatchSource)\b/u);
 for (const script of ['check-swift.sh','prove-native.sh','prove-beta.sh']) assert.match(read(entry(script)),/generate-native-theme\.mjs" --check/u);
 assert.match(read(entry('prove-native.sh')),/verified official macOS arm64 Blood 0\.0\.23/u);
 assert.match(read(entry('prove-beta.sh')),/"version":"0\.0\.23"/u);
 assert.doesNotMatch(read(entry('prove-beta.sh')),/switchblade|bwasm|blood-0\.0\.26|npm install/u);
});

test('native proof executes all Canvas host-effect tests natively without weakening widget VM proof',()=>{
 const proof=read(entry('prove-native.sh'));
 assert.match(proof,/cd "\$TMP\/widget"\n"\$\{OFFLINE\[@\]\}" "\$BLOOD_BIN" test --engine vm/u);
 assert.match(proof,/cd "\$TMP\/canvas"[\s\S]*?"\$\{OFFLINE\[@\]\}" "\$BLOOD_BIN" test --engine native\n"\$\{OFFLINE\[@\]\}" "\$BLOOD_BIN" build/u);
 assert.doesNotMatch(proof,/test --engine native[^\n]*(?:\|\||--filter|--skip)/u);
});

test('native smoke invalidates scene after direct board state transitions before accessibility assertions',()=>{
 const smoke=read(entry('smoke.blood'));
 assert.match(smoke,/apply_board_projection\(mut state, board\.to_str\(\)\?\)[^\n]*\n[^\n]*\n\s*w\.invalidate\(\)\n\s*let board_frame/u);
 assert.match(smoke,/clear_board_projection\(mut state\)\n\s*w\.invalidate\(\)\n\s*let legacy_frame/u);
 assert.match(smoke,/w\.a11y\.node\(swap\) is \.Some\) \|\| \(w\.a11y\.node\(resize\) is \.Some\) \|\| \(w\.a11y\.node\(shared\) is \.Some\)/u);
});

test('Mac wrapper check matches release deployment target and native control contracts',()=>{
 assert.match(read(entry('check-swift.sh')),/-target arm64-apple-macos15\.0 -typecheck/u);
 assert.match(read(entry('paradise-search.swift')),/class ParadiseSearchPanel:NSObject,NSSearchFieldDelegate,/u);
 assert.match(read(entry('social-local.swift')),/samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:\.deviceRGB/u);
});
