import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=n=>readFileSync(new URL('../../native/macos/'+n,import.meta.url),'utf8');
const canvas=read('phase3-tools.swift'),social=read('social-local.swift'),pane=read('paradise-exact-review.swift'),shell=read('launcher.swift');
test('exact review pane retains all bytes and opens at the top, cancel is default',()=>{
 assert.match(pane,/detail\.string=text;documentView=detail/);
 assert.match(pane,/detail\.isEditable=false;detail\.isSelectable=true;detail\.isRichText=false/);
 assert.match(pane,/self\.resetToStart\(\);self\.leadingClip\.opening=false/);
 assert.match(pane,/for button in alert\.buttons\{button\.keyEquivalent=""\}\s*cancel\.keyEquivalent="\\r"/);
 assert.match(shell,/ParadiseExactReviewPane\.selfTest\(\)/);
 assert.match(canvas,/ParadiseExactReviewPane\(text:r\.text\+"\\n\\nReview digest: "\+digest\)/);
 assert.match(social,/ParadiseExactReviewPane\(text:body/);
});
test('saved tool lookup is presentation-only and precise; staged remix edits preserve host source path',()=>{
 const b=canvas.slice(canvas.indexOf('private func revealSavedTool'),canvas.indexOf('@objc private func revealShareWorkflow'));
 assert.match(b,/boardApps\.itemArray\.firstIndex\(where:\{\$0\.representedObject as\? String==id\}\)/);
 assert.match(b,/boardApps\.selectItem\(at:index\)/);assert.doesNotMatch(b,/request\(|changeBoard\(/);
 assert.match(canvas,/if canvasSource=="community" \|\| canvasSource=="signed-remix"\{editRemixDraft\(\);return\}/);
 assert.match(canvas,/request\(\["kind":"canvas-edit-remix"/);
});
test('one approved remix waits only for mounted same-generation status refresh and protects unsaved literal',()=>{
 assert.match(canvas,/guard !closing,!boardDraftMode,!reviewModalActive,canvasReview==nil,\s*canvasSource\.isEmpty,!hasUnsavedLiteral/);
 assert.match(canvas,/guard pendingHostedRemixGeneration==nil else\{return false\}\s*pendingHostedRemixGeneration=searchGeneration/);
 assert.match(canvas,/let pending=pendingHostedRemixGeneration;pendingHostedRemixGeneration=nil/);
 assert.match(canvas,/if ready,pending==searchGeneration,searchVisible,contentSurface\.window===window/);
 assert.match(canvas,/else\{pendingHostedRemixGeneration=nil;webPreview\?\.stop\(\);clearLibraryPresentation\(\);closeSelectedReader\(\)\}/);
});
test('local publication opens only a revalidated exact own creation, not synthetic feed row',()=>{
 assert.match(social,/self\.requestCommunityFeed\(revealPublishedCreation:data\?\["creationId"\] as\? String\)/);
 assert.match(social,/self\.cardCreation\(\$0\)\?\["id"\] as\? String==id && \(\$0\["author"\] as\? String\)==self\.selectedActor/);
 assert.match(social,/communitySelectionMeta,communityCreationSection,rowButtons/);
 assert.match(social,/Reviewed tool installed locally\. Add it in Canvas Arrange; no automatic placement or retention/);
});

test('Escape and Return in selectable exact review is scoped to its modal and cancellation replaces stale board details',()=>{
 assert.match(pane,/event\.window===owner,NSApp\.modalWindow===owner,\[53,36,76\]\.contains\(event\.keyCode\)/);
 assert.match(pane,/cancel\.performClick\(nil\);return nil/);
 assert.match(pane,/defer\{if let monitor=monitor\{NSEvent\.removeMonitor\(monitor\)\}\}/);
 assert.match(canvas,/ParadiseExactReviewPane\.runModal\(alert,cancel:cancel\)/);
 assert.match(canvas,/ParadiseExactReviewPane\.runModal\(a,cancel:cancel\)/);
 assert.match(social,/runHostedModal\{ParadiseExactReviewPane\.runModal\(a,cancel:cancel\)\}/);
 const cancel=canvas.slice(canvas.indexOf('private func cancelBoardReview'),canvas.indexOf('private func reviewGeometry'));
 assert.match(cancel,/"kind":"canvas-board-cancel"/);
 assert.match(cancel,/self\.output\.string=r\.text/);
 assert.match(cancel,/Board review canceled · nothing changed/);
});
