import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolveTheme,resolveNativeTheme,contrastRatio,DEFAULT_ACCENT,NATIVE_THEME_VERSION} from './design.mjs';
import {generatedFiles,renderBloodBlock,replaceBloodBlock,START,END} from '../../tools/design/generate-native-theme.mjs';

test('native chrome uses the reviewed Sanguine foundation and readable semantic tokens',()=>{
  assert.equal(NATIVE_THEME_VERSION,1);
  for(const appearance of ['light','dark']){
    const base=resolveTheme({appearance}), native=resolveNativeTheme({appearance}), c=native.colors;
    for(const key of ['background','surface','text','secondary','border','focus','accent','onAccent'])
      assert.equal(c[key],base.colors[key]);
    assert.equal(c.accent,DEFAULT_ACCENT);
    assert.equal(c.heading,appearance==='dark'?'#F0A6B3':'#8C1D2C');
    assert.equal(c.accentText,c.heading);
    for(const surface of [c.background,c.surface]){
      for(const key of ['text','secondary','accentText','heading','success','warning','error','info'])
        assert.ok(contrastRatio(c[key],surface)>=4.5,appearance+': '+key);
      for(const key of ['focus','border']) assert.ok(contrastRatio(c[key],surface)>=3,appearance+': '+key);
    }
    assert.ok(contrastRatio(c.onAccent,c.accent)>=4.5);
    assert.equal(new Set([c.success,c.warning,c.error,c.info,c.accent]).size,5);
    assert.deepEqual(Object.values(native.spacing),[4,8,12,16,24,32]);
    assert.equal(native.type.heading,28);assert.equal(native.type.title,20);
    assert.equal(native.minimumControlSize,44);assert.equal(native.radius,12);
    assert.ok(Object.isFrozen(native)&&Object.isFrozen(native.colors)&&Object.isFrozen(native.spacing)&&Object.isFrozen(native.type)&&Object.isFrozen(native.motion));
  }
});

test('native theme is presentation-only with a reduced-motion default',()=>{
  assert.equal(resolveNativeTheme().appearance,'dark');
  assert.deepEqual(resolveNativeTheme().motion,{crossfadeMs:0,overlayMs:0});
  assert.deepEqual(resolveNativeTheme({reducedMotion:false}).motion,{crossfadeMs:150,overlayMs:200});
  // Keep the old data-only widget design response and motion contract unchanged.
  assert.deepEqual(resolveTheme({reducedMotion:false}).motionMs,140);
  for(const p of [null,[],{appearance:'system'},{appearance:0},{reducedMotion:'false'},
      {accent:'#FFFFFF'},{density:'compact'},{capabilities:['network']},{version:2},
      {[Symbol('unexpected')]:true},Object.create({appearance:'light'}),
      {get appearance(){throw new Error('accessor executed')}}])
    assert.throws(()=>resolveNativeTheme(p),/preferences|unknown|accessors|appearance|motion/);
  const hidden=Object.defineProperty({},'appearance',{get(){throw new Error('hidden accessor executed')}});
  assert.throws(()=>resolveNativeTheme(hidden),/accessors/);
  const hiddenAuthority=Object.defineProperty({},'authority',{value:'all'});
  assert.throws(()=>resolveNativeTheme(hiddenAuthority),/unknown/);
});

test('generated Swift and Blood projections exactly match canonical tokens',()=>{
  for(const [path,expected] of generatedFiles()) assert.equal(readFileSync(path,'utf8'),expected,path);
  const blood=readFileSync(new URL('../../native/macos/main.blood',import.meta.url),'utf8');
  const swift=readFileSync(new URL('../../native/macos/paradise-theme.swift',import.meta.url),'utf8');
  assert.ok(blood.includes(renderBloodBlock()));
  const withoutGenerated=blood.split(START)[0]+blood.split(END)[1];
  for(const name of ['background','surface','text','secondary','border','heading','radius','title_size','heading_size','space_sm','space_md','space_lg','space_xl'])
    assert.ok(withoutGenerated.includes('theme_'+name+'('),name+' must be consumed');
  assert.ok(swift.includes('appearance.bestMatch(from: [.aqua, .darkAqua])'));
  assert.ok(swift.includes('static func explicit(_ role: ColorRole, light: Bool) -> NSColor'));
  assert.ok(swift.includes('case .heading: return light ? color(140, 29, 44) : color(240, 166, 179)'));
});

test('generator updates only its single bounded source block and refuses malformed markers',()=>{
  const sample='prefix\n'+START+'\nstale\n'+END+'\nsuffix';
  const updated=replaceBloodBlock(sample);
  assert.equal(updated,'prefix\n'+renderBloodBlock()+'\nsuffix');
  assert.equal(replaceBloodBlock(updated),updated);
  for(const malformed of ['',START,END+'\n'+START,START+'\n'+END+'\n'+END,START+'\n'+START+'\n'+END])
    assert.throws(()=>replaceBloodBlock(malformed),/one ordered generated theme block/);
});
