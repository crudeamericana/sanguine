import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../../native/macos/paradise-search.swift',import.meta.url),'utf8');
test('native palette reuses normalized title in ranking and does not rebuild byte-exact unchanged rows',()=>{
  assert.match(source,/let titleKey=normalized\(entry\.title\)/);
  assert.match(source,/score\(entry,needle,titleKey\.unicodeScalars\.map/);
  assert.match(source,/let nextHits=ParadiseSearchRanking\.rank\(snapshot\(\),field\.stringValue\)/);
  assert.match(source,/let changed=nextHits != hits\s*if changed\{hits=nextHits;table\.reloadData\(\)\}/);
  assert.match(source,/a\.title\.utf8\.elementsEqual\(b\.title\.utf8\)/);
  assert.match(source,/a\.context\.utf8\.elementsEqual\(b\.context\.utf8\)/);
  assert.match(source,/ParadiseSearchRanking\.rank\(snapshot\(\),field\.stringValue\)\.first/);
  assert.match(source,/current == selected else\{close\(\);return\}/);
  assert.match(source,/closed=true;hits\.removeAll\(\);field\.stringValue=""/);
});
