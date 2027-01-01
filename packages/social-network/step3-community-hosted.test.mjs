// Portable source-contract checks. Actual Swift/AppKit interaction and the
// real hosted signed-feed scenario execute only in the bundled Mac smoke.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=name=>readFileSync(new URL('../../native/macos/'+name,import.meta.url),'utf8');
const source=read('social-local.swift');
const panel=source.slice(source.indexOf('final class LocalSocialPanel'),source.indexOf('private func nativeLivingSmoke'));
const bridge=source.slice(source.indexOf('final class LocalSocialBridge'),source.indexOf('// Selected input'));
const part=(start,end)=>panel.slice(panel.indexOf(start),panel.indexOf(end));

test('Community owns a view, not a second window, when hosted',()=>{
  assert.match(panel,/window=hostedIn \?\? NSWindow/);
  assert.match(panel,/let contentSurface=NSView\(\)/);
  assert.match(panel,/if !hosted\{window\.contentView=container;window\.center\(\)\}/);
  assert.match(panel,/if !hosted\{window\.title=.*window\.delegate=self/);
  assert.match(panel,/hasHostedSurface:Bool\{[^\n]*hostStatusSeen/);
  assert.match(source,/#if !PARADISE_HOSTED_COMMUNITY\s+@main struct LocalSocialEntry/);
});

test('Community navigation refuses active reviews and unavailable routes',()=>{
  const route=part('func selectHostedRoute(', 'func setHostedVisible(');
  assert.match(panel,/canLeaveHostedRoute:Bool\{!busy && !reviewing && !hostedValidation\}/);
  assert.match(route,/guard hosted,!closing,canLeaveHostedRoute,Self\.routes\.contains\(route\)/);
  assert.match(route,/!unlocked \|\| selectedActor==nil/);
  assert.match(route,/selectTabViewItem\(withIdentifier:"account"\)/);
  assert.doesNotMatch(route,/approve|mutate\(|URLSession|Process\(/);
  const modal=part('private func runHostedModal(', 'func show(');
  assert.match(modal,/generation==presentationGeneration \? result:\.abort/);
  assert.match(modal,/reviewing=true;invalidateHostedSearch\(\)/);
});

test('Host route hide suppresses stale callbacks and stops private preview',()=>{
  const visibility=part('func setHostedVisible(', 'private func refreshHostedState(');
  assert.match(visibility,/presentationGeneration &\+= 1;invalidateHostedSearch\(\)/);
  assert.match(visibility,/stopProfileAudio\(\);livingPreview\.suspendPresentation\(\);livingDraftPreview\.suspendPresentation\(\)/);
  const call=part('func call(', 'func mutate(');
  assert.match(call,/guard !closing,presentationActive,!busy/);
  assert.match(call,/guard self\.presentationActive,self\.presentationGeneration==generation/);
  assert.match(call,/if self\.presentationActive\{self\.refreshHostedState\(\)\}/);
  assert.match(part('private func refreshHostedState(', 'func label('),/call\(\["command":"cancel"\]\)/);
  assert.match(read('living-profile-view.swift'),/func suspendPresentation\(\)\{\s*cancelDrawing\(\);stopTimer\(\);frameIndex=finalFrame/);
});

test('Search only indexes current authorized rendered feed, with revocation',()=>{
  const scope=part('func hostedSearchScope(', 'func hostedSearchEntries(');
  const entries=part('func hostedSearchEntries(', 'func selectHostedSearchEntry(');
  const select=part('func selectHostedSearchEntry(', 'func selectHostedRoute(');
  assert.match(scope,/guard hosted,presentationActive,presentationReady,!closing,bridge\.isRunning,!busy,!reviewing,unlocked,let actor=selectedActor/);
  assert.match(scope,/routeName\(\)=="feed",!communityCards\.isEmpty/);
  assert.match(entries,/guard hostedSearchScope\(\) != nil else\{return \[\]\}/);
  assert.match(entries,/communityCards\.prefix\(25\)/);
  assert.match(select,/guard hostedSearchScope\(\) != nil,let index=communityCards\.firstIndex/);
  assert.match(select,/return selectCommunityIndex\(index\)/);
  assert.doesNotMatch(select,/mutate\(|call\(|approved/);
  assert.match(part('private func invalidateHostedSearch(', 'func hostedSearchScope('),/searchGeneration &\+= 1[\s\S]*onSearchInvalidated\?\(\)/);
  assert.match(part('private func clearCommunity(', 'private func cardCreation('),/invalidateHostedSearch\(\)/);
  assert.match(part('private func renderCommunityCards(', 'fileprivate func smokeCommunityCards('),/invalidateHostedSearch\(\)/);
});

test('Hosted close and termination do not terminate the entire shell',()=>{
  const graceful=bridge.slice(bridge.indexOf('func close(){'));
  assert.match(graceful,/guard markStopping\(\) else\{return\}/);
  assert.match(graceful,/worker\.async\{[\s\S]*input\.fileHandleForWriting\.close\(\)/);
  assert.doesNotMatch(graceful,/stopProcess\(\)|process\.terminate\(\)/);
  assert.match(bridge,/guard !self\.closed,!self\.stopRequested,self\.process\.isRunning/);
  assert.match(panel,/bridge\.child\.terminationHandler=\{\[weak self\]/);
  const stop=part('func closeResources(', 'func windowWillClose(');
  assert.match(stop,/guard !closing else\{return\}/);
  assert.match(stop,/clearPrivateViews\(\);unlocked=false/);
  assert.match(stop,/bridge\.close\(\)/);
  assert.doesNotMatch(stop,/NSApp\.terminate/);
  assert.match(panel,/func windowWillClose[^\n]*\{\s*guard !hosted else\{return\}\s*closeResources\(\);NSApp\.terminate/);
});

test('Contextual details are read-only selection; closing restores feed and saved file access',()=>{
  const select=part('private func selectCommunityIndex(', '@objc private func dismissCommunityContext(');
  const close=part('@objc private func dismissCommunityContext(', 'private func requestCommunityFeed(');
  assert.match(select,/feedScrollOrigin=communityRows\.enclosingScrollView/);
  assert.match(select,/communityContextClose\.scrollToVisible\(communityContextClose\.bounds\);window\.makeFirstResponder\(communityContextClose\)/);
  assert.match(close,/scroll\.contentView\.scroll\(to:origin\)/);
  assert.match(close,/window\.makeFirstResponder\(button\)/);
  assert.doesNotMatch(close,/communityExportPath=nil|mutate\(|call\(/);
  assert.match(panel,/home=stack\(\[canvasPublishContext,feedList,communityContext,revealButton\],immersive:true\)/);
});

test('Standalone native smoke adds real hosted feed, scoped search, lock and host stop proof',()=>{
  assert.match(source,/hosted\.smokeHostedCommunity\(actor:actor\)/);
  assert.match(panel,/guard wait\(\{self\.hasHostedSurface && self\.hostedSearchScope\(\)\?\.actor==actor\}\)/);
  assert.match(panel,/hostedSearchEntries\(\)\.isEmpty,!selectHostedSearchEntry\(entry\.id\)/);
  assert.match(panel,/lock\(\)\s+guard wait\(\{!self\.unlocked && !self\.busy\}\)/);
  assert.match(panel,/return wait\(\{!self\.bridge\.isRunning\}\)/);
});

test('Installed shell can prove hosted locked pane without creating a vault or modal',()=>{
  const smoke=part('func hostedPresentationSelfTest(', '// Native package QA only.');
  assert.match(smoke,/guard hasHostedSurface,!unlocked,selectedActor==nil,!busy,!reviewing/);
  assert.match(smoke,/setHostedVisible\(false\)/);
  assert.match(smoke,/!confirm\("Synthetic hidden confirmation"/);
  assert.match(smoke,/setHostedVisible\(true\)/);
  assert.match(smoke,/window\.contentView===root/);
  assert.doesNotMatch(smoke,/mutate\(|call\(|approved|createVault/);
});

test('Search excerpts are inert bounded single-line text',()=>{
  const excerpt=part('private func searchExcerpt(', 'func hostedSearchEntries(');
  assert.match(excerpt,/\.control,\.format,\.surrogate,\.lineSeparator,\.paragraphSeparator/);
  assert.match(excerpt,/guard count\+bytes\+\(pendingSpace \? 1:0\)<=limit/);
  assert.match(part('func hostedSearchEntries(', 'func selectHostedSearchEntry('),/searchExcerpt\(title,limit:256/);
});

test('Every hosted return revalidates identity and current feed before exposing private actions',()=>{
  const visibility=part('func setHostedVisible(', 'private func refreshHostedState(');
  const refresh=part('private func refreshHostedState(', 'func label(');
  assert.match(visibility,/needsHostedRefresh=true/);
  assert.match(visibility,/if needsHostedRefresh\{refreshHostedState\(\)\}/);
  assert.match(refresh,/needsHostedRefresh=false;hostedValidation=true/);
  assert.match(refresh,/self\.call\(\["command":"status"\]\)/);
  assert.match(refresh,/priorActor==self\.selectedActor/);
  assert.match(refresh,/self\.requestCommunityFeed\(cursor:page,restoreActor:priorActor/);
  assert.match(panel,/for b in mutators\{b\.isEnabled=presentationReady/);
  const feed=part('private func requestCommunityFeed(', '@objc func feed(');
  assert.match(feed,/owner==self\.selectedActor/);
  assert.match(feed,/self\.communityCards\.firstIndex\(where:/);
  assert.match(feed,/selectCommunityIndex\(index,reveal:false\)/);
});

test('Hosted hide clears unsent vault passphrase and validated feed replaces hidden cache',()=>{
  const visibility=part('func setHostedVisible(', 'private func refreshHostedState(');
  const refresh=part('private func refreshHostedState(', 'func label(');
  const feed=part('private func requestCommunityFeed(', '@objc func feed(');
  assert.match(visibility,/if !visible\{\s*clearCanvasPublication\(\);pass\.stringValue=""/);
  assert.match(panel,/tabs\.isHidden=hosted && \(needsHostedRefresh \|\| hostedValidation\)/);
  assert.match(refresh,/guard r\["ok"\] as\? Bool==true,r\["unlocked"\] as\? Bool==true/);
  assert.match(refresh,/let preserve=r\["ok"\] as\? Bool==true && r\["unlocked"\] as\? Bool==false && !self\.unlocked && self\.selectedActor==nil && self\.pendingCanvasActor==nil\s*self\.hostedValidation=false;self\.unlocked=false;self\.clearPrivateViews\(preserveInitialExport:preserve\)/);
  assert.match(feed,/self\.renderCommunityCards\(items\);self\.setTechnicalDetails\(false\)\s*if revalidation\{self\.hostedValidation=false;self\.refreshButtons\(\)\}/);
});
