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
