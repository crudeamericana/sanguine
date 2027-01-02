import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=n=>readFileSync(new URL('../../native/macos/'+n,import.meta.url),'utf8');
const shell=read('launcher.swift'),canvas=read('phase3-tools.swift');
test('native source list uses original three controls, semantic state and native keyboard activation',()=>{
 assert.match(shell,/private final class ParadiseSourceButton:NSButton/);
 assert.match(shell,/button\.target=self;button\.action=#selector\(selectArea\(_:\)\);button\.setAccessibilityLabel\(button\.title\)/);
 assert.match(shell,/button\.keyEquivalent=key;button\.keyEquivalentModifierMask = \.command/);
 assert.match(shell,/button\.updateSelection\(active\)/);
 assert.match(shell,/let color=active \? ParadiseTheme\.heading:ParadiseTheme\.text/);
 assert.match(shell,/NSColor\.keyboardFocusIndicatorColor\.setStroke\(\);focus\.lineWidth=2/);
 assert.match(shell,/NSImage\(systemSymbolName:symbol,accessibilityDescription:nil\)/);
});
test('glass is confined to one native search control, gated by SDK runtime and system accessibility',()=>{
 assert.match(shell,/#if compiler\(>=6\.2\)\s*if #available\(macOS 26\.0, \*\)/);
 assert.match(shell,/shouldGlass = !preferences\.accessibilityDisplayShouldReduceTransparency && !preferences\.accessibilityDisplayShouldIncreaseContrast && !preferences\.accessibilityDisplayShouldReduceMotion/);
 assert.match(shell,/glass\.contentView=control;surface=glass/);
 assert.match(shell,/solid\.addSubview\(control\);surface=solid/);
 assert.match(shell,/NSWorkspace\.accessibilityDisplayOptionsDidChangeNotification/);
 assert.match(shell,/let searchChrome=ParadiseGlassControl\(searchButton\)/);
 assert.equal([...shell.matchAll(/ParadiseGlassControl\(searchButton\)/g)].length,1);
 assert.doesNotMatch(canvas,/NSGlassEffectView/);
});
test('Canvas presents actual private tool count and grouped creative controls without duplicate state',()=>{
 assert.match(canvas,/boardSummary\.stringValue=boardRevision==nil \? "Private · preparing workspace" : \(boardDraftMode \? "Private shared draft":"Private · \\\(visibleBoard\.count\)/);
 assert.match(canvas,/CanvasWorkflowSection\("Arrange & history",views:arrangeViews\),create=CanvasWorkflowSection\("Create & review",views:createViews\),share=CanvasWorkflowSection\("Share & appearance",views:exportViews\)/);
 assert.match(canvas,/line\(\[newLiteral,addCreate,openArrangeWorkflow,openShareWorkflow,boardSummary\]\)/);
 assert.match(canvas,/revealWorkflow\(createWorkflow\);window\.makeFirstResponder\(canvasTitle\)/);
 assert.match(canvas,/let unchangedSaved=lastSavedLiteral != nil && canvasLiteralForm\(\)==lastSavedLiteral/);
 assert.match(canvas,/if canvasReview==nil,!canvasCandidate,[^]*?canvasID\.stringValue="tool-"\+String\(UUID\(\)\.uuidString\.lowercased\(\)\.prefix\(12\)\)/);
 assert.match(canvas,/if placed,self\.hosted,self\.contentSurface\.window===self\.window\{\s*self\.createWorkflow\?\.setExpanded\(false\)/);
 assert.match(canvas,/canvasState\.stringValue="Draft edited · preview before review"/);
 assert.match(canvas,/guard contentHeight\.isFinite,contentHeight>=0,contentHeight<=20000 else\{return\}/);
});
test('offline preview is embedded in the hosted route, keeps standalone fallback and strict local WebKit boundaries',()=>{
 assert.match(canvas,/window=hosted \? nil:NSPanel\(/);
 assert.match(canvas,/config\.websiteDataStore = \.nonPersistent\(\)/);
 assert.match(canvas,/config\.defaultWebpagePreferences\.allowsContentJavaScript=false/);
 assert.match(canvas,/config\.preferences\.javaScriptCanOpenWindowsAutomatically=false/);
 assert.match(canvas,/static func permits\(_ url:URL\?\)->Bool \{url\?\.absoluteString=="about:blank"\}/);
 assert.match(canvas,/let preview=LocalWebPreview\(hosted:hosted\);webPreview=preview/);
 assert.match(canvas,/inlineWebPreviewSlot\.addArrangedSubview\(preview\.contentSurface\)/);
 assert.match(canvas,/if visibleTab==WorkspaceRoute\.browser\.index\{webPreview\?\.stop\(\)\}/);
 assert.match(canvas,/if visible\{refreshHostedSearchSnapshot\(\)\}else\{pendingHostedRemixGeneration=nil;webPreview\?\.stop\(\);clearLibraryPresentation\(\);closeSelectedReader\(\)\}/);
 assert.match(canvas,/guard let preview=webPreview,preview\.window==nil,preview\.contentSurface\.window===window/);
 assert.match(shell,/l\.openBrowser\(\);guard l\.hostedOfflinePreviewSelfTest\(\),l\.window\.contentView===shell,l\.children\["workspace tools"\]==nil/);
});
