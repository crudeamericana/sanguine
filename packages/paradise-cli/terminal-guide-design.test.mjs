import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8');
const l=read('native/macos/launcher.swift'),t=read('native/macos/terminal.swift'),c=read('native/macos/companion.swift');
test('guide remains a read-only Settings context with fixed bounded bundled files and no executable links',()=>{
 const part=l.slice(l.indexOf('private func buildGuidePage()'),l.indexOf('@objc func openCompanion()'));
 assert.match(l,/if settingsOpen,guideOpen,let guide=guidePage\{visible\.append\(guide\)\}/);
 assert.match(part,/guideText\.isEditable=false;guideText\.isSelectable=true;guideText\.isRichText=false;guideText\.isAutomaticLinkDetectionEnabled=false/);
 assert.match(part,/guard guideTopics\.indices\.contains\(index\),let root=canonicalPath\(resources\.path\)/);
 assert.match(part,/guard canonicalPath\(path\)==path/);
 assert.match(part,/info\.st_size<=65536/);
 assert.match(part,/handle\.read\(upToCount:65537\)/);
 assert.match(part,/let raw=guideRaw\.state == \.on/);
 assert.doesNotMatch(part,/NSWorkspace\.shared\.open|Process\(|URLSession|WKWebView|runModal\(/);
 assert.match(part,/guideOpen=false;routeGeneration &\+= 1;renderNavigation\(\);scrollRouteToTop\(\)/);
 assert.match(part,/window\.makeFirstResponder\(manual\)/);
});
test('terminal presentation stays stopped and explicit confirmation defaults to Cancel',()=>{
 assert.match(t,/var stoppedPresentationReady:Bool\{sessionState\.stringValue=="Stopped · no shell running" && !input\.isEnabled && !sendButton\.isEnabled/);
 assert.match(t,/let cancel=a\.addButton\(withTitle:"Cancel"\);cancel\.keyEquivalent="\\r";let confirm=a\.addButton\(withTitle:"Start"\);confirm\.keyEquivalent=""/);
 assert.match(t,/guard a\.runModal\(\) == \.alertSecondButtonReturn,!terminateWhenStopped/);
 assert.match(t,/guard sendButton\.isEnabled,pid>0,master>=0,stopAt==nil else\{return\}/);
 assert.match(t,/panel\.shellStopped,panel\.idleWithoutPolling,panel\.stoppedPresentationReady/);
 assert.match(t,/\(deny network\*\)/);
});
test('companion demo clearly labels decorative-only preview and clears prompt grants on fixture selection',()=>{
 const part=c.slice(c.indexOf('final class Companion: NSObject'),c.indexOf('final class PanelApplicationDelegate'));
 assert.match(part,/petPreview\.setDecorativeAppearance\(cosmetics:CompanionPetView\.freeRecipe/);
 assert.match(part,/grant\.setAccessibilityLabel\("Allow synthetic workspace summary for this prompt only"\)/);
 assert.match(part,/func demoSelectionChanged\(\)\{\s*guard !busy else\{return\}\s*connected=false;grant\.state = \.off/);
 assert.match(part,/guard let bridge=bridge, !busy,connect\.isEnabled else \{ return \}/);
 assert.match(part,/guard let bridge=bridge, !busy, connected,send\.isEnabled/);
 assert.match(part,/let grants = grant\.state == \.on \? \["workspace\.summary"\] : \[\]\s*grant\.state = \.off/);
});
