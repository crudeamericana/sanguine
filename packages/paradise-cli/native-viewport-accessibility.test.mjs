import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=n=>readFileSync(new URL('../../native/macos/'+n,import.meta.url),'utf8');
const shell=read('launcher.swift'),canvas=read('phase3-tools.swift'),community=read('social-local.swift');
test('native Tab traversal is observed after normal dispatch, only within the mounted current route',()=>{
 assert.match(shell,/super\.sendEvent\(event\)\s*if event\.type == \.keyDown,event\.keyCode == 48\{afterKeyboardTraversal\?\(\)\}/);
 assert.match(shell,/window\.afterKeyboardTraversal=\{\[weak self\] in self\?\.revealFocusedRouteControl\(\)\}/);
 assert.match(shell,/guard window\.attachedSheet==nil,let document=routeScroll\.documentView/);
 assert.match(shell,/editor\.isFieldEditor\{\s*target=editor\.delegate as\? NSView/);
 assert.match(shell,/view\.window===window,view\.isDescendant\(of:document\),\s*!view\.isHiddenOrHasHiddenAncestor/);
 assert.match(shell,/document\.convert\(outer\.bounds,from:outer\)\.insetBy\(dx:0,dy:-8\)/);
});
test('hosted board resizes within bounded viewport while standalone and normalized geometry remain independent',()=>{
 assert.match(shell,/func windowDidResize\(_ notification:Notification\)\{refreshCanvasViewport\(\);refreshGuideViewport\(\)\}/);
 assert.match(shell,/guard !settingsOpen,area == \.workspace,let panel=inlinePanel,let surface=inlineSurface,pages\[\.workspace\]===surface else\{return\}/);
 assert.match(canvas,/if hosted\{\s*let height=spatialBoard\.heightAnchor\.constraint\(equalToConstant:340\)[^]*?else\{spatialBoard\.heightAnchor\.constraint\(greaterThanOrEqualToConstant:340\)/);
 assert.match(canvas,/guard hosted,let constraint=hostedBoardHeight,height\.isFinite,height>0 else\{return\}/);
 assert.match(canvas,/max\(240,min\(340,floor\(height-250\)\)\)/);
 assert.match(canvas,/guard abs\(constraint\.constant-next\)>0\.5 else\{return\}\s*constraint\.constant=next\s*refreshHostedTabHeight\(\)/);
});
test('new Community document begins at top while feed scroll restoration is retained',()=>{
 assert.match(community,/private final class CommunityScrollDocument:NSView\{override var isFlipped:Bool\{true\}\}/);
 assert.match(community,/func stack\(_ views:\[NSView\],immersive:Bool=false\)->NSView\{[^]*?if hosted && immersive\{[^]*?return s\s*\}[^]*?let sc=NSScrollView\(\);sc\.hasVerticalScroller=true;sc\.drawsBackground=false\s*let content=CommunityScrollDocument\(\)/);
 assert.match(community,/let restoredScroll=communityViewport\(\)\?\.contentView\.bounds\.origin/);
 assert.match(community,/scroll\.contentView\.scroll\(to:origin\);scroll\.reflectScrolledClipView\(scroll\.contentView\)/);
});
test('only approved single placement selects the unique added object and reveals the board',()=>{
 assert.match(canvas,/let priorIDs=Set\(self\.visibleBoard\.keys\)\s*self\.reviewedBoardRequest/);
 assert.match(canvas,/if placed,self\.hosted,self\.contentSurface\.window===self\.window\{\s*self\.createWorkflow\?\.setExpanded\(false\)\s*self\.savedToolForArrange=nil\s*let added=Set\(self\.visibleBoard\.keys\)\.subtracting\(priorIDs\)/);
 assert.match(canvas,/if added\.count==1,let newID=added\.first,[^]*?self\.boardItems\.selectItem\(at:index\);self\.selectSpatialBoard\(\)/);
 assert.match(canvas,/self\.spatialBoard\.scrollToVisible\(self\.spatialBoard\.bounds\)\s*_=self\.window\.makeFirstResponder\(self\.spatialBoard\)/);
});
