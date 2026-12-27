import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hash} from './core.mjs';
import {createAchievementState,ACHIEVEMENTS} from './achievements.mjs';
const a=hash('actor A'),b=hash('actor B');
const ev=(kind='first-publish',i=0,extra={})=>({kind,actor:a,eventId:hash({kind,i}),independentActor:b,scope:'local-synthetic',verified:true,...extra});
test('all milestones individually earned from trusted independently verified evidence only',()=>{
 const s=createAchievementState();
 for(const k of ACHIEVEMENTS){assert.equal(s.earned(a,k),false);assert.equal(s.record(ev(k)).awarded,true);assert.equal(s.earned(a,k),true)}
 assert.deepEqual(s.earned(a),ACHIEVEMENTS);assert.deepEqual(s.earned(b),[]);
 assert.equal(s.record(ev()).awarded,true); // exact retry retains original response
 assert.equal(s.record(ev('first-publish',1)).awarded,false);
 assert.equal(s.earned(a,'admin'),false);
});
test('reject self, raw likes, unknown or unverified evidence and replay conflicts',()=>{
 const s=createAchievementState();const valid=ev();
 for(const attempt of [ev('like'),ev('first-publish',0,{independentActor:a}),ev('first-publish',0,{verified:false}),ev('first-publish',0,{scope:'live'}),{...valid,score:900}, {...valid,eventId:'bad'}])assert.throws(()=>s.record(attempt));
 assert.deepEqual(s.earned(a),[]);
 s.record(valid);assert.throws(()=>s.record({...valid,actor:b,independentActor:a}),/conflict/);
 assert.deepEqual(s.earned(b),[]);
});
test('private by default, explicit profile visibility, no raw evidence or independent identity public',()=>{
 const s=createAchievementState();assert.throws(()=>s.setDisplay(a,true));
 s.record(ev()); assert.deepEqual(s.profile(a),[]);
 assert.equal(s.profile(a,a)[0].kind,'first-publish');
 s.setDisplay(a,true);assert.deepEqual(s.profile(a,b),[{kind:'first-publish',scope:'local-synthetic',corrected:false}]);
 s.setDisplay(a,false);assert.deepEqual(s.profile(a,b),[]);
});
test('correction labels evidence but permanent cosmetic entitlement remains',()=>{
 const s=createAchievementState(),e=ev();s.record(e);s.setDisplay(a,true);
 assert.equal(s.correct(e.eventId,'invalidated'),true);assert.equal(s.correct(e.eventId,'invalidated'),false);
 assert.equal(s.earned(a,'first-publish'),true);
 assert.deepEqual(s.profile(a,b),[{kind:'first-publish',scope:'local-synthetic',corrected:true}]);
 assert.equal(s.profile(a,a)[0].correction,'invalidated');assert.throws(()=>s.correct(e.eventId,'withdrawn'));
 assert.throws(()=>s.correct(hash('unknown'),'invalidated'));
});
test('bounded actor admission and failed writes do not mutate awards',()=>{
 const s=createAchievementState();
 for(let i=0;i<256;i++)s.record(ev('first-publish',i,{actor:hash({actor:i})}));
 const actor=hash('overflow');assert.throws(()=>s.record(ev('first-retention',256,{actor})),/actor limit/);
 assert.deepEqual(s.earned(actor),[]);
});
