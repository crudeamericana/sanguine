import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseUIProbeLog} from '../../native/macos/ui-probe-evidence.mjs';
const read=n=>readFileSync(new URL('../../native/macos/'+n,import.meta.url),'utf8');
const canvas=read('phase3-tools.swift'),shell=read('launcher.swift');
test('selected tool reader preserves exact bounded local body without review or host mutation',()=>{
 const reader=canvas.slice(canvas.indexOf('final class CanvasSelectedReader'),canvas.indexOf('struct BoardHistoryItem'));
 assert.match(reader,/detail\.isEditable=false;detail\.isSelectable=true;detail\.isRichText=false/);
 assert.match(reader,/row\.text\.utf8\.prefix\(1025\)\.count<=1024/);assert.match(reader,/detail\.string=row\.text/);assert.match(reader,/detail\.string=""/);
 assert.doesNotMatch(reader,/request\(|canvasReview|output\.string|writeFile/);
 const actions=canvas.slice(canvas.indexOf('private func closeSelectedReader'),canvas.indexOf('@objc func selectSpatialBoard'));
 assert.match(actions,/spatialBoard\.selected\.flatMap\{visibleBoard\[\$0\]\}/);assert.match(actions,/selectedReader\.show\(row\)/);assert.doesNotMatch(actions,/request\(|output\.string|invalidateCanvasReview/);
 assert.match(canvas,/if visibleTab==WorkspaceRoute\.canvas\.index\{closeSelectedReader\(\)\}/);assert.match(shell,/CanvasSelectedReader\.selfTest\(\)/);
 assert.match(canvas,/literalEditLatency\.begin\(\);defer\{literalEditLatency\.finish\(\)\}/);
});
test('partial native diagnostic report keeps scopes separate and never claims manual or physical input/model acceptance',()=>{
 const log='private fixture text omitted\nQA startup main-entry to window displayIfNeeded ns=300000000\nParadise responsiveness literal-edit-handler: retained=40 p50_ns=12000 p95_ns=50000 max_ns=60000\nParadise responsiveness literal-edit-handler: retained=5 p50_ns=13000 p95_ns=51000 max_ns=61000';
 const r=parseUIProbeLog(log);assert.equal(r.manualAcceptance,false);assert.equal(r.modelTTFTVerified,false);assert.equal(r.physicalInputLatencyVerified,false);assert.deepEqual(r.measurements.map(x=>x.sustained),[false,true,false]);assert.equal(r.measurements.length,3);assert.doesNotMatch(JSON.stringify(r),/private fixture/);
});
test('partial probe rejects unknown, malformed, out-of-order or overbound aggregates',()=>{
 for(const value of ['Paradise responsiveness bogus: retained=20 p50_ns=1 p95_ns=2 max_ns=3','Paradise responsiveness literal-edit-handler: retained=257 p50_ns=1 p95_ns=2 max_ns=3','Paradise responsiveness literal-edit-handler: retained=20 p50_ns=3 p95_ns=2 max_ns=1','Paradise responsiveness literal-edit-handler: retained=0 p50_ns=1 p95_ns=2 max_ns=3','x'.repeat(1048577),'nothing',('QA startup main-entry to window displayIfNeeded ns=1\n').repeat(129)])assert.throws(()=>parseUIProbeLog(value));
});
