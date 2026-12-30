import test from 'node:test';
import assert from 'node:assert/strict';
import {applyBoardActions,inspectBoardProposal,validateBoardActions,MAX_BOARD_ACTIONS,BOARD_PROPOSAL_FORMAT} from './board-actions.mjs';
const slot=n=>n.toString(16).padStart(32,'0'),digest=n=>n.toString(16).padStart(64,'0');
const row=n=>({id:slot(n),digest:digest(n),size:'compact',text:'Literal '+n});
const rect={x:10,y:20,w:400,h:300};
const apply=(rows,actions)=>applyBoardActions(rows,actions,{resolveApp:appId=>({digest:digest(5),text:appId}),newId:()=>slot(9)});
test('strict typed proposal copies input; rejects authority fields, malformed rects, sparse arrays and bounds',()=>{
 const input={format:BOARD_PROPOSAL_FORMAT,expectedRevision:digest(2),actions:[{action:'geometry',id:slot(1),rect}]};
 const checked=inspectBoardProposal(input);assert.deepEqual(checked,input);assert.notEqual(checked.actions,input.actions);assert.notEqual(checked.actions[0].rect,rect);
 for(const bad of [{...input,actor:'agent'},{...input,expectedRevision:0},{...input,actions:[]},{...input,actions:new Array(2)},{...input,actions:[{action:'geometry',id:slot(1),rect:{...rect,x:-0}}]},{...input,actions:[{action:'add',appId:'../file'}]},{...input,actions:[{action:'add',appId:'valid',digest:digest(1)}]},{...input,actions:[{action:'move',id:slot(1),index:4}]},{...input,actions:[{action:'remove',id:slot(1),text:'rewrite'}]},{...input,actions:Array(MAX_BOARD_ACTIONS+1).fill({action:'resize',id:slot(1)})}])assert.throws(()=>inspectBoardProposal(bad));
 assert.throws(()=>validateBoardActions([{action:'run',id:slot(1)}]));
});
test('batch operations preserve stable immutable snapshots and migrate to geometry only when intended',()=>{
 const before=[row(1),row(2),row(3)];
 const original=structuredClone(before);
 assert.deepEqual(apply(before,[{action:'move',id:slot(1),index:2}]).rows,[row(2),row(3),row(1)]);
 const out=apply(before,[{action:'geometry',id:slot(1),rect},{action:'move',id:slot(3),index:0},{action:'resize',id:slot(2)},{action:'remove',id:slot(3)},{action:'add',appId:'new-app',rect}]);
 assert.deepEqual(before,original);assert.deepEqual(out.rows.map(r=>r.id),[slot(1),slot(2),slot(9)]);
 assert.deepEqual(out.rows[0].rect,rect);assert.deepEqual(out.rows[2].rect,rect);assert.equal(out.rows[1].size,'expanded');
 assert.equal(out.rows[0].digest,digest(1));assert.deepEqual(out.added,[{appId:'new-app',digest:digest(5),text:'new-app'}]);
});
test('mixed-validity and over-capacity batches throw without mutating source rows',()=>{
 const before=[row(1),row(2),row(3),row(4)],original=structuredClone(before);
 assert.throws(()=>apply(before,[{action:'resize',id:slot(1)},{action:'geometry',id:slot(99),rect}]),/select/);
 assert.throws(()=>apply(before,[{action:'resize',id:slot(1)},{action:'add',appId:'new-app'}]),/capacity/);
 assert.throws(()=>apply(before,[{action:'move',id:slot(1),index:3},{action:'down',id:slot(1)}]),/edge/);
 assert.deepEqual(before,original);
});
