import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(file)=>readFileSync(new URL('../../native/macos/'+file,import.meta.url),'utf8');
const shell=read('launcher.swift'), social=read('social-local.swift'), agent=read('companion.swift'), canvas=read('phase3-tools.swift'), build=read('prove-beta.sh'), typecheck=read('check-swift.sh');
const section=(src,begin,end)=>{
  const start=src.indexOf(begin),stop=src.indexOf(end,start+begin.length);
  assert.ok(start>=0&&stop>start,begin);return src.slice(start,stop);
};

// These are source authority and wiring contracts. The native smoke is
// deliberately a separate Apple Silicon gate, not a portable UI assertion.
test('production shell compiles one AppKit host presentation per pillar and retains standalone fallbacks',()=>{
  const primary=build.split('\n').find(line=>line.startsWith('swiftc ')&&line.includes('$APP/Contents/MacOS/Paradise'));
  assert.ok(primary);
  for(const flag of ['PARADISE_INLINE_CANVAS','PARADISE_HOSTED_COMMUNITY','PARADISE_HOSTED_AGENT']){
    assert.ok(primary.includes('-D '+flag));assert.ok(typecheck.includes('-D '+flag));
  }
  for(const source of ['phase3-tools.swift','social-local.swift','living-profile-view.swift','companion.swift','companion-pet-view.swift','launcher.swift']){
    assert.ok(primary.includes('/'+source+'"'),source+' missing from exact primary compile');
    if(source!=='launcher.swift')assert.ok(typecheck.includes('/'+source+'"'));
  }
  assert.match(social,/#if !PARADISE_HOSTED_COMMUNITY[\s\S]*?@main struct LocalSocialEntry/);
  assert.match(agent,/#if !PARADISE_HOSTED_AGENT[\s\S]*?@main struct CompanionEntry/);
  assert.match(build,/-o "\$RES\/bin\/social-local"/);
  assert.match(build,/-o "\$RES\/bin\/companion"/);
  assert.equal([...shell.matchAll(/window\.contentView=(?!=)/g)].length,1);
});

test('explicit local entry uses only fixed trusted bridges and one mounted surface, never an implicit provider',()=>{
  const community=section(shell,'func openSocial(_ route:String)','@objc func openRecall()');
  const hosted=section(community,'#if PARADISE_HOSTED_COMMUNITY','\n#else\n            child("local social workspace"');
  assert.match(hosted,/LocalSocialBridge\(node:bin\("node"\)\.path,script:resource\("packages\/social-network\/native-local-bridge\.mjs"\),root:owner\+"\/local-social",appStoreRoot:owner\+"\/app-store"\)/);
  assert.match(hosted,/LocalSocialPanel\(bridge:bridge,route:route,hostedIn:window/);
  assert.match(hosted,/existing\.bridge\.isRunning/);
  assert.match(hosted,/existing\.selectHostedRoute\(route\)/);
  assert.match(hosted,/pages\[\.community\]=surface/);
  assert.doesNotMatch(hosted,/child\("local social workspace"|unlock\(|signIn\(|Process\(/);
  const ag=section(shell,'@objc func openLocalAgent()','@objc func openPhase3()');
  const agentHosted=section(ag,'#if PARADISE_HOSTED_AGENT','\n#else\n            child("local agent"');
  assert.match(agentHosted,/guard inlineAgent\?\.bridge\.child\.isRunning != true/);
  assert.match(agentHosted,/DemoBridge\(executable:bin\("node"\)\.path,script:resource\("packages\/agent-host\/local-bridge\.mjs"\)/);
  assert.match(agentHosted,/LocalAgentPanel\(bridge:bridge,hostedIn:window/);
  assert.match(agentHosted,/pages\[\.agent\]=surface/);
  assert.doesNotMatch(agentHosted,/child\("local agent"|\.connect\(|\.turn\(|\.request\(/);
});

test('route departure holds active reviews and hides hosted presentation before detaching, then restores only the selected view',()=>{
  const gates=section(shell,'private func canLeaveCurrentArea','private func synchronizeHostedVisibility');
  assert.match(gates,/inlinePanel\?\.canLeaveHostedRoute==false/);
  assert.match(gates,/inlineCommunity\?\.canLeaveHostedRoute==false/);
  assert.match(gates,/inlineAgent\?\.busy==true/);
  const hide=section(shell,'private func hideCurrentHostedRoute','private func showArea(');
  assert.match(hide,/inlineCommunity\?\.setHostedVisible\(false\)/);
  assert.match(hide,/inlineAgent\?\.setHostedVisible\(false\)/);
  const area=section(shell,'private func showArea(','@objc func selectArea');
  assert.ok(area.indexOf('hideCurrentHostedRoute()')<area.indexOf('area=next'));
  assert.ok(area.lastIndexOf('renderNavigation()')<area.indexOf('synchronizeHostedVisibility()'));
  assert.match(shell,/inlineCommunity\?\.setHostedVisible\(!settingsOpen && area == \.community && communitySurface != nil && pages\[\.community\] === communitySurface\)/);
  assert.match(shell,/inlineAgent\?\.setHostedVisible\(!settingsOpen && area == \.agent && agentSurface != nil && pages\[\.agent\] === agentSurface\)/);
});

test('hosted approved Remix and appearance have current generation, active route and independent authority guards',()=>{
  const remix=section(shell,'private func openHostedRemix(','private func applyHostedAppearance');
  assert.match(remix,/!shuttingDown,!settingsOpen,communityGeneration==generation,area == \.community/);
  assert.match(remix,/inlineCommunity\?\.bridge\.isRunning==true/);
  assert.match(remix,/return openTools\("remix"\)/);
  const optics=section(shell,'private func applyHostedAppearance','private func invalidateHostedSearch');
  assert.match(optics,/communityGeneration==generation/);
  assert.match(optics,/guard let panel=inlineAgent,!panel\.closed,panel\.bridge\.child\.isRunning else\{return cosmetics==nil\}/);
  assert.match(optics,/panel\.applyHostedAppearance\(cosmetics\)/);
  assert.doesNotMatch(optics,/openLocalAgent\(|child\(|save|FileHandle|URLSession/);
  assert.match(shell,/if selected == \.remix && !existing\.canReceiveHostedRemix/);
  assert.match(canvas,/var canReceiveHostedRemix:Bool\{canLeaveHostedRoute && !boardDraftMode && canvasSource != "community"\}/);
  assert.match(canvas,/guard !busy,!closing,!boardDraftMode,canvasSource != "community",!reviewModalActive else\{return false\}/);
});

test('Step 4 advances the previously held search packaging gate explicitly',()=>{
  const primary=build.split('\n').find(line=>line.startsWith('swiftc ')&&line.includes('$APP/Contents/MacOS/Paradise'));
  assert.match(primary,/PARADISE_LOCAL_SEARCH/);
  assert.match(primary,/paradise-search\.swift/);
  assert.doesNotMatch(build,/rm -f -- "\$RES\/packages\/phase3-host\/paradise-search\.mjs"/);
  assert.match(shell,/#if PARADISE_LOCAL_SEARCH && PARADISE_HOSTED_COMMUNITY && PARADISE_HOSTED_AGENT\s+fileprivate let searchButton/);
  assert.match(social,/feedQuery\.placeholderString="Search local posts"/);
});

test('package smoke requires each actual hosted local surface and shutdown of each exact process',()=>{
  assert.match(shell,/var hasInlineCommunity:Bool\{inlineCommunity\?\.contentSurface\.window===window && inlineCommunity\?\.hasHostedSurface==true\}/);
  assert.match(shell,/l\.hasInlineCommunity\}\),l\.window\.contentView===shell,l\.children\["local social workspace"\]==nil,l\.window\.firstResponder===l\.communityBack,l\.hostedCommunitySelfTest\(\)/);
  assert.match(shell,/l\.hasInlineAgent\}\),l\.agentSessionIdle,l\.window\.contentView===shell,l\.children\["local agent"\]==nil,l\.window\.firstResponder===l\.agentBack,l\.hostedAgentSelfTest\(\)/);
  assert.match(shell,/l\.communityHostStopped else\{failSmoke\(64\)\}/);
  assert.match(shell,/l\.agentHostStopped else\{failSmoke\(65\)\}/);
  assert.match(shell,/if let panel=inlineCommunity\{\s+panel\.closeResources\(\)[\s\S]*?while panel\.bridge\.isRunning && Date\(\)<deadline[\s\S]*?running\.append\(panel\.bridge\.child\)/);
  assert.match(shell,/if let panel=inlineAgent\{\s+panel\.closeResources\(\)\s+running\.append\(panel\.bridge\.child\)/);
  assert.match(shell,/for p in running where p\.isRunning\{p\.terminate\(\)\}/);
});

test('installed launcher smoke observes actual Canvas idle before returning to Community or Agent and reaps failures',()=>{
 const smoke=readFileSync(new URL('../../native/macos/launcher.swift',import.meta.url),'utf8');
 assert.match(smoke,/func failSmoke\(_ code:Int32\)->Never\{l\.shutdown\(\);exit\(code\)\}/);
 assert.match(smoke,/guard wait\(\{l\.hasInlineBoard\}\) else\{failSmoke\(59\)\}\n#endif\n\s*l\.communityNav\.performClick/);
 assert.match(smoke,/guard wait\(\{l\.hasInlineBoard\}\) else\{failSmoke\(62\)\}\n#endif\n\s*l\.agentNav\.performClick/);
 assert.match(smoke,/guard wait\(\{l\.hasInlineCommunity\}\),l\.window\.contentView===shell else\{failSmoke\(60\)\}/);
});

test('trusted installed bundle resource root is canonicalized before child CLI paths, not user roots',()=>{
 const init=section(shell,'init(root:URL,resources:URL)throws{','window.title="Paradise"');
 assert.match(init,/canonicalPath\(resources\.path\),lstat\(exactResources,&info\)==0/);
 assert.match(init,/self\.root=root;self\.resources=URL\(fileURLWithPath:exactResources,isDirectory:true\)/);
 assert.match(init,/try privateDir\(root\)/);
 const bridge=readFileSync(new URL('../social-network/native-local-bridge.mjs',import.meta.url),'utf8');
 assert.match(bridge,/import\.meta\.url===pathToFileURL\(process\.argv\[1\]\)\.href/);
});
