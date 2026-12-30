import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {encodeBoard,decodeBoard} from './canvas-board.mjs';

const canvas=readFileSync(new URL('../../native/macos/main.blood',import.meta.url),'utf8');
const bloodTests=readFileSync(new URL('../../native/macos/layout_tests.blood',import.meta.url),'utf8');
function section(start,end){return canvas.split(start)[1].split(end)[0]}
const card={id:'1'.repeat(32),digest:'a'.repeat(64),size:'compact',text:'café\nnotes'};

test('portable host canonical board matches the stricter native parser contract',()=>{
 assert.deepEqual(decodeBoard(encodeBoard([card])),[card]);
 assert.deepEqual(decodeBoard('paradise-canvas-board-v2\n'),[]);
 assert.throws(()=>decodeBoard('paradise-canvas-board-v3\n'),/board/);
 for(const text of ['\u00a0','\u2003','x\u0085','x\u202e','x\u2066']){
  assert.throws(()=>encodeBoard([{...card,text}]),/board/);
 }
 assert.match(canvas,/if spatial && end == header\.len\(\) \{ return \.None \}/);
 assert.match(canvas,/if !projection_characters_ok\(text\) \{ return \.None \}/);
 assert.match(canvas,/for c in text\.chars\(\)/);
 assert.match(bloodTests,/literal projection rejects host forbidden Unicode controls and whitespace/);
});

test('Blood source memoizes only accepted content and leaves overlay and custom map outside the memo',()=>{
 const apply=section('pub fn apply_board_projection','pub fn clear_board_projection');
 const clear=section('pub fn clear_board_projection','fn refresh_board');
 assert.match(apply,/if state\.board_active && text == state\.board_source \{ return true \}/);
 assert.match(apply,/decode_board\(text\) else \{ return false \}[^]*state\.scene_revision \+= 1/);
 assert.match(clear,/if !state\.board_active \{ return \}[^]*state\.scene_revision \+= 1/);
 assert.match(canvas,/v\.col_rev\("board-cards", s\.scene_revision/);
 assert.match(canvas,/v\.col_rev\("legacy-cards", s\.scene_revision/);
 assert.ok(canvas.indexOf('v.canvas("spatial-map"')<canvas.indexOf('v.col_rev("board-cards"'));
 assert.ok(canvas.indexOf('v.row("live"')>canvas.indexOf('v.col_rev("legacy-cards"'));
 assert.ok(canvas.indexOf('paint_board_grid(s.appearance,mut c)')<canvas.indexOf('paint_board_card(rect,index,mut c)'));
 assert.match(bloodTests,/board content revision advances only on accepted changed snapshots/);
 assert.match(bloodTests,/unchanged and invalid refresh preserves content revision and held preference/);
});

test('live refresh remains opt-in and one outstanding tick; normal close avoids a no-op layout write',()=>{
 assert.match(canvas,/pub live: bool = false/);
 assert.match(canvas,/pub timer_pending: bool = false/);
 assert.equal((canvas.match(/cmds\.after\(/g)||[]).length,1);
 assert.match(canvas,/if s\.timer_pending \{\s+s\.timer_pending = false\s+if s\.live \{ refresh_workspace\(mut s\) \}/);
 assert.match(canvas,/if s\.live && !s\.timer_pending \{\s+s\.timer_pending = true\s+cmds\.after/);
 assert.match(canvas,/if !state\.board_active && state\.layout_dirty \{\s+if !state\.layout_held \{ save_layout\(state\.layout\)\? \}/);
 assert.match(canvas,/if before != s\.layout \|\| held != s\.layout_held \{\s+s\.layout_dirty = true/);
 assert.doesNotMatch(section('pub fn refresh_workspace','pub fn apply_arrangement'),/save_layout|write_text|layout_dirty/);
});
