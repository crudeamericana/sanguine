// Portable search-ranker comparison. Usage:
// node tools/paradise-search-benchmark.mjs /absolute/path/to/baseline/paradise-search.mjs
// Both modules run in the same process; no persistent index or private data.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rankParadiseSearch as candidate, resolveParadiseSearchSelection as resolveCandidate } from '../packages/phase3-host/paradise-search.mjs';

const baselinePath = process.argv[2];
if (!baselinePath) throw new Error('Supply the verified baseline module path');
const {rankParadiseSearch:baseline, resolveParadiseSearchSelection:resolveBaseline} = await import(pathToFileURL(resolve(baselinePath)));
const entries = Array.from({length:200},(_,i)=>Object.freeze({
  id:'creation:'+i, kind:'creation', title:'Creation '+(i%10)+' café',
  context:'A Paradise project containing widgets and art',
  action:'openItem',scope:'community',actor:'actor:1',revision:'rev:1'
}));
const snapshot = Object.freeze({
  entries:Object.freeze(entries),
  scopes:Object.freeze({community:Object.freeze({actor:'actor:1',revision:'rev:1'})})
});
// Differential checks against the exact baseline on Unicode ties, malformed
// duplicates and stale/foreign authority, including exact selection checks.
const baseRow = entries[0];
const special = [
  {...baseRow,id:'unicode:1',title:'Cafe\u0301'},
  {...baseRow,id:'unicode:2',title:'Café'},
  {...baseRow,id:'unicode:3',title:'\u{10000}'},
  {...baseRow,id:'unicode:4',title:'\uE000'},
  {...baseRow,id:'duplicate',title:'Duplicate'},
  {id:'duplicate'},
  {...baseRow,id:'stale',revision:'rev:0'},
  {...baseRow,id:'foreign',actor:'actor:2'},
  {...baseRow,id:'unsupported',scope:'agent',kind:'creation'},
  {...baseRow,id:'control',title:'Bad\u202e'},
  {id:'canvas',kind:'route',title:'Canvas',action:'openRoute'}
];
const cases = [
  {entries:special,scopes:snapshot.scopes},
  {entries:[...special].reverse(),scopes:snapshot.scopes},
  {entries:special,scopes:{}},
  {entries:special,scopes:{community:{actor:'actor:1',revision:'rev:2'}}},
  {entries:[...entries,baseRow],scopes:snapshot.scopes}
];
let differentialChecks=0;
for(const fixture of cases) for(const query of ['', 'café','canvas','duplicate','stale','creation','x'.repeat(257)]) {
  const expected=baseline(fixture,query);
  assert.deepEqual(candidate(fixture,query),expected); differentialChecks++;
  for(const row of expected) {
    assert.deepEqual(resolveCandidate(row,fixture,query),resolveBaseline(row,fixture,query)); differentialChecks++;
    const revoked={entries:fixture.entries,scopes:{}};
    assert.deepEqual(resolveCandidate(row,revoked,query),resolveBaseline(row,revoked,query)); differentialChecks++;
  }
}
console.log(JSON.stringify({differentialChecks}));
const scenarios = [
  {name:'dense title matches',query:'creation'},
  {name:'empty query',query:''},
  {name:'context matches',query:'widgets'},
  {name:'no matches',query:'notfound'}
];
const warmups = 100, iterations = 300, rounds = 7;
const median = values => [...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
const outputs = [];
for (const {name,query} of scenarios) {
  const expected = baseline(snapshot,query);
  assert.deepEqual(candidate(snapshot,query),expected);
  outputs.push(expected);
  for (const fn of [baseline,candidate]) for(let i=0;i<warmups;i++) fn(snapshot,query);
  const durations = [[],[]];
  // Alternate execution order to reduce systematic warmup/thermal bias.
  for(let round=0;round<rounds;round++) {
    for(const ix of round%2?[1,0]:[0,1]) {
      const fn = [baseline,candidate][ix];
      const start=performance.now();
      for(let i=0;i<iterations;i++) fn(snapshot,query);
      durations[ix].push((performance.now()-start)/iterations);
    }
  }
  const [before,after] = durations.map(median);
  console.log(JSON.stringify({name,query,results:expected.length,baselineMedianMs:before,candidateMedianMs:after,speedup:before/after,rounds,iterations,warmups,baselineSamplesMs:durations[0],candidateSamplesMs:durations[1]}));
}
console.log(JSON.stringify({node:process.version,platform:process.platform,arch:process.arch,outputSHA256:createHash('sha256').update(JSON.stringify(outputs)).digest('hex')}));
