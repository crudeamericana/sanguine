import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=p=>readFileSync(new URL('../../native/macos/'+p,import.meta.url),'utf8');
const swift=src('agent-stream.swift'),agent=src('companion.swift'),proof=src('prove-agent-streaming.sh'),packageScript=src('prove-beta.sh');
const section=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i+a.length);assert.ok(i>=0&&j>i);return s.slice(i,j)};
test('native canonical parser is QA-only, exact byte/identity schema and terminal digest',()=>{
 assert.match(swift,/^#if PARADISE_AGENT_STREAM_FIXTURE/);
 assert.match(swift,/maxRequest=12000,maxFrame=4096,maxDelta=1024,maxText=8192,maxFrames=256/);
 assert.match(swift,/CFGetTypeID\(number\) != CFBooleanGetTypeID\(\)/);
 assert.match(swift,/Data\(turn\.utf8\)==Data\(binding\.turnId\.utf8\),Data\(epoch\.utf8\)==Data\(binding\.epoch\.utf8\)/);
 assert.match(swift,/Set\(obj\.keys\)==keys,Data\(canonical\.utf8\)==line/);
 assert.match(swift,/guard f\.seq==seq,\(seq==0 \? f\.kind=="started":f\.kind != "started"\)/);
 assert.match(swift,/f\.bytes==accepted\.count,f\.digest==AgentStreamWire\.digest\(accepted\)/);
 assert.match(swift,/guard !invalid,line\.isEmpty,let t=terminal/);
 assert.match(swift,/guard terminal==nil,line\.count<AgentStreamWire\.maxFrame/);
});
test('native child is dedicated private EOF transport, off-main bounded IO, cancellation and reaping',()=>{
 assert.match(swift,/queue\.async\{\[self\] in\s*let result=execute/);
 assert.match(swift,/child\.arguments=\[script,"--turn",binding\.turnId,binding\.epoch\]/);
 assert.match(swift,/child\.standardInput=input;child\.standardOutput=output;child\.standardError=FileHandle\.nullDevice/);
 assert.match(swift,/F_SETNOSIGPIPE/);assert.match(swift,/O_NONBLOCK/);assert.match(swift,/Darwin\.poll\(&p,1,100\)/);
 assert.match(swift,/guard !stopped,DispatchTime\.now\(\)\.uptimeNanoseconds<deadline/);
 assert.match(swift,/try input\.fileHandleForWriting\.close\(\)/);
 assert.match(swift,/if n==0\{break\}/);assert.match(swift,/guard child\.terminationStatus==0 else\{throw/);
 assert.ok(swift.indexOf('guard child.terminationStatus==0')<swift.indexOf('return try receiver.finish()'));
 assert.match(swift,/child\.waitUntilExit\(\)/);assert.match(swift,/func cancel\(\)\{lock\.lock\(\);cancelled=true;pending=nil/);
});
test('one bounded main-queue partial mailbox, no continuous timer or fake animation',()=>{
 assert.match(swift,/pending=text;let now=DispatchTime\.now\(\)\.uptimeNanoseconds/);
 assert.match(swift,/guard !scheduled,lastPublish==0 \|\| now-lastPublish>=33_333_333/);
 assert.match(swift,/scheduled=true;lastPublish=now;lock\.unlock\(\)/);
 assert.match(swift,/DispatchQueue\.main\.async\{\[self\] in\s*lock\.lock\(\);let value=cancelled \? nil:pending;pending=nil;scheduled=false/);
 assert.doesNotMatch(swift,/Timer\.scheduledTimer|NSAnimationContext|URLSession|UserDefaults/);
});
test('only same explicit Send can start synthetic child, no draft or ordinary provider authority',()=>{
 const turn=section(agent,'private func turnStreamFixture()','func streamFixtureSelfTest()');
 assert.match(turn,/fixtureStream==nil,!busy,!closed,!resourcesClosed/);
 assert.match(turn,/!connected,\(!hosted \|\| hostedVisible\),grant\.state == \.off,cloudKey\.stringValue\.isEmpty/);
 assert.match(turn,/hasMarkedText\(\)/);assert.match(turn,/approvedText\.utf8\.count<=8192/);
 assert.match(turn,/stream\.start\(approvedText:approvedText/);
 assert.doesNotMatch(turn,/bridge\.call|displayTranscript\.(?:begin|finish)|observeHeartbeat|planApproved|meteredApproved/);
 const ordinary=section(agent,'@objc func turn(){','@objc func showCompanion');
 assert.match(ordinary,/#if PARADISE_AGENT_STREAM_FIXTURE\s*if fixtureConfig != nil\{turnStreamFixture\(\);return\}\s*#endif/);
 const prepare=section(agent,'private func prepareDraft()','func setHostedVisible');
 assert.doesNotMatch(prepare,/fixtureStream|turnStreamFixture|\.start\(/);
 assert.match(agent,/guard fixtureConfig==nil else\{return\}/);
});
test('native partial/final response checked against exact active bridge and generation, hidden/closed state invalidates',()=>{
 assert.match(agent,/self\.fixtureStream===stream,self\.fixtureBinding==binding,\s*!self\.closed,!self\.resourcesClosed,\(!self\.hosted \|\| self\.hostedVisible\)/);
 assert.match(agent,/Synthetic partial · incomplete/);
 assert.match(agent,/let current=self\.fixtureBinding==binding/);
 assert.match(agent,/self\.fixtureStream=nil;self\.fixtureBinding=nil;self\.busy=false/);
 assert.match(agent,/if current && \(!self\.hosted \|\| self\.hostedVisible\)/);
 assert.match(agent,/fixtureBinding=nil;fixtureEpoch=AgentStreamBinding\.opaque\(\);fixtureStream\?\.cancel\(\)/);
 for(const [a,b] of [['func setHostedVisible','func refresh()'],['private func agentTransportLost','private func observeHeartbeat'],['func closeResources()','final class Companion: NSObject']])assert.match(section(agent,a,b),/cancelStreamFixture\(clear:true\)/);
 assert.match(agent,/routeHeartbeat\.stringValue="Synthetic QA · no AI provider"/);
 assert.match(agent,/response\.setAccessibilityLabel\("Synthetic response · not AI"\)/);
});
test('native smoke compile gate deliberately excluded from shipping, uses real same mounted composer and actor lifecycle',()=>{
 assert.match(proof,/-D PARADISE_AGENT_STREAM_FIXTURE/);assert.match(proof,/-framework AppKit -framework CryptoKit/);
 assert.match(proof,/sandbox-exec -p '\(version 1\) \(allow default\) \(deny network\*\)'/);
 assert.match(proof,/--agent-stream-fixture-smoke/);
 assert.doesNotMatch(packageScript,/PARADISE_AGENT_STREAM_FIXTURE|agent-stream\.swift|stream-fixture-host\.mjs/);
 const smoke=section(agent,'func streamFixtureSelfTest()','private func discardDraftPreparation');
 assert.match(smoke,/send\.performClick\(nil\)/);assert.match(smoke,/stop\.performClick\(nil\)/);
 assert.match(smoke,/setHostedVisible\(false\)/);assert.match(smoke,/closeResources\(\)/);
 assert.match(smoke,/displayTranscript\.text\.isEmpty/);
});
