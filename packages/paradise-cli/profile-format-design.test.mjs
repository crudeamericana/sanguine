import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../../native/macos/social-local.swift',import.meta.url),'utf8');
test('hosted profile uses an editable preview first and one scrolling workspace',()=>{
 assert.match(source,/profile=stack\(\[section\("Design your profile"\)[^]*?livingIdentity,displayed,livingPreview,editable,livingDraftPreview[^]*?media,explore\],immersive:true\)/);
 assert.match(source,/let companion=stack\([^]*?\],immersive:hosted\)/);
 assert.match(source,/displayedPreviewCaption\?\.isHidden=livingPreview\.isHidden;draftPreviewCaption\?\.isHidden=livingDraftPreview\.isHidden/);
});
test('profile disclosures remain identity/route scoped and lock collapses private content',()=>{
 assert.match(source,/func toggleProfileDisclosure\(_ sender:NSButton\)\{\s*guard presentationReady,unlocked,selectedActor != nil,routeName\(\)=="profile",!busy/);
 assert.match(source,/if panel\.isHidden\{stopProfileAudio\(\)\}/);
 assert.match(source,/for \(button,panel\) in profileDisclosures\{button\.state = \.off;panel\.isHidden=true\}/);
 assert.match(source,/self\.output\.string=exact;self\.setTechnicalDetails\(true\)/);
});
test('long review text measures actual display without changing exact input or approval',()=>{
 assert.match(source,/let exact=\(currentEditor\(\) as\? NSTextView\)\?\.string \?\? stringValue/);
 assert.match(source,/field\.stringValue==exact,let tall=field\.heightRule\?\.constant,tall>60/);
 assert.match(source,/CommunityReviewField\.selfTest\(\),LivingProfileView\.selfTest\(\)/);
 assert.match(source,/"licenseText":reviewNotice\.stringValue,"attribution":reviewAttribution\.stringValue/);
 assert.match(source,/fieldLabel\("Exact license notice"\),reviewNotice,fieldLabel\("Author attribution"\),reviewAttribution/);
 assert.match(source,/guard self\.confirmLiving\(heading,exact\+"\\nDigest: "\+digest\)/);
});
