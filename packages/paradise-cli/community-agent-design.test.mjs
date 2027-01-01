import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=n=>readFileSync(new URL('../../native/macos/'+n,import.meta.url),'utf8');
const shell=read('launcher.swift'), community=read('social-local.swift'), agent=read('companion.swift');
const between=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)+a.length));
test('ordinary Community account and feed use single outer workspace scroll and real authorization phases',()=>{
 assert.match(community,/home=stack\(\[canvasPublishContext,feedList,communityContext,revealButton\],immersive:true\)/);
 assert.match(community,/account=stack\(\[accountTitle,accountGuide,vaultGate,identityGate,profileEditor,recoveryDisclosure,recoveryPanel\],immersive:true\)/);
 assert.match(community,/vaultGate\.isHidden=unlocked\s*identityGate\.isHidden = !unlocked\s*profileEditor\.isHidden = selectedActor==nil \|\| !unlocked/);
 assert.match(community,/unlocked && selectedActor != nil \? \.topTabsBezelBorder:\.noTabsNoBorder/);
 assert.match(community,/guard contentHeight\.isFinite,contentHeight>=0,contentHeight<=60000 else\{return\}/);
 assert.match(community,/if hosted && immersive\{[^]*?return s\s*\}/);
});
test('selected post displays real bounded content and exclusively replaces feed; lock clears both',()=>{
 const selection=between(community,'private func selectCommunityIndex(','@objc private func dismissCommunityContext(');
 assert.match(selection,/guard presentationReady,unlocked,selectedActor != nil,!busy,communityCards\.indices\.contains\(index\)/);
 assert.match(selection,/communitySelectionBody\.stringValue=String\(\(item\["text"\] as\? String[^]*?\.prefix\(1024\)\)/);
 assert.match(community,/feedList\.isHidden\s*=\s*communitySelected != nil/);
 assert.match(community,/func clearCommunity\(\)\{[^]*?communitySelectionBody\.stringValue="";communitySelectionMeta\.stringValue=""/);
 assert.match(community,/func clearPrivateViews\(preserveInitialExport:Bool=false\)\{\s*if !preserveInitialExport\{clearCanvasPublication\(\)\}[^]*?selectedActor=nil;setTechnicalDetails\(false\)[^]*?clearCommunity\(\)/);
 assert.match(community,/communityContextClose\.scrollToVisible\(communityContextClose\.bounds\);window\.makeFirstResponder\(communityContextClose\)/);
});
test('Agent setup, conversation and active control visibility are derived from existing session state, never connect',()=>{
 const presentation=between(agent,'private func updateHostedSessionPresentation(){','@objc private func toggleConnectionDetails()');
 assert.match(presentation,/let active=connected \|\| busy \|\| planWaiting \|\| mcpConnected \|\| downloadActive/);
 assert.match(presentation,/chatWorkspace\.isHidden = !connected/);
 assert.match(presentation,/stop\.isHidden = !active \|\| closed/);
 assert.match(presentation,/if downloadActive\{localDownloadDisclosure\.state = \.on;localDownloadDetails\.isHidden=false\}/);
 assert.doesNotMatch(presentation,/\b(request|turn|connect|confirm|beginPlan|download)\(/);
 const toggle=between(agent,'@objc private func toggleLocalDownloadDetails(){','private func updateHostedSessionPresentation()');
 assert.match(toggle,/guard !downloadActive else\{localDownloadDisclosure\.state = \.on;return\}/);
 assert.doesNotMatch(toggle,/request\(|reviewModelDownload\(|scanHardware\(/);
 assert.match(agent,/reopenConnection\.target=self;reopenConnection\.action=#selector\(showChat\)/);
 assert.match(shell,/LocalAgentPanel\(bridge:bridge,hostedIn:window,onShowChat:/);
});
