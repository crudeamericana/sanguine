// Portable source-contract checks; actual mounted native UI acceptance is
// separate and requires AppKit on Apple Silicon.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../../native/macos/phase3-tools.swift',import.meta.url),'utf8');
const between=(a,b)=>{
  const start=source.indexOf(a),end=source.indexOf(b,start+a.length);
  assert.ok(start>=0&&end>start,`${a} .. ${b}`);
  return source.slice(start,end);
};
test('Canvas search is live mounted presentation only, with draft/route/transport gates',()=>{
  const scope=between('func hostedSearchRevision()', 'func hostedSearchEntries()');
  assert.match(scope,/hosted,searchVisible,contentSurface\.window===window,!contentSurface\.isHiddenOrHasHiddenAncestor/);
  assert.match(scope,/canLeaveHostedRoute,visibleTab==WorkspaceRoute\.canvas\.index,!boardDraftMode/);
  assert.match(scope,/bridge\.child\.isRunning,searchBoardReady,let revision=boardRevision/);
  assert.match(scope,/revision\+":"\+String\(searchGeneration\)/);
  assert.match(source,/var canLeaveHostedRoute:Bool\{!closing && !busy && !reviewModalActive\}/);
});
test('Canvas entries expose bounded titles and existing enabled tool labels only, never content or review text',()=>{
  const entries=between('func hostedSearchEntries()', 'func selectHostedSearchEntry(');
  assert.match(entries,/guard hostedSearchRevision\(\) != nil/);
  assert.match(entries,/if boardIsActive/);
  assert.match(entries,/boardItems\.itemArray\.prefix\(4\)/);
  assert.match(entries,/id:"canvas-widget:"\+id,title:row\.title,kind:"widget"/);
  assert.match(entries,/if searchToolsReady/);
  assert.match(entries,/boardApps\.itemArray\.prefix\(150\)/);
  assert.match(entries,/id:"canvas-tool:"\+id,title:item\.title,kind:"tool"/);
  assert.doesNotMatch(entries,/row\.text|canvasText|\.request\(|FileManager|URLSession|Process\(/);
});
test('Canvas search selection exactly revalidates title and generation, selects only existing UI elements',()=>{
  const selection=between('func selectHostedSearchEntry(', 'private var boardDraftMode');
  assert.match(selection,/hostedSearchRevision\(\)==expectedRevision/);
  assert.match(selection,/hostedSearchEntries\(\)\.first\(where:\{\$0\.id==id\}\)/);
  assert.match(selection,/entry\.title\.utf8\.elementsEqual\(expectedTitle\.utf8\)/);
  assert.match(selection,/visibleBoard\[slot\] != nil/);
  assert.match(selection,/boardItems\.selectItem\(at:index\);selectSpatialBoard\(\)/);
  assert.match(selection,/boardApps\.selectItem\(at:index\);refresh\(\)/);
  assert.doesNotMatch(selection,/performClick|\baddBoard\(|\bchangeBoard\(|\brequest\(|\bconfirm\(|FileManager|URLSession|Process\(/);
});
test('Canvas invalidation synchronously clears palette on route/host/review/teardown events',()=>{
  assert.match(source,/func invalidateCanvasSearch\(\)\{\s*searchGeneration &\+= 1\s*onSearchInvalidated\?\(\)/);
  assert.match(between('bridge.child.terminationHandler=', 'if !hosted{window.title'),/DispatchQueue\.main\.async[\s\S]*searchBoardReady=false;self\?\.searchToolsReady=false[\s\S]*invalidateCanvasSearch\(\)/);
  assert.match(between('func tabView(_ tabView:NSTabView,didSelect','private func updateRouteTitle'),/invalidateCanvasSearch\(\)/);
  assert.match(between('func request(_ m:[String:Any],done:@escaping(ToolReply)->Void','func choose()'),/invalidateCanvasSearch\(\);busy=true/);
  assert.match(between('private func canvasReviewChoice(', 'private func confirmCanvasReview('),/invalidateCanvasSearch\(\);reviewModalActive=true/);
  assert.match(between('func closeResources()', 'func windowWillClose'),/searchVisible=false;searchBoardReady=false;searchToolsReady=false;invalidateCanvasSearch\(\)/);
});
test('Only a complete paired list/status result exposes tool rows; failed board reads invalidate search',()=>{
  const load=between('private func loadBoard(', 'private func displayBoard(');
  assert.match(load,/request\(\["kind":"publication-list"\]\)/);
  assert.match(load,/self\.boardApps\.removeAllItems\(\);if r\.ok\{/);
  assert.match(load,/request\(\["kind":"canvas-board-status"\]\)/);
  assert.match(load,/let ready=reply\.ok && reply\.boardRevision != nil && r\.ok/);
  assert.match(load,/self\.searchToolsReady=ready && self\.searchBoardReady/);
  const display=between('private func displayBoard(', '@objc func selectSpatialBoard');
  assert.match(display,/searchBoardReady=false\s*guard r\.ok,let items=r\.boardItems else\{return\}/);
  assert.match(display,/searchBoardReady=boardRevision != nil && !boardDraftMode/);
});

test('Explicit return and palette refresh perform one reserved local paired read; hide invalidates stale results',()=>{
  const visibility=between('func setHostedSearchVisible(', 'func refreshHostedSearchSnapshot(');
  assert.match(visibility,/guard hosted,searchVisible != visible/);
  assert.match(visibility,/searchVisible=visible\s*searchBoardReady=false;searchToolsReady=false;invalidateCanvasSearch\(\)/);
  assert.match(visibility,/if visible\{refreshHostedSearchSnapshot\(\)\}/);
  const refresh=between('func refreshHostedSearchSnapshot(', 'func hostedSearchRevision()');
  assert.match(refresh,/canvasReview==nil,templateReview==nil,canvasSource.isEmpty/);
  assert.match(refresh,/if searchRefreshInFlight\{if let after=after\{searchRefreshCompletion=after\};return\}/);
  assert.match(refresh,/searchRefreshInFlight=true;searchRefreshCompletion=after;busy=true;refresh\(\)/);
  assert.match(refresh,/self\.searchGeneration==generation/);
  assert.match(refresh,/self\.searchVisible && self\.contentSurface\.window===self\.window/);
  assert.match(refresh,/bridge\.request\(\["kind":"publication-list","approved":true\]\)/);
  assert.match(refresh,/self\.bridge\.request\(\["kind":"canvas-board-status","approved":true\]\)/);
  assert.equal((refresh.match(/bridge\.request\(/g)||[]).length,2);
  assert.match(refresh,/guard current\(\),let board=board,board\.ok,board\.boardDraft != true/);
  assert.match(refresh,/self\.displayBoard\(board\)/);
  assert.match(refresh,/searchRefreshCompletion=nil/);
  assert.doesNotMatch(refresh,/Timer|URLSession|FileManager|invalidateCanvasReview|performClick|canvas-board-apply|publication-install/);
});
