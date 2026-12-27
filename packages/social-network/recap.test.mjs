import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hash} from './core.mjs';
import {createRecapState} from './recap.mjs';
const a=hash('A'),b=hash('B');
const prefs={enabled:true,paused:false,calendar:false};
const ev=(i,extra={})=>({actor:a,independentActor:b,eventId:hash({event:i}),kind:'publish',scope:'local-synthetic',verified:true,day:'2026-12-27',...extra});
test('off by default; exact replay cannot retroactively manufacture recap',()=>{
 const s=createRecapState();
 assert.equal(s.record(ev(0)),false);assert.deepEqual(s.recap(a),{items:[],cursor:null});
 s.preferences(a,prefs);assert.equal(s.record(ev(0)),false);
 assert.equal(s.record(ev(1)),true);assert.deepEqual(s.recap(a).items,[{kind:'publish',day:'2026-12-27',scope:'local-synthetic'}]);
 assert.deepEqual(s.recap(b).items,[]);assert.deepEqual(s.calendar(a),[]);
});
test('exact shown cursor dismisses only observed items, invalid/stale rejected',()=>{
 const s=createRecapState();s.preferences(a,prefs);
 s.record(ev(1));s.record(ev(2,{kind:'independent-review'}));
 const first=s.recap(a,{limit:1});assert.equal(first.items.length,1);
 s.record(ev(3,{kind:'collaboration'}));assert.throws(()=>s.dismiss(a,hash('bogus')),/dismissal/);
 s.dismiss(a,first.cursor);assert.deepEqual(s.recap(a).items.map(x=>x.kind),['independent-review','collaboration']);
 assert.throws(()=>s.dismiss(a,first.cursor));const c=s.recap(a).cursor;
 s.preferences(a,{...prefs,paused:true});assert.deepEqual(s.recap(a).items,[]);assert.throws(()=>s.dismiss(a,c));
 s.record(ev(4));s.preferences(a,prefs);assert.equal(s.recap(a).items.length,2);
});
test('calendar distinct meaningful days, no counts, pause and disable clear or stop collection',()=>{
 const s=createRecapState();s.preferences(a,{...prefs,calendar:true});
 s.record(ev(1));s.record(ev(2));s.record(ev(3,{day:'2026-12-26'}));assert.deepEqual(s.calendar(a),['2026-12-26','2026-12-27']);
 s.preferences(a,{...prefs,calendar:true,paused:true});s.record(ev(4,{day:'2026-12-28'}));assert.deepEqual(s.calendar(a),[]);
 s.preferences(a,{...prefs,calendar:true});assert.deepEqual(s.calendar(a),['2026-12-26','2026-12-27']);
 s.preferences(a,{enabled:false,paused:false,calendar:false});s.preferences(a,{...prefs,calendar:true});assert.deepEqual(s.calendar(a),[]);assert.deepEqual(s.recap(a).items,[]);
});
test('challenge explicitly chosen, exact future contribution completes, cancellation no penalty',()=>{
 const s=createRecapState();assert.throws(()=>s.selectChallenge(a,'publish'));
 s.preferences(a,prefs);s.record(ev(1));const c=s.selectChallenge(a,'publish');
 assert.equal(c.status,'selected');assert.throws(()=>s.selectChallenge(a,'collaboration'));
 s.record(ev(1));s.record(ev(2,{kind:'collaboration'}));assert.equal(s.challenge(a).status,'selected');
 s.record(ev(3));assert.equal(s.challenge(a).status,'completed');assert.equal(s.challenge(b),null);
 assert.equal(s.cancelChallenge(a),true);assert.equal(s.challenge(a),null);
 assert.equal(s.selectChallenge(a,'voluntary-retention').status,'selected');
});
test('reject raw engagement, self, malformed date, real claims, private text, conflict; bounded queue',()=>{
 const s=createRecapState();s.preferences(a,prefs);
 for(const e of [ev(0,{kind:'like'}),ev(0,{day:'2026-02-30'}),ev(0,{independentActor:a}),ev(0,{verified:false}),ev(0,{scope:'live'}),ev(0,{text:'secret'})])assert.throws(()=>s.record(e));
 s.record(ev(0));assert.throws(()=>s.record(ev(0,{kind:'collaboration'})),/conflict/);
 const cursor=s.recap(a).cursor;for(let i=1;i<40;i++)s.record(ev(i));
 assert.throws(()=>s.dismiss(a,cursor));assert.equal(s.recap(a,{limit:16}).items.length,16);assert.throws(()=>s.recap(a,{limit:17}));
});
