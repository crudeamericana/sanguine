import test from 'node:test';
import assert from 'node:assert/strict';
import {createBoardHistory,MAX_BOARD_HISTORY_ENTRIES} from './board-history.mjs';
import {encodeBoard,decodeBoard} from './canvas-board.mjs';
import {canonical} from '../app-framework/protocol.mjs';

const row=(n,{size='compact',rect={x:(n-1)*200,y:0,w:200,h:300}}={})=>({id:n.toString(16).repeat(32),digest:n.toString(16).repeat(64),size,text:'Literal '+n,rect});
const legacyRow=n=>{const {rect,...r}=row(n);return r};
const board=(...r)=>encodeBoard(r);
const enc=v=>canonical(v)+'\n';
function fixture(initial=null){
 let raw=initial,writes=0;
 const privateRead=async (_path,max)=>{assert.ok(raw===null||Buffer.byteLength(raw)<=max);return raw};
 const atomic=async (_root,_path,data,max,expected)=>{assert.equal(raw,expected);assert.ok(Buffer.byteLength(data)<=max);writes++;raw=data};
 const reopen=()=>createBoardHistory({root:'/private-host',privateRead,atomic,decodeBoard,encodeBoard});
 return {reopen,get raw(){return raw},set raw(v){raw=v},get writes(){return writes}}
}
async function apply(h,before,after,opts={}){
 const p=await h.prepare({before,after,...opts});assert.ok(p);
 const state=await h.commit(p,after);assert.equal(state.previous.entryId,p.entryId);return {p,state}
}

test('exact v1 history is read without migration; reviewed v2 transaction preserves the legacy entry',async()=>{
 const b=board(legacyRow(1)),a=board(row(1)),f=fixture(enc({format:'paradise.board-history.v1',status:'committed',before:null,after:b}));
 let h=f.reopen(),s=await h.read(b);
 assert.equal(f.writes,0);assert.equal(s.previous.before,null);assert.equal(s.previous.actor,'legacy');
 const legacyId=s.previous.entryId;assert.equal((await h.read(b)).previous.entryId,legacyId);
 const {p}=await apply(h,b,a,{kind:'geometry'});h=f.reopen();s=await h.read(a);
 assert.equal(s.entries.length,2);assert.equal(s.entries[0].entryId,legacyId);assert.equal(s.previous.entryId,p.entryId);assert.equal(h.undo(s,a,p.entryId),b);
 const prev=h.undo(s,a,p.entryId);await apply(h,a,prev,{kind:'undo',undoOf:p.entryId});
 s=await h.read(b);assert.equal(h.summary(s).find(e=>e.entryId===p.entryId).undone,true);assert.throws(()=>h.undo(s,b,p.entryId),/already undone/);
});

test('exact pending recovery after crash before write preserves prior history, after write finalizes once',async()=>{
 const a=board(row(1)),b=board(row(1),row(2)),c=board({...row(1),size:'expanded'},row(2)),f=fixture();
 let h=f.reopen();const first=(await apply(h,null,a,{kind:'add'})).p;
 let pending=await h.prepare({before:a,after:b,kind:'add'});h=f.reopen();
 let s=await h.read(a);assert.equal(s.entries.length,1);assert.equal(s.previous.entryId,first.entryId);assert.equal(JSON.parse(f.raw).pending,null);
 await assert.rejects(h.commit(pending,b),/pending transaction changed/);
 pending=await h.prepare({before:a,after:b,kind:'add'});h=f.reopen();s=await h.read(b);
 assert.equal(s.entries.length,2);assert.equal(s.previous.entryId,pending.entryId);
 assert.equal((await h.read(b)).entries.length,2);
 const last=await h.prepare({before:b,after:c,kind:'resize'});const raw=f.raw;
 await assert.rejects(h.commit(last,a),/does not match/);assert.equal(f.raw,raw);
 await assert.rejects(f.reopen().read(a),/ambiguous board write held/);assert.equal(f.raw,raw);
});

