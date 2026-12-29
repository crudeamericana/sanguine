import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const canvas=readFileSync(new URL('../../native/macos/main.blood',import.meta.url),'utf8');
const smoke=readFileSync(new URL('../../native/macos/smoke.blood',import.meta.url),'utf8');
test('Canvas primary labels are concise and shared layout is contextual and explicit',()=>{
 assert.match(canvas,/v\.text\("heading", "Canvas"/);assert.match(canvas,/v\.button\("shared", "Use shared layout", \.ApplyShared\)/);
 assert.match(canvas,/v\.button\("quit", "Done", \.Quit\)/);
 assert.match(canvas,/if msg is \.ApplyShared \{ apply_shared_arrangement\(mut s\) \}/);
 assert.match(canvas,/pub live: bool = false/);assert.match(canvas,/if s\.live && !s\.timer_pending/);
});
test('damaged preferences show a default but require explicit replacement',()=>{
 assert.match(canvas,/return Workspace \{ layout_held: true \}/);
 assert.match(canvas,/Reset before saving changes/);
 assert.match(canvas,/if msg is \.Reset \{ s\.layout_held = false \}/);
 assert.match(canvas,/if !state\.layout_held \{ save_layout\(state\.layout\)\? \}/);
 assert.match(canvas,/let empty = !s\.has_widget/);
 assert.match(smoke,/User content equal to the empty-state copy is still real content/);
});

const native=readFileSync(new URL('../../native/macos/phase3-tools.swift',import.meta.url),'utf8');
test('v3 Blood source has bounded geometry, v2 compatibility, native fixture',()=>{
 assert.match(canvas,/paradise-canvas-board-v2/);
 assert.match(canvas,/paradise-canvas-board-v3/);
 assert.match(canvas,/r\.x \+ r\.w > 1000/);
 assert.match(canvas,/r\.y \+ r\.h > 1000/);
 assert.match(smoke,/paradise-canvas-board-v3/);
});
test('spatial editor previews locally, only release submits exact revision',()=>{
 assert.match(native,/override func mouseDragged[^]*?d\.preview=d\.base\.adjusted[^]*?override func mouseUp/);
 const drag=native.split('override func mouseDragged')[1].split('override func mouseUp')[0];
 assert.doesNotMatch(drag,/onGeometry\?|request\(/);
 assert.match(native,/if d\.preview != d\.base \{onGeometry\?\(d\.id,d\.preview,d\.revision\)\}/);
 assert.match(native,/expectedRevision":revision/);
 assert.match(native,/reviewGeometry[^]*?confirmCanvasReview\("Move or resize this exact tool\?"/);
 assert.match(native,/func keyDown[^]*?modifierFlags\.contains\(\.shift\)/);
});
test('private board draft has explicit separate export, place, discard and geometry routes',()=>{
 for(const route of ['canvas-board-remix-geometry','canvas-board-remix-promote-review','canvas-board-remix-cancel','canvas-board-remix-export-review'])assert.ok(native.includes(route));
 assert.match(native,/guard !boardDraftMode,let id=/);
 assert.match(native,/if !smoke && route == \.remix \{panel\.openSharedDraft\(\)\}/);
});

test('launcher route pipe accepts only the fixed marker on FIFO and fails closed',()=>{
 assert.match(native,/args\.last=="--route-pipe"/);
 assert.match(native,/fstat\(fd,&info\)==0[^]*?mode_t\(S_IFIFO\)/);
 assert.match(native,/let expected=Array\("remix\\n"\.utf8\)/);
 assert.match(native,/repeating:0,count:7/);
 assert.match(native,/guard n==expected\.count,Array\(buffer\.prefix\(n\)\)==expected else\{input\.readabilityHandler=nil;return\}/);
 assert.match(native,/guard !busy,!closing,!boardDraftMode,canvasSource != "community"/);
});

test('Blood Canvas draws the exact normalized spatial overview, retaining the literal card list',()=>{
 assert.ok(canvas.includes('v.canvas("spatial-map", ui.Size { w: 240.0, h: 240.0 })'));
 assert.ok(canvas.includes('board_map_scale(rect.x + rect.w)'));
 assert.ok(canvas.includes('board_map_scale(rect.y + rect.h)'));
 assert.ok(canvas.includes('paint_board_card(rect,index,mut c)'));
 assert.ok(canvas.includes('panel(mut v, card.slot_id, if spatial { board_map_title(index) }'));
 assert.ok(canvas.includes('c.tri_solid(a,b,e,fill,0u32)'));
});
