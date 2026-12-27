import test from 'node:test';
import assert from 'node:assert/strict';
import {createCosmetics,cosmeticCatalog} from './cosmetics.mjs';
const a='a'.repeat(64),b='b'.repeat(64);
const setup=()=>{const earned=new Map(),c=createCosmetics({getEntitlements:actor=>earned.get(actor)??[]}),base=cosmeticCatalog().defaults;return {earned,c,base}};
test('free palette, banner and pet cosmetics, private by default and no trust claims',()=>{
 const {c,base}=setup();assert.equal(c.profile(a,b),null);assert.equal(c.profile(a,null),null);
 const p=c.select(a,{...base,palette:'paper',banner:'ribbon',petColor:'rose',accessory:'bow',publicProfile:true});
 assert.equal(p.assets.palette.background,'#FFF9F7');assert.equal(p.assets.accessory.shape,'bow');
 const pub=c.profile(a,b);assert.equal(pub.scope,'cosmetic-only');assert.equal(Object.hasOwn(pub,'selected'),false);assert.equal(Object.hasOwn(pub,'available'),false);
 assert.equal(Object.hasOwn(pub,'verified'),false);
});
test('earned cosmetic IDs require trusted evidence, never supplied by preferences; no cross-actor entitlement',()=>{
 const {c,base,earned}=setup();assert.throws(()=>c.select(a,{...base,badge:'maker'}),/not earned/);
 assert.throws(()=>c.select(a,{...base,earned:['first-publish']}),/unknown or missing/);
 earned.set(a,['first-publish','first-reviewed-fork']);const p=c.select(a,{...base,badge:'maker',accessory:'scarf'});
 assert.equal(p.assets.badge.shape,'star');assert.throws(()=>c.select(b,{...base,badge:'maker'}),/not earned/);
 assert.throws(()=>c.select(a,{...base,accessory:'https://example.invalid/pet.svg'}),/unknown cosmetic ID/);
 assert.throws(()=>c.select(a,{...base,badge:'<script>bad</script>'}),/unknown cosmetic ID/);
});
test('checkpoint restores choices but no entitlements; subsequent evidence recovers selected cosmetic',()=>{
 const {c,base,earned}=setup();earned.set(a,['first-retention']);c.select(a,{...base,badge:'keeper',petColor:'leaf'});
 const saved=c.checkpoint(),restored=createCosmetics({getEntitlements:x=>earned.get(x)??[]});
 restored.restore(saved);assert.equal(restored.profile(a).assets.badge.shape,'leaf');assert.deepEqual(restored.checkpoint(),saved);
 earned.delete(a);const held=restored.profile(a);assert.equal(held.assets.badge.shape,'none');assert.equal(held.selected.badge,'keeper');
 earned.set(a,['first-retention']);assert.equal(restored.profile(a).assets.badge.shape,'leaf');
 const malicious=structuredClone(saved);malicious.records[0].earned=['first-publish'];assert.throws(()=>restored.restore(malicious),/unknown or missing/);
 assert.equal(restored.profile(a).selected.badge,'keeper');
});
test('reduced motion, hide pet, hide cosmetics and mutable response isolation',()=>{
 const {c,base,earned}=setup();earned.set(a,['first-publish']);let p=c.select(a,{...base,badge:'maker',animation:'celebrate'});
 assert.equal(p.assets.animation.kind,'still');
 p=c.select(a,{...base,badge:'maker',animation:'celebrate',reducedMotion:false});
 assert.equal(p.assets.animation.kind,'bounce');assert.equal(p.assets.animation.maxRepeats,1);
 p.assets.animation.kind='script';assert.equal(c.profile(a).assets.animation.kind,'bounce');
 p=c.select(a,{...base,hidePet:true,animation:'celebrate',reducedMotion:false});assert.equal(Object.hasOwn(p.assets,'animation'),false);
 p=c.select(a,{...base,badge:'maker',hideCosmetics:true});assert.equal(p.assets.badge.shape,'none');assert.equal(p.selected.badge,'maker');
});
test('bounded and strict restore, no arbitrary profile IDs or credential fields',()=>{
 const {c,base}=setup();assert.throws(()=>c.select('bad',base),/actor ID/);
 assert.throws(()=>c.select(a,{...base,permission:'admin'}),/unknown or missing/);
 c.select(a,base);const saved=c.checkpoint();assert.throws(()=>c.restore({format:saved.format,records:[...saved.records,...saved.records]}),/duplicate/);
 assert.deepEqual(c.checkpoint(),saved);const x=cosmeticCatalog();x.catalog.palette[0].value.background='changed';assert.equal(c.profile(a).assets.palette.background,'#191317');
});