test('legacy pending recovery never mutates its file until next reviewed transaction; conflict fails closed',async()=>{
 const a=board(legacyRow(1)),b=board(legacyRow(1),legacyRow(2)),raw=enc({format:'paradise.board-history.v1',status:'pending',before:a,after:b}),f=fixture(raw),h=f.reopen();
 assert.deepEqual((await h.read(a)).entries,[]);
 assert.equal((await h.read(b)).previous.before,a);
 assert.equal(f.writes,0);assert.equal(f.raw,raw);
 await assert.rejects(h.read(null),/ambiguous/);
 await apply(h,b,a,{kind:'remove'});
 assert.equal((await h.read(a)).entries[0].actor,'legacy');
});

test('reviewed undo of proposal geometry preserves subsequent unrelated human edits',async()=>{
 const a=board(row(1),row(2)),b=board({...row(1),rect:{x:50,y:50,w:500,h:500}},row(2)),c=board({...row(1),rect:{x:50,y:50,w:500,h:500},size:'expanded'},{...row(2),size:'expanded'},row(3));
 const f=fixture(),h=f.reopen();
 const proposal=(await apply(h,a,b,{actor:'proposal',kind:'batch'})).p;
 await apply(h,b,c,{kind:'batch'});
 const state=await h.read(c),prior=h.undo(state,c,proposal.entryId);
 assert.equal(f.writes,4);assert.deepEqual(decodeBoard(prior),[{...row(1),size:'expanded'},{...row(2),size:'expanded'},row(3)]);
 const info=h.summary(state);assert.equal(info[1].actor,'proposal');assert.deepEqual(Object.keys(info[1]).sort(),['actor','entryId','kind','undoOf','undone']);
 await apply(h,c,prior,{kind:'undo',undoOf:proposal.entryId});assert.equal(f.reopen().summary(await f.reopen().read(prior)).at(-1).undone,true);
});

test('later edits of affected field, identity, stale revision, and migration conflicts refuse inverse',async()=>{
 const a=board(row(1)),b=board({...row(1),rect:{x:50,y:50,w:500,h:500}}),f=fixture(),h=f.reopen();
 const p=(await apply(h,a,b,{kind:'geometry'})).p;
 const c=board({...row(1),rect:{x:70,y:70,w:300,h:300}});await apply(h,b,c,{kind:'geometry'});
 let s=await h.read(c);assert.throws(()=>h.undo(s,c,p.entryId),/rect changed later/);
 assert.throws(()=>h.undo(s,b,p.entryId),/no longer matches/);
 const f2=fixture(),h2=f2.reopen();const p2=(await apply(h2,board(legacyRow(1)),a,{kind:'geometry'})).p;await apply(h2,a,b,{kind:'geometry'});
 const s2=await h2.read(b);assert.throws(()=>h2.undo(s2,b,p2.entryId),/format changed/);
 const identity=board({...row(1),rect:{x:70,y:70,w:300,h:300},digest:'f'.repeat(64),text:'Different'});
 await apply(h,c,identity,{kind:'import'});s=await h.read(identity);assert.throws(()=>h.undo(s,identity,p.entryId),/identity changed/);
});

