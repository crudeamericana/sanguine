import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../../native/macos/'+name,import.meta.url),'utf8');
const shell=read('launcher.swift'),tools=read('phase3-tools.swift'),agent=read('companion.swift'),theme=read('paradise-theme.swift'),search=read('paradise-search.swift');
test('route footer and destination focus commit after the existing departure guard',()=>{
 assert.match(shell,/guard canLeaveCurrentArea[^]*?hideCurrentHostedRoute\(\)[^]*?area=next;routeGeneration &\+= 1[^]*?status\.stringValue=routeStatus\(next\)/);
 assert.match(shell,/private func focusCurrentRoute\(\)[^]*?control\.window===window[^]*?makeFirstResponder\(control\)/);
 for(const [id,route] of [['canvas','workspace'],['community','community'],['agent','agent']])assert.ok(shell.includes('case "'+id+'":if showArea(.'+route+'){focusCurrentRoute()}'));
 assert.match(shell,/let generation=routeGeneration[^]*?if self\.routeGeneration==generation\{self\.status\.stringValue/);
});
test('hosted Canvas delegates vertical scrolling to shell without removing standalone scroll',()=>{
 assert.match(tools,/if scrollable && !hosted\{\s*let sc=NSScrollView\(\)/);
 assert.match(tools,/else\{item\.view=content\}\s*if hosted\{hostedTabContents\.append\(content\)/);
 assert.match(tools,/let selected=hostedTabContents\[visibleTab\]\s*let contentHeight=selected\.fittingSize\.height/);
 assert.match(tools,/if abs\(constraint\.constant-height\)>0\.5\{constraint\.constant=height\}/);
 assert.match(shell,/self\.area == \.workspace,self\.inlinePanel===panel else\{return\}\s*self\.scrollRouteToTop\(\)/);
});
test('canonical Sanguine button styling uses explicit native attributed foreground',()=>{
 assert.match(theme,/button\.bezelColor\s*=\s*emphasized \? accent : nil/);
 assert.match(theme,/NSAttributedString\(string:\s*button\.title, attributes: \[\.font: [^]*?\.foregroundColor: emphasized \? onAccent : text\]\)/);
 assert.match(theme,/\.foregroundColor:\s*emphasized \? onAccent : text/);
 assert.match(shell,/button\.updateSelection\(active\)/);
 assert.match(shell,/let color=active \? ParadiseTheme\.heading:ParadiseTheme\.text[^]*?\.foregroundColor:color/);
 assert.match(search,/ParadiseTheme\.styleButton\(openButton,emphasized:true\)/);
 assert.match(agent,/connectionMode\.selectedSegmentBezelColor=ParadiseTheme\.accent/);
});
test('Agent panel switch resets only scoped display, not authority, with busy gate',()=>{
 const a=agent.slice(agent.indexOf('@objc fileprivate func selectConnectionMode'),agent.indexOf('@objc private func toggleAdvancedConnections'));
 assert.match(a,/responseConnectionMode[^]*?mode != connectionMode\.selectedSegment[^]*?response\.stringValue=connected/);
 assert.doesNotMatch(a,/connected=|bridge\.call|clearDisplayTranscript\(|grant\s*=/);
 assert.match(agent,/connectionMode\.isEnabled = !busy && !closed/);
 assert.match(agent,/self\.last=r\s*self\.presentResponse\(r\.text,setupMode:setupMode\)/);
});
test('background ChatGPT status owns its intrinsic panel, not current selection',()=>{
 assert.match(agent,/case "plan-status","plan-models":return 1/);
 assert.match(agent,/case "hardware","list","model-review","model-pull-start","model-pull-status","model-pull-cancel":return 0/);
 assert.match(agent,/case "provider-options":return 2/);
 assert.match(agent,/let setupMode=Self\.setupConnectionMode\(kind,selected:connectionMode\.selectedSegment\)/);
 assert.match(agent,/private func presentResponse[^]*?guard setupMode==nil \|\| setupMode==connectionMode\.selectedSegment else\{return\}\s*responseConnectionMode=setupMode;response\.stringValue=text/);
 assert.match(agent,/presentResponse\("Synthetic background plan status",setupMode:Self\.setupConnectionMode\("plan-status",selected:0\)\)\s*guard response\.stringValue=="Synthetic local diagnostics" else\{return false\}/);
});
test('disposable interactive fixture refuses normal startup and is excluded from release compile',()=>{
 assert.match(shell,/#if PARADISE_UI_POLISH_FIXTURE[^]*?guard fixture else\{exit\(2\)\}\s*#else\s*let fixture=false/);
 assert.doesNotMatch(read('prove-beta.sh'),/PARADISE_UI_POLISH_FIXTURE/);
});
