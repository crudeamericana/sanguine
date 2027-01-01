import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=n=>readFileSync(new URL('../../native/macos/'+n,import.meta.url),'utf8');
const shell=read('launcher.swift'),board=read('phase3-tools.swift'),search=read('paradise-search.swift');
test('native Edit uses the active responder with no clipboard or host interception',()=>{
 const menu=shell.slice(shell.indexOf('static func installApplicationMenu'),shell.indexOf('static func main()',shell.indexOf('static func installApplicationMenu')));
 for(const name of ['cut','copy','paste','selectAll'])assert.match(menu,new RegExp('NSText\\.'+name+'\\(_:\\)'));
 assert.match(menu,/item\.target=nil/);
 assert.doesNotMatch(menu,/NSPasteboard|bridge|request\(/);
 assert.match(search,/selectAll\.target==nil,selectAll\.action==#selector\(NSText\.selectAll\(_:\)\)/);
 assert.match(search,/NSApp\.sendAction\(action,to:editor,from:selectAll\)/);
 assert.match(search,/editor\.selectedRange==NSRange\(location:0,length:6\)/);
});
test('board has a semantic AX group and keyboard-only selection with no geometry mutation',()=>{
 const choice=board.slice(board.indexOf('private func chooseAdjacent'),board.indexOf('static func selectionAccessibilitySelfTest'));
 assert.match(board,/setAccessibilityRole\(\.group\)/);
 assert.match(choice,/guard enabled,boardActive,revision != nil,drag==nil,panGesture==nil,!items\.isEmpty/);
 assert.match(choice,/selected=id;onSelect\?\(id\)/);
 assert.doesNotMatch(choice,/onGeometry|reviewGeometry|request\(/);
 assert.match(board,/board\.items==rows,board\.revision=="fixture"/);
});
test('hosted context focus stays on current mounted page; search restores live visible original control',()=>{
 for(const back of ['canvasBack','communityBack','agentBack'])assert.match(shell,new RegExp('window\\.makeFirstResponder\\('+back+'\\)'));
 assert.match(search,/self\.previousFocus=editor\.delegate as\? NSView/);
 assert.match(search,/focus\.window===owner,!focus\.isHiddenOrHasHiddenAncestor/);
});
