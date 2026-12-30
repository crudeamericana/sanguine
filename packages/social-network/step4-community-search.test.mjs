import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../../native/macos/social-local.swift', import.meta.url), 'utf8');
const part = (from, to) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)+from.length));

test('Step4 Community scope binds loaded local feed to active authenticated actor and revision',()=>{
    const scope=part('func hostedSearchScope(', 'private func searchExcerpt(');
    assert.match(scope,/hosted,presentationActive,presentationReady,!closing,bridge\.isRunning,!busy,!reviewing,unlocked,let actor=selectedActor/);
    assert.match(scope,/routeName\(\)=="feed",!communityCards\.isEmpty,searchPageActor==actor,hostStatusSeen/);
    assert.match(scope,/return \(actor,String\(searchGeneration\)\)/);
    const render=part('private func renderCommunityCards(', 'fileprivate func smokeCommunityCards(');
    assert.match(render,/invalidateHostedSearch\(\)/);
    assert.match(render,/communityCards=Array\(items\.prefix\(25\)\);searchPageActor=selectedActor/);
});

test('Step4 indexes only rendered public-to-viewer card text and creation metadata, never rooms or hidden detail',()=>{
    const entries=part('func hostedSearchEntries(', 'func selectHostedSearchEntry(');
    assert.match(entries,/communityCards\.prefix\(25\)/);
    assert.match(entries,/let creation=cardCreation\(item\)/);
    assert.match(entries,/let kind=creation==nil \? "post":"creation"/);
    assert.match(entries,/searchExcerpt\(title,limit:256/);
    assert.match(entries,/searchExcerpt\(author,limit:160/);
    assert.match(entries,/communityCards\.prefix\(25\)/);
    assert.match(entries,/id\.utf8\.allSatisfy/);
    assert.match(entries,/return rows\.filter\{counts\[\$0\.id\]==1\}/);
    assert.doesNotMatch(entries,/roomText|communityWorks|livingPublic|profileBio|call\(|mutate\(/);
    assert.match(part('private func searchExcerpt(', 'func hostedSearchEntries('),/unicodeScalars\.prefix\(1024\)/);
});

test('Step4 selecting exact displayed result rejects mismatched actor, revision and duplicate IDs without a write',()=>{
    const select=part('func selectHostedSearchEntry(', 'func selectHostedRoute(');
    assert.match(select,/expectedActor==scope\.actor && expectedRevision==scope\.revision/);
    assert.match(select,/hostedSearchEntries\(\)\.contains\(where:\{\$0\.id==id\}\)/);
    assert.match(select,/return selectCommunityIndex\(index\)/);
    assert.doesNotMatch(select,/call\(|mutate\(|approved/);
});

test('Step4 mutation, hide and clear invalidate old Community search authority synchronously',()=>{
    const call=part('func call(', 'func mutate(');
    assert.match(call,/\["confirm","select","unlock","lock","recover"\]\.contains\(command\)\{searchPageActor=nil\}/);
    const hide=part('func setHostedVisible(', 'private func refreshHostedState(');
    assert.match(hide,/searchPageActor=nil;presentationGeneration &\+= 1;invalidateHostedSearch\(\)/);
    const clear=part('private func clearCommunity(', 'private func cardCreation(');
    assert.match(clear,/searchPageActor=nil;invalidateHostedSearch\(\)/);
    const smoke=part('fileprivate func smokeHostedCommunity(', 'func closeResources(');
    assert.match(smoke,/!selectHostedSearchEntry\(entry\.id,actor:"wrong",revision:first\.revision\)/);
    assert.match(smoke,/!selectHostedSearchEntry\(entry\.id,actor:first\.actor,revision:"stale"\)/);
    assert.match(smoke,/hostedSearchScope\(\)\?\.revision != first\.revision,!selectHostedSearchEntry\(entry\.id,actor:first\.actor,revision:first\.revision\)/);
});
