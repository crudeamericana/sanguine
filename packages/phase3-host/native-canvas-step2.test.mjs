// Portable source-policy checks. Actual AppKit camera calculations are exercised
// by the native --smoke path; these tests do not claim macOS execution.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const native=readFileSync(new URL('../../native/macos/phase3-tools.swift',import.meta.url),'utf8');
const between=(a,b)=>{const start=native.indexOf(a),end=native.indexOf(b,start+a.length);assert.ok(start>=0&&end>start,`${a} .. ${b}`);return native.slice(start,end)};

test('view-only camera has bounded zoom, normalized pan, round-trip native smoke',()=>{
 const camera=between('struct BoardCamera:Equatable','final class SpatialBoardView');
 assert.match(camera,/private\(set\) var zoom:CGFloat=1/);
 assert.match(camera,/max\(1,min\(4,zoom\*factor\)\)/);
 assert.match(camera,/offset\.x=max\(1-zoom,min\(0,offset\.x\)\)/);
 assert.match(camera,/offset\.y=max\(1-zoom,min\(0,offset\.y\)\)/);
 assert.match(camera,/let anchor=world\(point,in:viewport\)/);
 assert.match(camera,/anchor\.x\/1000\*next/);
 assert.match(camera,/guard Self\.usable\(viewport\),Self\.finite\(screen\)/);
 assert.doesNotMatch(camera,/\b(?:Process|FileManager|URLSession|request|onGeometry|Timer)\b/);
 const smoke=between('var camera=BoardCamera(),v=NSRect','panel.output.string="Synthetic Discover details"');
 assert.match(smoke,/abs\(after\.x-before\.x\)<0\.000001/);
 assert.match(smoke,/let roundTrip=camera\.screen\(before,in:v\)/);
 assert.match(smoke,/camera\.offset==NSPoint\(x:-1,y:0\)/);
 assert.match(smoke,/camera==BoardCamera\(\)/);
 assert.match(smoke,/camera\.world\(anchor,in:v\)==nil/);
});

