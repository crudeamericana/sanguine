import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SEARCH_LIMITS, SEARCH_ACTIONS, SEARCH_ROUTES, SEARCH_SCOPE_KINDS, rankParadiseSearch as rank, resolveParadiseSearchSelection as resolve} from './paradise-search.mjs';

const route=(id,title,context='')=>({id,kind:'route',title,context,action:'openRoute'});
const row=(id,title,actor='actor:1',revision='rev:1')=>({id,kind:'creation',title,context:'Local creation',action:'openItem',scope:'community',actor,revision});
const scoped=(id,title,context='')=>({...row(id,title),context});
const snapshot=(entries, actor='actor:1',revision='rev:1')=>({entries, scopes:{community:{actor,revision}}});
const ids = rows=>rows.map(x=>x.id);

test('deterministic ranking chooses exact, ID, prefix, word prefix, substring, context, kind then bounded fuzzy',()=>{
  const entries = [scoped('ctx','Other','canvas'),scoped('m','My Canvas'),scoped('literal','Canvas'),scoped('fuzzy','C a n v a s'),route('canvas','Open workspace'),scoped('sub','Mycanvas'),scoped('p','Canvas notes')];
  assert.deepEqual(ids(rank(snapshot(entries),'  CANVAS ')),['literal','canvas','p','m','sub','ctx','fuzzy']);
  assert.deepEqual(ids(rank(snapshot([...entries].reverse()),'canvas')),['literal','canvas','p','m','sub','ctx','fuzzy']);
  assert.deepEqual(ids(rank(snapshot([scoped('a','Alpha'),scoped('b','Beta')]),'creation')),['a','b']);
  assert.deepEqual(ids(rank(snapshot([scoped('b','alpha'),scoped('a','Alpha')]),'')),['a','b']);
});
test('NFC and locale-independent ASCII fold are deterministic',()=>{
  assert.equal(rank(snapshot([scoped('cafe','Cafe\u0301')]),'café')[0].id,'cafe');
  assert.equal(rank(snapshot([scoped('x','CAFE')]),'cafe')[0].id,'x');
  assert.deepEqual(rank(snapshot([scoped('x','Éclair')]),'éclair'),[]);
});
test('UTF-8 tie ordering, lazy context scoring and frozen per-call snapshots remain exact',()=>{
  // UTF-16 code-unit sort would put the supplementary character first.
  const entries = [scoped('z','\u{10000}'),scoped('a','\uE000'),scoped('r:2','Cafe\u0301'),scoped('r:1','Café')];
  const frozen = Object.freeze({entries:Object.freeze(entries.map(Object.freeze)), scopes:Object.freeze({community:Object.freeze({actor:'actor:1',revision:'rev:1'})})});
  assert.deepEqual(ids(rank(frozen,'')),['r:1','r:2','a','z']);
  assert.deepEqual(ids(rank(frozen,'café')),['r:1','r:2']);
  assert.deepEqual(ids(rank(snapshot([scoped('c','Other','canvas'),scoped('t','Canvas','Ignored'),scoped('f','C a n v a s')]),'canvas')),['t','c','f']);
  assert.deepEqual(ids(rank({...frozen,scopes:{community:{actor:'actor:1',revision:'rev:2'}}},'')),[]);
});
test('bounds reject oversize query, candidate list, malformed entries, scopes and duplicates',()=>{
  assert.equal(rank(snapshot(Array.from({length:200},(_,i)=>scoped('r:'+i,'Route '+i))), '').length,25);
  assert.deepEqual(rank(snapshot(Array.from({length:201},(_,i)=>scoped('r:'+i,'Route '+i))),''),[]);
  assert.deepEqual(rank(snapshot([scoped('a','Canvas')]), 'x'.repeat(SEARCH_LIMITS.query+1)),[]);
  const entries=[scoped('a','A'),scoped('a','B'),scoped('b','Bad\u202eTitle'),scoped('c','Bad\nTitle'),scoped('d','x'.repeat(257)),scoped('e',''),scoped('f','Good')];
  entries.push({...scoped('g','Malformed'),script:'exec'});
  assert.deepEqual(ids(rank(snapshot(entries))),['f']);
  const scopes=Object.fromEntries(Array.from({length:9},(_,i)=>['s:'+i,{actor:'local',revision:'rev:1'}]));
  assert.deepEqual(rank({entries:[route('tools','Good')],scopes}),[]);
});
test('unscoped selection only permits exact fixed navigation action IDs',()=>{
  assert.deepEqual(SEARCH_ACTIONS,['openRoute','openItem']);
  assert.deepEqual(SEARCH_ROUTES,['canvas','community','agent','tools','templates','feed','profile','repositories','rooms','connections','settings']);
  const entries=[route('canvas','Canvas'),{...route('tools','Tools'),kind:'tool'}, {...route('settings','Settings'),action:'openTool'},{...route('private','Private'),kind:'post'}, {...row('bad','Bad'),actor:null},route('foreign','Unknown')];
  assert.deepEqual(ids(rank(snapshot(entries))),['canvas']);
});
test('strict scope-kind/action registry rejects unsupported and scope-spoofed content',()=>{
  assert.deepEqual(SEARCH_SCOPE_KINDS,{canvas:['widget','tool'],community:['post','creation','profile'],agent:['conversation']});
  const entries=[
    row('post','Creation'),{...row('author','Profile'),kind:'profile'},
    {...row('widget','Widget'),scope:'canvas',kind:'widget'},
    {...row('tool','Tool'),scope:'canvas',kind:'tool'},
    {...row('unknown','Unsupported'),kind:'conversation'},
    {...row('spoof','Wrong scope'),kind:'widget'},
    {...row('action','Unsupported action'),action:'previewItem'},
    {...row('openTool','Unsupported action'),action:'openTool'},
    row('settings','Reserved route ID'),
    {...row('agent:1','Unsupported actor'),scope:'agent',kind:'agent'},
    {...row('agent:current','Current conversation'),scope:'agent',kind:'conversation',context:'Agent'}
  ];
  const scopes={community:{actor:'actor:1',revision:'rev:1'},canvas:{actor:'actor:1',revision:'rev:1'},agent:{actor:'actor:1',revision:'rev:1'}};
  assert.deepEqual(ids(rank({entries,scopes})),['post','agent:current','author','tool','widget']);
});
test('duplicates are excluded even when the competing ID is stale or malformed',()=>{
  const entries=[row('fresh','Good'),row('fresh','Stale','actor:1','rev:0'),row('malformed','Good'),{id:'malformed'},row('unique','Unique')];
  assert.deepEqual(ids(rank(snapshot(entries))),['unique']);
  assert.deepEqual(ids(rank(snapshot([...entries].reverse()))),['unique']);
});
test('actor/revision filtering rejects lockdown, changed scopes, malformed and foreign candidates',()=>{
  const entries=[route('canvas','Canvas'),row('visible','Visible'),row('stale','Stale','actor:1','rev:0'),row('foreign','Foreign','actor:2','rev:1'), {...row('bad','Bad'),scope:'absent'}, {...row('route','Bad'),action:'openRoute'}];
  assert.deepEqual(ids(rank(snapshot(entries))),['canvas','visible']);
  assert.deepEqual(ids(rank({entries,scopes:{}})),['canvas']);
  assert.deepEqual(ids(rank(snapshot(entries,'actor:1','rev:2'))),['canvas']);
});
test('selection is re-ranked against exact current scope, values, and query rather than trusting stale row',()=>{
  const old = rank(snapshot([row('x','Creation')]), 'creat')[0];
  assert.equal(resolve(old,snapshot([row('x','Creation')]),'creat')?.id,'x');
  assert.equal(resolve(old,snapshot([row('x','Renamed')]),''),null);
  assert.equal(resolve(old,snapshot([row('x','Creation','actor:2','rev:1')],'actor:2'),'creat'),null);
  assert.equal(resolve(old,snapshot([row('x','Creation','actor:1','rev:2')],'actor:1','rev:2'),'creat'),null);
  assert.equal(resolve(old,{entries:[],scopes:{}},'creat'),null);
  assert.equal(resolve(old,snapshot([row('x','Creation')]),'unrelated'),null);
  assert.equal(resolve({...old,extra:true},snapshot([row('x','Creation')]),'creat'),null);
  assert.equal(resolve(Object.create(old),snapshot([row('x','Creation')]),'creat'),null);
  assert.equal(resolve(old,snapshot([row('x','Creation'),{id:'x'}]),'creat'),null);
  const nfc=rank(snapshot([row('nfc','Café')]),'café')[0];
  assert.equal(resolve(nfc,snapshot([row('nfc','Cafe\u0301')]),'café'),null);
});
test('native source implements matching limits, explicit scoped selection, invalidation, keyboard and self-test contract',()=>{
  const source=readFileSync(new URL('../../native/macos/paradise-search.swift',import.meta.url),'utf8');
  assert.match(source,/static let candidates = 200/); assert.match(source,/static let displayed = 25/);
  assert.match(source,/static let query = 256/); assert.match(source,/static let scopes = 8/);
  assert.match(source,/snapshot\(\)/); assert.match(source,/current == selected/);
  assert.match(source,/a\.title\.utf8\.elementsEqual\(b\.title\.utf8\)/);
  assert.match(source,/sheet\.contentView\?\.isHidden=true/);
  assert.match(source,/static func invalidate\(in window:NSWindow\)/);
  assert.match(source,/beginSheet/); assert.match(source,/endSheet/);
  assert.match(source,/insertNewline/); assert.match(source,/cancelOperation/); assert.match(source,/moveUp/); assert.match(source,/moveDown/);
  assert.match(source,/static func selfTest\(\) -> Bool/);
  assert.doesNotMatch(source,/URLSession|Process\(|FileManager|Timer\(/);
});
