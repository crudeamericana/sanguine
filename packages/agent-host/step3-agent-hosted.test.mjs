// Portable guards for native source contracts. These deliberately do not
// stand in for the actual macOS packaged smoke and AppKit interaction.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../../native/macos/companion.swift',import.meta.url),'utf8');
const panel=source.slice(source.indexOf('final class LocalAgentPanel'),source.indexOf('final class Companion: NSObject'));
const section=(start,end)=>panel.slice(panel.indexOf(start),panel.indexOf(end));
test('hosted agent is direct AppKit content, with no takeover of shell or standalone entry',()=>{
  assert.match(panel,/init\(bridge:DemoBridge,hostedIn:NSWindow\?=nil,onShowChat:\(\(\)->Void\)\?=nil\)/);
  assert.match(panel,/self\.window=hostedIn \?\? NSPanel/);
  assert.match(panel,/if !hosted\{window\.title=.*?window\.delegate=self;/);
  assert.match(panel,/if hosted\{\s*contentSurface=stack;/);
  assert.match(panel,/if !hosted\{window\.contentView=contentSurface;window\.center\(\)\}/);
  assert.match(panel,/func showChat\(\)\{\s*if hosted\{onShowChat\?\(\)\}else\{window\.makeKeyAndOrderFront\(nil\)\}/);
  assert.match(source,/#if !PARADISE_HOSTED_AGENT\s*@main struct CompanionEntry/);
  assert.match(panel,/if !hosted\{NSApp\.terminate\(nil\)\}/);
});
test('switching routes retains authorized work, clears unsent secrets and never dispatches',()=>{
  const visible=section('func setHostedVisible(', 'func refresh()');
  assert.match(visible,/guard hosted,hostedVisible != visible else\{return\}/);
  assert.match(visible,/if !visible\{[\s\S]*cloudKey\.stringValue="";grant\.state = \.off/);
  assert.doesNotMatch(visible,/\b(?:request|disconnect|bridge\.call|startAppearancePipe|Timer)\(/);
  assert.match(panel,/if !self\.hosted \|\| self\.hostedVisible\{\s*self\.contentSurface\.layoutSubtreeIfNeeded\(\)/);
  const confirmation=section('func confirm(', '@objc func selectCompatible');
  assert.match(confirmation,/guard !closed, !hosted \|\| hostedVisible else\{return false\}/);
  assert.match(confirmation,/return accepted && !closed && \(!hosted \|\| hostedVisible\)/);
  assert.match(panel,/guard connected,!busy,!closed,\(!hosted \|\| hostedVisible\) else\{return\}/);
});
test('agent appearance is closed-schema and clearing is fail-closed, never a connection or authority path',()=>{
  const appearance=section('private func acceptAppearance(', '@objc func updatePetAppearance');
  assert.match(appearance,/let valid = !closed && \(recipe\.map\{CompanionPetView\.validSharedAppearance\(\$0\)\} \?\? true\)/);
  assert.match(appearance,/else\{sharedAppearance=nil\}/);
  assert.match(appearance,/func applyHostedAppearance\(_ cosmetics:\[String:Any\]\?\)->Bool\{\s*guard hosted else\{return false\};return acceptAppearance\(cosmetics\)/);
  assert.match(appearance,/guard !hosted,appearanceReader==nil else\{return\}/);
  assert.doesNotMatch(appearance,/\b(?:request|bridge\.call|connect|NSWorkspace\.shared\.open)\(/);
});
test('hosted UI lifecycle closes only its own bridge and pet and preserves bounded response framing',()=>{
  assert.match(source,/fcntl\(input\.fileHandleForWriting\.fileDescriptor,F_SETNOSIGPIPE,1\)/);
  assert.match(source,/guard !shutdownRequested else\{lifecycleLock\.unlock\(\);return\}/);
  assert.match(source,/shutdownRequested=true;lifecycleLock\.unlock\(\)/);
  assert.match(source,/guard !self\.failed,!self\.isClosing,data\.count<=12000,self\.child\.isRunning/);
  assert.match(source,/guard !self\.isClosing else\{throw/);
  assert.match(panel,/guard !resourcesClosed else\{return\};resourcesClosed=true;hostedVisible=false/);
  assert.match(panel,/pet\.orderOut\(nil\);disconnect\(\);bridge\.close\(\)/);
  assert.match(panel,/acceptAppearance\(nil\);petView\.clear\(\)/);
  assert.match(panel,/func hostedPresentationSelfTest\(\)->Bool/);
  assert.match(panel,/contentSurface\.window === window,window\.contentView !== contentSurface/);
});
test('opening the route leaves provider, login and prompt explicit; paid and tool reviews retain consent',()=>{
  const init=section('init(bridge:DemoBridge,hostedIn:', '@objc fileprivate func selectConnectionMode');
  assert.doesNotMatch(init,/\b(?:request|bridge\.call|beginPlan|selectCloud|connectMCP|reviewMCP)\(/);
  assert.match(panel,/confirm\("Use your ChatGPT plan for this message\?"/);
  assert.match(panel,/confirm\("Send this metered request\?"/);
  assert.match(panel,/"meteredApproved":true/);
  assert.match(panel,/confirm\("Approve this exact MCP tool call\?"/);
  assert.match(panel,/"ticket":ticket,"digest":digest,"approved":true/);
});
test('temporary conversation is byte-and-turn bounded exact presentation, never provider context',()=>{
  const display=source.slice(source.indexOf('private struct LocalAgentDisplayTranscript'),source.indexOf('final class LocalAgentPanel'));
  assert.match(display,/maxTurns=8,maxBytes=64\*1024/);
  assert.match(display,/prompt\.utf8\.count<=8192/);
  assert.match(display,/guard reply\.utf8\.count<=20000 else\{turns\.removeLast\(\);return false\}/);
  assert.match(display,/while turns\.count>Self\.maxTurns \|\| \(turns\.count>1 && text\.utf8\.count>Self\.maxBytes\)/);
  assert.match(display,/mutating func clear\(\)\{turns\.removeAll\(\)\}/);
  assert.doesNotMatch(display,/\b(?:FileManager|FileHandle|Process|URLSession|JSONSerialization|UserDefaults)\b/);
  const request=section('func request(_ m:', '@objc func list()');
  assert.match(request,/let displayTurn=kind=="prompt" && dispatched && displayTranscript\.begin\(m\["text"\] as\? String \?\? ""\)/);
  assert.match(request,/self\.displayTranscript\.finish\(r\.text,ok:r\.ok\)/);
  assert.match(request,/bridge\.call\(m\)/);
  assert.doesNotMatch(request,/displayTranscript\.(?:finish|begin)\([^\n]*\b(?:details|key|grants)\b/);
  assert.match(request,/self\.last=r\s*if setupMode==nil \|\| setupMode==self\.connectionMode\.selectedSegment\{\s*self\.responseConnectionMode=setupMode;self\.response\.stringValue=r\.text/);
  assert.match(request,/self\.response\.isHidden=displayed/);
  assert.match(panel,/LocalAgentDisplayTranscript\.selfTest\(\)/);
});
test('temporary conversation clears on connection/session change, transport loss and disconnect, not route navigation',()=>{
  const request=section('func request(_ m:', '@objc func list()');
  assert.match(request,/\["select","compatible","acp","cloud","plan-start","plan-select","plan-model-select","plan-signout","disconnect"\]\.contains\(kind\)\{\s*clearDisplayTranscript\(\)/);
  assert.match(section('private func agentTransportLost()', 'private func observeHeartbeat('),/clearDisplayTranscript\(\)/);
  assert.match(panel,/@objc func disconnect\(\)\{[\s\S]*?clearDisplayTranscript\(\)/);
  assert.doesNotMatch(section('func setHostedVisible(', 'func refresh()'),/clearDisplayTranscript\(/);
});

test('native ordinary one-response bridge uses bounded nonblocking pipe reads and keeps QA unshipped',()=>{
 const bridge=source.slice(source.indexOf('final class DemoBridge'),source.indexOf('final class RecallPanel'));
 assert.match(bridge,/F_SETFL,flags \| O_NONBLOCK/);
 assert.match(bridge,/Darwin\.poll\(&p,1,100\)/);
 assert.match(bridge,/Darwin\.read\(fd,\$0\.baseAddress!,4096\)/);
 assert.match(bridge,/uptimeNanoseconds<deadline/);
 assert.match(bridge,/pending\.count\+n<=24096/);
 assert.match(bridge,/end-self\.pending\.startIndex<20000/);
 assert.match(bridge,/guard self\.pending\.isEmpty,extraReady>=0/);
 assert.doesNotMatch(bridge,/\.read\(upToCount:/);
 assert.match(source,/#if PARADISE_BRIDGE_TRANSPORT_FIXTURE\nif args\.count/);
 const packageScript=readFileSync(new URL('../../native/macos/prove-beta.sh',import.meta.url),'utf8');
 assert.doesNotMatch(packageScript,/PARADISE_BRIDGE_TRANSPORT_FIXTURE|bridge-transport-fixture\.mjs/);
});
