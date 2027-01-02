import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const load=p=>readFileSync(new URL('../../native/macos/'+p,import.meta.url),'utf8');
const agent=load('companion.swift'),core=load('paradise-responsiveness.swift'),canvas=load('phase3-tools.swift'),search=load('paradise-search.swift');
const section=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i+a.length);assert.ok(i>=0&&j>i);return s.slice(i,j)};
test('pre-Send preparation is metadata-only and cannot access the trusted bridge',()=>{
 const readiness=section(core,'struct ParadiseDraftReadiness','final class ParadiseLatencyProbe');
 assert.match(readiness,/text\.utf8\.prefix\(8193\)\.count<=8192/);
 assert.match(readiness,/guard !composing else\{return \.composing\}/);
 assert.match(readiness,/revision=UUID\(\);status=Self\.classify/);
 assert.doesNotMatch(readiness,/var\s+\w+\s*:\s*(?:String|Data)\s*=/u); // no stored draft text
 assert.doesNotMatch(readiness,/\b(?:URLSession|FileHandle|Process|UserDefaults|Timer|bridge|request)\b/u);
 const prepare=section(agent,'private func prepareDraft()', 'func setHostedVisible');
 assert.match(prepare,/connected && !busy && !closed && \(!hosted \|\| hostedVisible\)/);
 assert.match(prepare,/field===prompt else\{return\}/);
 assert.doesNotMatch(prepare,/\b(?:bridge\.call|request|confirm|heartbeatTransient|displayTranscript|invalidateConversationSearch)\b/u);
});
test('canonical Send still independently validates exact text and per-provider consent',()=>{
 const turn=section(agent,'@objc func turn()', '@objc func showCompanion');
 assert.match(turn,/hasMarkedText\(\)/);
 assert.match(turn,/prompt\.stringValue\.utf8\.count<=8192/);
 assert.match(turn,/confirm\("Use your ChatGPT plan for this message\?"/);
 assert.match(turn,/confirm\("Send this metered request\?"/);
 assert.match(turn,/"text":prompt\.stringValue/);
 assert.doesNotMatch(turn,/draftReadiness\.status|draftReadiness\.revision/);
});
test('preparation is invalidated at route, request, transport and close boundaries',()=>{
 for(const [a,b] of [['func setHostedVisible','func refresh()'],['private func agentTransportLost','private func observeHeartbeat'],['func request(_ m:[String:Any],done:@escaping(DemoReply)->Void){','@objc func list()'],['@objc func disconnect()','func hostedPresentationSelfTest']]){
  assert.match(section(agent.slice(agent.indexOf('final class LocalAgentPanel')),a,b),/discardDraftPreparation\(\)/);
 }
 assert.match(agent,/draftStatus\.latency\.report\("draft-status-draw"\)/);
 assert.match(agent,/ParadiseDraftReadiness\.selfTest\(\),ParadiseLatencyProbe\.selfTest\(\)/);
});
test('latency probes are explicit, bounded, aggregate-only and no polling',()=>{
 const probe=section(core,'final class ParadiseLatencyProbe','final class ParadiseMeasuredStatusField');
 assert.match(probe,/CommandLine\.arguments\.contains\("--measure-responsiveness"\)/);
 assert.match(probe,/guard enabled,pending==nil else\{return\}/);
 assert.match(probe,/if samples\.count<256/);
 assert.match(probe,/cursor=\(cursor\+1\)%256/);
 assert.match(probe,/func cancel\(\)\{pending=nil\}/);
 assert.match(probe,/FileHandle\.standardError\.write\(Data\(msg\.utf8\)\)/);
 assert.doesNotMatch(probe,/\b(?:Timer|URLSession|UserDefaults|FileManager|Process)\b/u);
});
test('Canvas and palette instrument existing synchronous revisions, not extra dispatches',()=>{
 assert.match(canvas,/defer\{interactionLatency\.finish\(\)\}/);
 assert.match(canvas,/if previous != d\.preview \{\s*interactionLatency\.begin\(\)/);
 assert.match(canvas,/func reportResponsiveness\(\)\{interactionLatency\.report/);
 assert.match(search,/queryLatency\.begin\(\);defer\{queryLatency\.finish\(\)\}/);
 assert.match(search,/let nextHits=ParadiseSearchRanking\.rank\(snapshot\(\),field\.stringValue\)/);
 assert.match(search,/queryLatency\.report\("palette-refresh-handler"\)/);
});
test('all relevant native compilation routes include the shared dependency-free source',()=>{
 for(const name of ['check-swift.sh','prove-beta.sh','prove-companion.sh']){
  const lines=load(name).split('\n').filter(l=>/^(?:check |swiftc )/.test(l)&&/(?:companion|phase3-tools|paradise-search)\.swift/.test(l));
  assert.ok(lines.length);for(const l of lines) assert.match(l,/paradise-responsiveness\.swift/);
 }
});

test('primary Mac entry accepts precisely the explicit diagnostics flag; not ordinary launch',()=>{
 const launcher=load('launcher.swift');
 assert.match(launcher,/guard args\.isEmpty \|\| smoke \|\| fixture \|\| perf \|\| args == \["--measure-responsiveness"\],let resources/);
 assert.match(launcher,/let perf=args\.count==3 && args\[0\]=="--package-performance-smoke" && \["launch","idle"\]\.contains\(args\[2\]\)/);
 assert.match(launcher,/if perf && !freshPerformanceRoot\(args\[1\]\)\{exit\(2\)\}/);
 assert.match(launcher,/#if PARADISE_UI_POLISH_FIXTURE[^]*?guard fixture else\{exit\(2\)\}\s*#else\s*let fixture=false/);
 assert.match(agent,/if state != "working"\{routeHeartbeat\.acceptedSendLatency\.cancel\(\)\}/);
});