test('older add/remove and reorder undo preserve independent objects and relative order',async()=>{
 const a=board(row(1),row(2)),b=board(row(2)),c=board(row(2),row(3)),f=fixture(),h=f.reopen();
 const removal=(await apply(h,a,b,{kind:'remove'})).p;await apply(h,b,c,{kind:'add'});
 let s=await h.read(c);assert.deepEqual(decodeBoard(h.undo(s,c,removal.entryId)),[row(1),row(2),row(3)]);
 const f2=fixture(),h2=f2.reopen(),reordered=board(row(2),row(1));
 const move=(await apply(h2,a,reordered,{kind:'up'})).p;
 const extra=board(row(2),row(3),row(1));await apply(h2,reordered,extra,{kind:'add'});s=await h2.read(extra);
 assert.deepEqual(decodeBoard(h2.undo(s,extra,move.entryId)),[row(1),row(3),row(2)]);
 const changedOrder=board(row(1),row(3),row(2));await apply(h2,extra,changedOrder,{kind:'up'});s=await h2.read(changedOrder);
 assert.throws(()=>h2.undo(s,changedOrder,move.entryId),/order changed later/);
 const f3=fixture(),h3=f3.reopen(),added=board(row(1),row(2)),base=board(row(1));
 const add=(await apply(h3,base,added,{kind:'add'})).p,more=board(row(1),row(2),row(3));await apply(h3,added,more,{kind:'add'});
 s=await h3.read(more);assert.deepEqual(decodeBoard(h3.undo(s,more,add.entryId)),[row(1),row(3)]);
 const edited=board(row(1),{...row(2),size:'expanded'},row(3));await apply(h3,more,edited,{kind:'resize'});s=await h3.read(edited);
 assert.throws(()=>h3.undo(s,edited,add.entryId),/added object changed/);
});

test('no-op, invalid actor, missing/conflicting undo and bounded retention do not produce phantom edits',async()=>{
 const f=fixture(),h=f.reopen();let raw=board(row(1));
 assert.equal(await h.prepare({before:raw,after:raw}),null);assert.equal(f.writes,0);
 await assert.rejects(h.prepare({before:null,after:raw,actor:'legacy',kind:'legacy-history'}),/invalid.*actor/);assert.equal(f.writes,0);
 const first=(await apply(h,null,raw,{kind:'add'})).p;
 for(let i=0;i<MAX_BOARD_HISTORY_ENTRIES+4;i++){const next=board({...row(1),size:i%2?'compact':'expanded'});await apply(h,raw,next,{kind:'resize'});raw=next}
 const s=await h.read(raw);assert.equal(s.entries.length,MAX_BOARD_HISTORY_ENTRIES);assert.throws(()=>h.undo(s,raw,first.entryId),/unavailable/);
 await assert.rejects(h.prepare({before:raw,after:null,kind:'undo',undoOf:s.previous.entryId}),/proposal changed/);
 const existing=f.raw;f.raw=existing+' ';await assert.rejects(h.read(raw),/noncanonical/);
 f.raw=existing;const malformed=JSON.parse(existing);malformed.entries[0].actor='pretend';f.raw=enc(malformed);await assert.rejects(h.read(raw),/invalid/);
});

test('an external unrecorded board cannot use stale history and fresh exact reviewed edit creates a new chain',async()=>{
 const f=fixture(),h=f.reopen(),a=board(row(1)),b=board(row(2)),c=board(row(2),row(3));
 const old=(await apply(h,null,a,{kind:'add'})).p;
 const s=await h.read(b);
 assert.equal(s.previous,null);assert.throws(()=>h.undo(s,b,old.entryId),/no longer matches/);
 await apply(h,b,c,{kind:'add'});assert.equal((await h.read(c)).entries.length,1);
});

test('intervening edit and return to the same bytes still preserves newer human intent',async()=>{
 const a=board(row(1)),b=board({...row(1),size:'expanded'}),c=board({...row(1),size:'compact'}),f=fixture(),h=f.reopen();
 const proposal=(await apply(h,a,b,{actor:'proposal',kind:'batch'})).p;
 await apply(h,b,c,{kind:'resize'});await apply(h,c,b,{kind:'resize'});
 const s=await h.read(b);assert.throws(()=>h.undo(s,b,proposal.entryId),/changed later/);
});
test('legacy pending no-op cannot silently recover from an unrelated board',async()=>{
 const a=board(legacyRow(1)),f=fixture(enc({format:'paradise.board-history.v1',status:'pending',before:a,after:a}));
 assert.deepEqual((await f.reopen().read(a)).entries,[]);
 await assert.rejects(f.reopen().read(null),/ambiguous/);assert.equal(f.writes,0);
});