test('pointer previews use inverse camera coordinates, cancel stale gestures and emit one review at release',()=>{
 const down=between('override func mouseDown(with event:NSEvent)','override func mouseDragged(with event:NSEvent)');
 const drag=between('override func mouseDragged(with event:NSEvent)','override func mouseUp(with event:NSEvent)');
 const up=between('override func mouseUp(with event:NSEvent)','override func magnify(with event:NSEvent)');
 assert.match(down,/let origin=camera\.world\(point,in:viewport\)/);
 assert.match(down,/drag=\(item\.id,origin,base,base,resize,revision\)/);
 assert.match(drag,/d\.revision==revision,let world=camera\.world/);
 assert.match(drag,/d\.preview=d\.base\.adjusted/);
 assert.match(drag,/setNeedsDisplay\(frame\(previous\)\.union\(frame\(d\.preview\)\)/);
 assert.doesNotMatch(down+drag,/onGeometry\?\(|request\(/);
 assert.match(up,/mouseDragged\(with:event\)/);
 assert.match(up,/if panGesture != nil\{panGesture=nil;return\}/);
 assert.match(up,/d\.revision==revision/);
 assert.equal((up.match(/onGeometry\?\(/g)||[]).length,1);
 assert.match(native,/guard validRows != items \|\| self\.revision != revision \|\| active != boardActive[^\n]+else\{return\}/);
 assert.match(native,/cancelGesture\(\);items=validRows;self\.revision=revision/);
 assert.match(native,/if event\.keyCode==53 \{cancelGesture\(\);return\}/);
});

test('native Canvas uses Sanguine palette, culling, bounded guides, and accessible keyboard alternatives',()=>{
 const view=between('final class SpatialBoardView','struct ToolReply:Decodable');
 assert.match(view,/f\.intersects\(v\),f\.insetBy\(dx:-2,dy:-2\)\.intersects\(dirtyRect\)/);
 assert.match(view,/outline\.addClip\(\);drawGrid\(in:v\)/);
 assert.match(view,/stride\(from:0,through:1000,by:25\)/);
 assert.match(view,/ParadiseTheme\.focus.withAlphaComponent\(0\.6\)/);
 assert.match(view,/event\.modifierFlags\.contains\(\.option\)\{panBy/);
 assert.match(view,/resize:event\.modifierFlags\.contains\(\.shift\)/);
 assert.match(view,/event\.charactersIgnoringModifiers=="0" \{fitBoard\(\)/);
 assert.match(view,/setAccessibilityLabel\("Canvas spatial arrangement/);
 assert.doesNotMatch(view,/\b(?:Timer|DispatchSource|Process|URLSession|FileManager)\b/);
 assert.match(native,/NSMenuItem\(title:title,action:action,keyEquivalent:""\)/);
});

test('human non-geometry actions, proposal import and undo stay at the exact host review boundary',()=>{
 const change=between('private func changeBoard(', '@objc func addBoard()');
 assert.match(change,/"action":"batch","expectedRevision":revision,"actions":\[\["action":action,field:value\]\]/);
 assert.match(change,/confirmCanvasReview\("Change this exact Canvas board\?",r\)/);
 assert.match(change,/canvas-board-apply.*reviewTicket.*reviewDigest.*licenseReviewed/s);
 const proposal=between('@objc func reviewBoardProposal()','@objc func copyBoardSnapshot()');
 assert.match(proposal,/NSOpenPanel\(\)/);
 assert.match(proposal,/panel\.runModal\(\) == \.OK,let url=panel\.url/);
 assert.match(proposal,/canvas-board-agent-review/);
 const undo=between('private func reviewUndo(', '@objc func legacyBoard()');
 assert.match(undo,/\$0\.entryId==entryId && \$0\.undone != true/);
 assert.match(undo,/"action":"undo","entryId":entryId,"expectedRevision":revision/);
 assert.match(native,/for item in boardHistory where item\.undone != true/);
 const review=between('private func reviewedBoardRequest(', '@objc func importBoard()');
 assert.match(review,/confirmCanvasReview\(title,r\)/);
 assert.match(review,/canvas-board-apply.*reviewTicket.*reviewDigest.*licenseReviewed/s);
});

test('Canvas snapshot export is visible-only, bounded, and deliberately copied to the local clipboard',()=>{
 const copy=between('@objc func copyBoardSnapshot()','@objc func nudgeLeft()');
 assert.match(copy,/visibleBoard\.count<=4/);
 assert.match(copy,/boardItems\.itemArray.*visibleBoard\[/s);
 assert.match(copy,/bytes\.count<=12000/);
 assert.ok(copy.indexOf('confirm("Copy these visible objects?"')<copy.indexOf('NSPasteboard.general'));
 assert.match(copy,/clipboard\.setString\(text,forType:\.string\)/);
 assert.doesNotMatch(copy,/\b(?:Process|URLSession|FileManager|request)\b/);
});

test('inline host adapter retains separate bridge without overriding primary window or terminating host',()=>{
 assert.match(native,/hostedIn:NSWindow\?=nil/);
 assert.match(native,/if !hosted\{window\.title=.*window\.delegate=self/);
 assert.match(native,/contentSurface=stack\s*if !hosted\{window\.contentView=contentSurface/);
 assert.match(native,/var hasBoardSnapshot:Bool\{boardRevision != nil && !closing\}/);
 assert.match(native,/func startCanvas\(\)\{guard selectRoute\(\.canvas\),!boardDraftMode,!hasBoardSnapshot,canvasReview==nil else\{return\};readBoard\(\)\}/);
 const close=between('func closeResources()', '#if !PARADISE_INLINE_CANVAS');
 assert.match(close,/guard !closing else\{return\};closing=true/);
 assert.match(close,/bridge\.close\(\)/);
 assert.match(close,/if !hosted\{NSApp\.terminate\(nil\)\}/);
 assert.match(native,/#if !PARADISE_INLINE_CANVAS[\s\S]+@main struct ToolPanelEntry/);
});

test('hosted creation keeps exact tool then obtains separate board placement approval',()=>{
 const flow=between('func confirmedTemplateInstall(','@objc func cancelCanvas()');
 assert.match(flow,/let saveForBoard=hosted && r\.candidateHasWidget==true && !legacyPreview/);
 assert.match(flow,/let kind=saveForBoard \|\| canvasSource=="signed" \? "canvas-keep"/);
 assert.match(flow,/v\.placement=="kept",let id=v\.installedId/);
 assert.match(flow,/loadBoard\(preferredAppID:id\)/);
 assert.match(flow,/guard place,ready,!self\.boardDraftMode,let revision=self\.boardRevision,self\.visibleBoard\.count<4/);
 assert.match(flow,/"action":"batch","expectedRevision":revision,"actions":\[\["action":"add","appId":id\]\]/);
 assert.match(flow,/Save & review board placement/);
 assert.match(flow,/Saved to Tools\. Board placement was not completed/);
 assert.match(flow,/confirmedTemplateInstall\(legacyPreview:true\)/);
});

test('inactive original Canvas is an inert read-only preview, not silently migrated',()=>{
 const view=between('final class SpatialBoardView','struct ToolReply:Decodable');
 assert.match(view,/!active && !legacyHeld && \(legacyText\?\.utf8\.count \?\? 0\)<=1024/);
 assert.match(view,/Original Canvas · read-only/);
 assert.match(view,/The original projection is held/);
 assert.match(view,/presentationItems\.reversed\(\)\.first/);
 assert.doesNotMatch(view,/canvas-board-apply|canvas-promote|\brequest\(/);
 assert.match(native,/legacyText:boardDraftMode \? nil:r\.boardLegacyText,legacyHeld:!boardDraftMode && r\.boardLegacyHeld==true/);
});

test('route startup is guarded and sequential; no staged draft invalidation on reentry',()=>{
 const routes=between('func startRoute(','func displayed(');
 assert.match(routes,/guard selectRoute\(route\),canvasReview==nil,!boardDraftMode else\{return\}/);
 assert.match(routes,/case \.canvas:startCanvas\(\)/);
 assert.match(routes,/guard !mediaInitialized/);
 assert.match(routes,/media-status[^]*media-copy-status/);
 assert.match(routes,/theme-status[^]*loadCanvasStatus\(after:[^]*loadTemplates\(after:/);
 assert.match(routes,/case \.catalog:if hosted && !libraryLoaded\{readLibrary\(\)\}\s*case \.browser,\.remix:break/);
});
