import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SEARCH_ROUTES} from '../phase3-host/paradise-search.mjs';
const file=(name)=>readFileSync(new URL('../../native/macos/'+name,import.meta.url),'utf8');
const shell=file('launcher.swift'), palette=file('paradise-search.swift'), agent=file('companion.swift'), build=file('prove-beta.sh');
const part=(source,a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)+a.length));
test('fixed action registry and shell dispatch match all and only trusted presentation routes',()=>{
  const routes=part(shell,'private func fixedSearchEntries','private func searchSnapshot');
  const dispatch=part(shell,'private func navigateSearch','@objc func openRecall');
  assert.deepEqual([...routes.matchAll(/\.init\(id:"([^"]+)"/g)].map(x=>x[1]),SEARCH_ROUTES);
  assert.deepEqual([...dispatch.matchAll(/case "([^"]+)":/g)].map(x=>x[1]),SEARCH_ROUTES);
  assert.match(dispatch,/fixedSearchEntries\(\).contains\(entry\)/);
  assert.doesNotMatch(dispatch,/Process\(|URLSession|\.turn\(|\.request\(|\.install\(|\.publish\(/);
});
test('only the mounted active source produces scoped rows; Agent conversation metadata never contains prompt or reply bytes',()=>{
  const snapshot=part(shell,'private func searchSnapshot','@objc func openSearch');
  for(const [area,scope] of [['workspace','canvas'],['community','community'],['agent','agent']]){
    assert.match(snapshot,new RegExp('if area == \\.'+area+'[^\\n]+\\{[\\s\\S]*?scopes\\["'+scope+'"\\]'));
  }
  assert.match(snapshot,/title:"Current conversation"/);
  assert.doesNotMatch(snapshot,/displayTranscript|prompt\.stringValue|response\.stringValue|URLSession|FileManager|\.request\(/);
  const accessor=part(agent,'func hostedConversationSearchRevision','private var lastHeartbeat');
  assert.match(accessor,/hostedVisible,contentSurface\.window===window/);
  assert.match(accessor,/!busy,!closed,connected,bridge\.child\.isRunning/);
  assert.match(accessor,/hostedConversationSearchRevision\(\)==expectedRevision/);
  assert.doesNotMatch(accessor,/\.request\(|\.turn\(|\.send\(/);
});
test('palette dispatch waits for sheet detachment; invalidation drops pending navigation and private rows',()=>{
  const invalidate=part(palette,'static func invalidate','private init(owner');
  const finish=part(palette,'private func finish','static func sheetSelfTest');
  assert.match(invalidate,/pendingNavigation=nil;session\.close\(\)/);
  assert.match(palette,/guard !current\.closed else\{return false\}/);
  assert.match(finish,/guard Self\.sessions\[id\]===self else\{return\}/);
  assert.ok(finish.indexOf('makeFirstResponder')<finish.indexOf('navigation?()'));
  assert.match(palette,/hits\.removeAll\(\);field\.stringValue=""/);
  assert.match(shell,/func applicationDidResignActive[\s\S]*?ParadiseSearchPanel\.invalidate/);
  assert.match(shell,/func windowWillMiniaturize[\s\S]*?ParadiseSearchPanel\.invalidate/);
  assert.match(shell,/ParadiseSearchPanel\.sheetSelfTest\(in:l\.window\)/);
  assert.match(build,/PARADISE_LOCAL_SEARCH[^\n]+paradise-search\.swift/);
});
test('Canvas route visibility and explicit palette opening revalidate local search without polling',()=>{
  assert.match(shell,/inlinePanel\?\.setHostedSearchVisible\(!settingsOpen && area == \.workspace/);
  assert.match(shell,/if area == \.workspace\{inlinePanel\?\.setHostedSearchVisible\(false\)\}/);
  assert.match(shell,/panel\.refreshHostedSearchSnapshot\(after:/);
  assert.match(shell,/self\.pendingSearchOpen==generation/);
  assert.match(shell,/!self\.settingsOpen,self\.area == \.workspace,self\.inlinePanel===panel/);
  assert.match(shell,/pendingSearchOpen=nil;ParadiseSearchPanel\.invalidate/);
});
