import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const launcher=readFileSync(new URL('../../native/macos/launcher.swift',import.meta.url),'utf8');
const section=(begin,end)=>{
 const start=launcher.indexOf(begin),stop=launcher.indexOf(end,start+begin.length);
 assert.ok(start>=0&&stop>start,begin+' section present');return launcher.slice(start,stop);
};

// These are portable source/authority contract checks, not proof that an
// AppKit window has rendered or that keyboard/scroll behavior works on Mac.
test('primary shell has one stable host and exactly three primary routes',()=>{
 assert.match(launcher,/var area:LauncherArea = \.workspace/);
 assert.match(launcher,/let primaryNavigation:\[\(ParadiseSourceButton,LauncherArea,String\)\]=\[\(workspaceNav,\.workspace,"1"\),\(communityNav,\.community,"2"\),\(agentNav,\.agent,"3"\)\]/);
 assert.match(launcher,/button\.keyEquivalent=key;button\.keyEquivalentModifierMask = \.command/);
 assert.equal([...launcher.matchAll(/window\.contentView=(?!=)/g)].length,1);
 assert.match(launcher,/window\.contentView=shell/);
 assert.match(launcher,/content\.addSubview\(pageHost\)/);
 assert.match(launcher,/scroll\.bottomAnchor\.constraint\(equalTo:footer\.topAnchor/);
 assert.match(launcher,/@main\s+struct LauncherEntry/);
 assert.doesNotMatch(section('func renderNavigation()', 'func privateDir('),/window\.contentView\s*=/);
});

test('route/disclosure changes are presentation-only and do not start any process',()=>{
 const init=section('init(root:URL,resources:URL)throws{','private func showArea(');
 assert.doesNotMatch(init,/\b(?:child|openWorkspace|openLocalAgent|openSocial|openTools|installSample|openNode|openTerminal)\s*\(/);
 const nav=section('private func showArea(','func privateDir(');
 assert.doesNotMatch(nav,/\b(?:Process|child|openWorkspace|openLocalAgent|openSocial|openTools|installSample|openNode|openTerminal|FileHandle|URLSession)\s*\(/);
 assert.match(nav,/guard \[workspaceNav,communityNav,agentNav\]\.contains\(where:\{\$0===sender\}\)/);
 assert.match(nav,/let offset=routeScroll\.contentView\.bounds\.minY[^]*?let previousOffset:CGFloat=area == \.agent && inlineRecall != nil \? \(recallReturnOffset\?\.y \?\? offset\):offset[^]*?routeOffsets\[area\]=previousOffset/);
 assert.match(nav,/area=next;routeGeneration &\+= 1;settingsOpen=false;developerOpen=false/);
 assert.match(nav,/pageWidths\.removeValue\(forKey:key\)\?\.isActive=false/);
 assert.match(nav,/if pageWidths\[key\] != nil\{continue\}/);
 assert.match(nav,/window\.recalculateKeyViewLoop\(\)/);
});

test('developer actions remain nested under explicit Settings disclosure',()=>{
 assert.match(launcher,/let rail=NSStackView\(views:\[brand,sectionLabel,workspaceNav,communityNav,agentNav,NSBox\(\),settingsDisclosure\]\)/);
 assert.match(launcher,/settingsPage=page\([\s\S]*?\(developerDisclosure,"Explore optional local development tools\."\)\],contextual:true,contextLabel:"Local controls",back:settingsBack\)/);
 assert.match(launcher,/developerPage=page\([\s\S]*?\(sample,/);
 assert.match(launcher,/func toggleDeveloper\(\)\{\s*guard settingsOpen,!shuttingDown,window\.attachedSheet==nil,NSApp\.modalWindow==nil,!guideOpen else\{renderNavigation\(\);return\}/);
 assert.match(launcher,/if settingsOpen,developerOpen,let developer=developerPage/);
 assert.match(launcher,/guard canSuspendCurrentArea\(\) else\{renderNavigation\(\);status\.stringValue="Finish the current local action first\.";return\}/);
 assert.match(launcher,/hideCurrentHostedRoute\(\)\s*settingsOpen=true;developerOpen=false;guideOpen=false;routeGeneration &\+= 1/);
 assert.match(launcher,/if settingsOpen,developerOpen,let developer=developerPage\{visible\.append\(developer\)\}\s*else if settingsOpen,let settings=settingsPage\{visible\.append\(settings\)\}\s*else if let selected=pages\[area\]\{visible\.append\(selected\)\}/);
 assert.match(launcher,/guard !settingsOpen else\{return ParadiseSearchSnapshot\(entries:entries,scopes:scopes\)\}/);
 assert.match(launcher,/if entry\.action == \.openItem\{\s*guard !settingsOpen else\{return\}/);
 assert.match(launcher,/inlineCommunity\?\.setHostedVisible\(!settingsOpen && area == \.community/);
 assert.match(launcher,/inlineAgent\?\.setHostedVisible\(!settingsOpen && area == \.agent/);
 assert.match(launcher,/guard !shuttingDown,!busy,sample\.isEnabled else\{return\}/);
});

test('every existing feature route still has an explicit control',()=>{
 const pages=section('pages[.workspace]=page(', 'let rail=NSStackView');
 for(const button of ['startCanvas','startTemplate','phase3','browser','media','terminal','startAgent','recall','socialLocal','repos','rooms','appearance','node','manual','developerDisclosure','sample','companion','code','cleanup']){
  assert.ok(pages.includes('('+button+','),button+' missing from route presentation');
 }
 assert.match(launcher,/func openWorkspace\(\)\{child\("workspace",bin\("blood-canvas"\),\[\],cwd:root\.appendingPathComponent\("workspace"\)\)\}/);
 assert.match(launcher,/func openApprovedRemix\(\)\{[\s\S]*?guard children\["local social workspace"\]\?\.isRunning==true else\{return\}\s*[\s\S]*?showArea\(\.workspace\)/);
 assert.match(launcher,/Your Canvas opens in its own window\./);
 assert.match(launcher,/No cross-process view embedding/);
});

test('cards use semantic dynamic theme and native accessible controls',()=>{
 assert.match(launcher,/ParadiseTheme\.surface\.setFill\(\)/);
 assert.match(launcher,/NSBezierPath\(roundedRect:rect,xRadius:ParadiseTheme\.radius,yRadius:ParadiseTheme\.radius\)/);
 assert.match(launcher,/viewDidChangeEffectiveAppearance\(\)\{super\.viewDidChangeEffectiveAppearance\(\);needsDisplay=true\}/);
 assert.match(launcher,/ParadiseTheme\.styleButton\(button,emphasized:primary\)/);
 assert.match(launcher,/button\.setAccessibilityLabel\(button\.title\)/);
 assert.match(launcher,/button\.heightAnchor\.constraint\(greaterThanOrEqualToConstant:ParadiseTheme\.minControl\)/);
 assert.doesNotMatch(section('private final class ParadiseCard','final class Launcher:'),/\b(?:Process|JSONSerialization|FileHandle|URLSession|child)\s*\(/);
});

test('packaged Step 2 mounts only the same-process AppKit Canvas presentation in the shell',()=>{
 const tools=readFileSync(new URL('../../native/macos/phase3-tools.swift',import.meta.url),'utf8');
 const build=readFileSync(new URL('../../native/macos/prove-beta.sh',import.meta.url),'utf8');
 const check=readFileSync(new URL('../../native/macos/check-swift.sh',import.meta.url),'utf8');
 const compile=build.split('\n').find(line=>line.startsWith('swiftc ')&&line.includes('Contents/MacOS/Paradise'));
 assert.ok(compile.includes('-D PARADISE_INLINE_CANVAS')&&compile.includes('phase3-tools.swift')&&compile.includes('launcher.swift'));
 assert.match(check,/check launcher\.swift -D PARADISE_INLINE_CANVAS[^\n]*phase3-tools\.swift/);
 assert.match(tools,/#if !PARADISE_INLINE_CANVAS[^]*?@main struct ToolPanelEntry/);
 assert.match(tools,/if !hosted\{window\.contentView=contentSurface;window\.center\(\)\}/);
 const hosted=section('func openTools(_ route:String)','func openSocialLocal()');
 assert.match(hosted,/ToolBridge\(node:bin\("node"\)\.path,script:resource\("packages\/phase3-host\/native-bridge\.mjs"\)/);
 assert.match(hosted,/ToolPanel\(bridge:bridge,root:d,route:selected,hostedIn:window\)/);
 assert.match(hosted,/NSStackView\(views:\[bar,panel\.contentSurface\]\)/);
 assert.match(hosted,/pages\[\.workspace\]=surface;showArea\(\.workspace\)/);
 assert.match(launcher,/func openBloodWorkspace\(\)\{child\("workspace",bin\("blood-canvas"\)/);
 assert.match(launcher,/l\.hasInlineBoard\}\),l\.window\.contentView===shell,l\.children\["workspace tools"\]==nil/);
 assert.match(launcher,/l\.inlineHostStopped else\{failSmoke\(56\)\}/);
 assert.match(tools,/func closeResources\(\)[^]*?bridge\.close\(\)/);
 assert.match(tools,/func windowWillClose\(_ n:Notification\)\{closeResources\(\);if !hosted\{NSApp\.terminate\(nil\)\}\}/);
});
