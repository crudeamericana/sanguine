import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const canvas = readFileSync(new URL('../../native/macos/main.blood', import.meta.url), 'utf8');
const bloodTests = readFileSync(new URL('../../native/macos/layout_tests.blood', import.meta.url), 'utf8');
const section = (start, end) => canvas.split(start)[1].split(end)[0];

test('panel styles are frame-local, reused across each rendered group without interning inside the card loop', () => {
  const styles = section('fn panel_styles(', 'fn panel(');
  const panel = section('fn panel(', 'pub fn board_map_scale');
  const board = section('v.col_rev("board-cards"', 'v.col_rev("legacy-cards"');
  const legacy = section('v.col_rev("legacy-cards"', 'v.row("live"');
  assert.equal((styles.match(/v\.style\(/g) || []).length, 4);
  assert.doesNotMatch(panel, /v\.style\(/);
  assert.equal((board.match(/panel_styles\(mut v,s\.appearance\)/g) || []).length, 1);
  assert.ok(board.indexOf('panel_styles(mut v,s.appearance)') < board.indexOf('for card in s.board'));
  assert.match(board, /panel\(mut v, card\.slot_id,[^\n]*styles\)/);
  assert.match(board, /panel\(mut v, "status",[^\n]*styles\)/);
  assert.equal((legacy.match(/panel_styles\(mut v,s\.appearance\)/g) || []).length, 1);
  assert.doesNotMatch(section('pub struct Workspace', 'pub fn encode_layout'), /StyleId|PanelStyles/);
});

test('hidden widget changes retain accepted legacy content without invalidating visible board cards', () => {
  const refresh = section('pub fn refresh_workspace', 'pub fn apply_arrangement');
  assert.match(refresh, /state\.widget_text = move text\s+[^]*?if !state\.board_active \{ state\.scene_revision \+= 1 \}/);
  assert.match(refresh, /state\.appearance = value\s+state\.scene_revision \+= 1/);
  const clear = section('pub fn clear_board_projection', 'fn refresh_board');
  assert.match(clear, /state\.board_active = false\s+state\.scene_revision \+= 1/);
  assert.match(bloodTests, /hidden legacy widget refresh does not invalidate accepted board cards/);
  assert.match(bloodTests, /s\.board_active && s\.scene_revision == 1 && s\.widget_text == "Revised legacy tool"/);
  assert.match(bloodTests, /!s\.board_active && s\.scene_revision == 3 && s\.widget_text == "Revised legacy tool"/);
});
