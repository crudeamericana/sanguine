import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createWorkspaceHost} from './host.mjs';
import {createCanvasBoard,decodeBoard} from './canvas-board.mjs';
import {AppStore} from '../app-framework/store.mjs';
import {canonical,makePackage,inspectPackage} from '../app-framework/protocol.mjs';
import {BOARD_PROPOSAL_FORMAT} from '../app-framework/board-actions.mjs';
const call=(h,kind,rest={})=>h.perform({kind,approved:true,...rest});
const review=(h,rest)=>call(h,'canvas-board-review',rest);
const apply=(h,r)=>call(h,'canvas-board-apply',{reviewTicket:r.reviewTicket,reviewDigest:r.reviewDigest,licenseReviewed:true});
const status=h=>call(h,'canvas-board-status');
const slot=n=>n.toString(16).padStart(32,'0');
const geomA={x:50,y:50,w:350,h:350},geomB={x:100,y:80,w:300,h:400},geomC={x:600,y:600,w:300,h:300};
async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'paradise-batch-')),root=join(dir,'tools'),workspace=join(dir,'workspace'),path=join(workspace,'canvas-board.txt'),journal=join(root,'board-history.json');
 await mkdir(workspace,{mode:0o700});
 let h=await createWorkspaceHost(root,{workspaceRoot:workspace});
 t.after(async()=>{await h.close();await rm(dir,{recursive:true,force:true})});
 const f={dir,root,workspace,path,journal,get h(){return h},async reopen(){await h.close();h=await createWorkspaceHost(root,{workspaceRoot:workspace})},async bytes(){return readFile(path,'utf8')},async history(){return readFile(journal,'utf8')}};
 for(const app of ['first','second','third','fourth']){
  const draft=await call(h,'canvas-stage',{id:app,version:'1.0.0',title:app,text:'Inert '+app,license:'CC0-1.0'});
  await call(h,'canvas-keep',{reviewTicket:draft.reviewTicket,reviewDigest:draft.reviewDigest,licenseReviewed:true});
 }
 return f
}
const batch=(h,r,actions)=>review(h,{action:'batch',expectedRevision:r.boardRevision,actions});
async function initial(f){
 const s=await status(f.h),r=await batch(f.h,s,[{action:'add',appId:'first',rect:geomA},{action:'add',appId:'second',rect:geomC}]);
 await assert.rejects(readFile(f.path),{code:'ENOENT'});
 return apply(f.h,r)
}
async function proposalFile(f,s,actions,encode=canonical){
 const path=join(f.dir,'selected-proposal.json');const p={format:BOARD_PROPOSAL_FORMAT,expectedRevision:s.boardRevision,actions};
 await writeFile(path,encode(p),{mode:0o600});return path
}
test('typed batch is transactional, exact revision checked, no-op retains board and journal',async t=>{
 const f=await fixture(t),s=await initial(f),[a,b]=s.boardItems;
 assert.equal(s.boardHistory.length,1);assert.equal(s.boardHistory[0].actor,'human');
 const before=await f.bytes(),j=await f.history();
 await assert.rejects(batch(f.h,s,[{action:'geometry',id:a.id,rect:geomB},{action:'remove',id:slot(999)}]),/select/);
 assert.equal(await f.bytes(),before);assert.equal(await f.history(),j);
 const valid=await batch(f.h,s,[{action:'geometry',id:a.id,rect:geomB},{action:'resize',id:b.id}]);
 assert.match(valid.text,new RegExp(a.id));assert.match(valid.text,new RegExp(a.digest));
 assert.ok(Buffer.byteLength(valid.text)<=12000);assert.equal(await f.bytes(),before);assert.equal(await f.history(),j);
 const applied=await apply(f.h,valid);
 assert.equal(applied.boardHistory.length,2);assert.equal(applied.boardHistory[0].kind,'batch');
 assert.deepEqual(applied.boardItems[0].rect,geomB);assert.equal(applied.boardItems[1].size,'expanded');
 await assert.rejects(apply(f.h,valid),/fresh/);await assert.rejects(batch(f.h,s,[{action:'remove',id:a.id}]),/revision/);
 const current=await f.bytes(),history=await f.history();
 const noop=await apply(f.h,await batch(f.h,applied,[{action:'geometry',id:a.id,rect:geomB}]));
 assert.equal(await f.bytes(),current);assert.equal(await f.history(),history);assert.equal(noop.boardRevision,applied.boardRevision);
 assert.deepEqual(noop.boardHistory,applied.boardHistory);
});
test('selected canonical external proposal stages privately, preserves unrelated human edit on reviewed undo after reopen',async t=>{
 const f=await fixture(t),s=await initial(f),[a,b]=s.boardItems,raw=await f.bytes(),history=await f.history();
 const file=await proposalFile(f,s,[{action:'geometry',id:a.id,rect:geomB}]);
 await assert.rejects(f.h.perform({kind:'canvas-board-agent-review',path:file,approved:false}),/trusted control/);
 const r=await call(f.h,'canvas-board-agent-review',{path:file});assert.match(r.text,/producer unverified/);
 assert.equal(await f.bytes(),raw);assert.equal(await f.history(),history);
 const changed=await apply(f.h,r),entry=changed.boardHistory[0];
 assert.equal(entry.actor,'proposal');assert.equal(entry.kind,'batch');
 const moved=await apply(f.h,await review(f.h,{action:'resize',id:b.id}));
 assert.equal(moved.boardItems[1].size,'expanded');
 await f.reopen();const reopened=await status(f.h);
 assert.equal(reopened.boardRevision,moved.boardRevision);assert.equal(reopened.boardHistory[1].entryId,entry.entryId);
 const undo=await review(f.h,{action:'undo',expectedRevision:reopened.boardRevision,entryId:entry.entryId});
 const reversed=await apply(f.h,undo);
 assert.deepEqual(reversed.boardItems[0].rect,geomA);
 assert.equal(reversed.boardItems[1].size,'expanded');
 assert.equal(reversed.boardHistory[0].undoOf,entry.entryId);assert.equal(reversed.boardHistory.find(x=>x.entryId===entry.entryId).undone,true);
 await assert.rejects(review(f.h,{action:'undo',expectedRevision:reversed.boardRevision,entryId:entry.entryId}),/already undone/);
});
test('same-field later edit causes undo conflict and leaves reviewed board exactly unchanged',async t=>{
 const f=await fixture(t),s=await initial(f),a=s.boardItems[0];
 const selected=await proposalFile(f,s,[{action:'geometry',id:a.id,rect:geomB}]);
 const changed=await apply(f.h,await call(f.h,'canvas-board-agent-review',{path:selected}));
 const moved=await apply(f.h,await batch(f.h,changed,[{action:'geometry',id:a.id,rect:{x:300,y:300,w:300,h:300}}]));
 const raw=await f.bytes(),journal=await f.history();
 await assert.rejects(review(f.h,{action:'undo',expectedRevision:moved.boardRevision,entryId:changed.boardHistory[0].entryId}),/conflict/);
 assert.equal(await f.bytes(),raw);assert.equal(await f.history(),journal);
});
test('fresh history head prevents ABA proposal replay despite identical board bytes',async t=>{
 const f=await fixture(t),s=await initial(f),a=s.boardItems[0],raw=await f.bytes();
 const old=await proposalFile(f,s,[{action:'resize',id:a.id}]);
 const r=await apply(f.h,await batch(f.h,s,[{action:'geometry',id:a.id,rect:geomB}]));
 const returned=await apply(f.h,await review(f.h,{action:'restore'}));
 assert.equal(await f.bytes(),raw);assert.notEqual(returned.boardRevision,s.boardRevision);assert.notEqual(returned.boardRevision,r.boardRevision);
 await assert.rejects(call(f.h,'canvas-board-agent-review',{path:old}),/revision changed/);
});
test('malformed, noncanonical or forged proposals fail closed, including an invalid last action',async t=>{
 const f=await fixture(t),s=await initial(f),a=s.boardItems[0],raw=await f.bytes(),journal=await f.history();
 for(const encode of [p=>JSON.stringify(p),p=>canonical({...p,actor:'human'}),p=>'\uFEFF'+canonical(p),p=>canonical(p).replace('"actions":','"format":"forged","actions":')]){
  const path=await proposalFile(f,s,[{action:'resize',id:a.id}],encode);
  await assert.rejects(call(f.h,'canvas-board-agent-review',{path}));
 }
 const path=await proposalFile(f,s,[{action:'resize',id:a.id},{action:'remove',id:slot(999)}]);
 await assert.rejects(call(f.h,'canvas-board-agent-review',{path}),/select/);
 assert.equal(await f.bytes(),raw);assert.equal(await f.history(),journal);
});
test('active installed version is exact at review and apply; stale or disabled additions do not mutate board',async t=>{
 const f=await fixture(t),s=await initial(f),raw=await f.bytes(),journal=await f.history(),store=new AppStore(join(f.root,'app-store'));
 let r=await batch(f.h,s,[{action:'add',appId:'third'}]);
 const pkg=makePackage({id:'third',version:'2.0.0',title:'Third newer',text:'ignored',license:'CC0-1.0',blocks:[{type:'text',text:'new version'}]});
 store.install(pkg,{digest:inspectPackage(pkg).digest,resources:[]});
 await assert.rejects(apply(f.h,r),/installed tool changed/);assert.equal(await f.bytes(),raw);assert.equal(await f.history(),journal);
 r=await batch(f.h,s,[{action:'add',appId:'fourth'}]);store.disable('fourth');
 await assert.rejects(apply(f.h,r),/approved installed declaration required/);assert.equal(await f.bytes(),raw);assert.equal(await f.history(),journal);
});
test('failed guarded projection and failed history finalize recover exact durable transaction outcomes',async()=>{
 // In-memory injected storage makes failures deterministic at the exact
 // trusted board write/finalize boundaries; privateFile CAS tested separately.
 const map=new Map(),root='/private',workspace='/workspace',boardPath=join(workspace,'canvas-board.txt'),journal=join(root,'board-history.json');let fail=null,clock=1000;
 const privateRead=async(path,max,missing)=>{const raw=map.get(path);if(raw===undefined&&missing)return null;if(raw===undefined||Buffer.byteLength(raw)>max)throw Error('invalid fixture read');return raw};
 const atomic=async(dir,path,raw,max,expected)=>{
  if(Buffer.byteLength(raw)>max||(expected!==undefined&&expected!==(map.get(path)??null)))throw Error('fixture CAS');
  if(path===boardPath&&fail==='board'){fail=null;throw Error('simulated held board write')}
  if(path===journal&&fail==='finish'&&JSON.parse(raw).pending===null){fail=null;throw Error('simulated history finalize failure')}
  map.set(path,raw)
 };
 const create=()=>createCanvasBoard({root,workspace,store:{projection:id=>({digest:'a'.repeat(64),text:'Literal '+id})},privateRead,atomic,remove:async(dir,path,expected)=>{if(map.get(path)!==expected)throw Error('fixture CAS');map.delete(path)},readSelected:async()=>{throw Error('not used')},exportPrivate:async()=>{throw Error('not used')},now:()=>clock});
 const rv=(h,q)=>h.perform({kind:'canvas-board-review',...q}),ap=(h,r)=>h.perform({kind:'canvas-board-apply',reviewTicket:r.reviewTicket,reviewDigest:r.reviewDigest,licenseReviewed:true}),st=h=>h.perform({kind:'canvas-board-status'});
 let h=create(),r=await rv(h,{action:'add',appId:'first'});fail='board';await assert.rejects(ap(h,r),/held board/);assert.equal(map.has(boardPath),false);
 h=create();let s=await st(h);assert.equal(s.boardHistory.length,0);
 r=await rv(h,{action:'add',appId:'first'});fail='finish';await assert.rejects(ap(h,r),/finalize failure/);
 const committed=map.get(boardPath);assert.equal(decodeBoard(committed).length,1);
 h=create();s=await st(h);assert.equal(s.boardHistory.length,1);assert.equal(map.get(boardPath),committed);
 await assert.rejects(ap(h,r),/fresh/);
 const expired=await rv(h,{action:'resize',id:s.boardItems[0].id});clock+=120001;
 await assert.rejects(ap(h,expired),/fresh/);assert.equal(map.get(boardPath),committed);
 const fresh=await rv(h,{action:'resize',id:s.boardItems[0].id});await ap(h,fresh);
 const original=map.get(boardPath);map.set(boardPath,committed);
 const detached=await st(h);assert.equal(detached.boardPrevious,false);assert.deepEqual(detached.boardHistory,[]);
 map.set(boardPath,original);
});
