import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {canonical,sha256} from '../app-framework/protocol.mjs';
import {LiteralPreviewSession,readSelectedLiteral} from '../../tools/developer/literal-preview-reload.mjs';
const source=(over={})=>Buffer.from(canonical({format:'paradise.dev.literal.v1',id:'preview-demo',version:'0.1.0',title:'My preview',license:'MIT',blocks:[{type:'text',text:'First'},{type:'text',text:'Second'}],...over})+'\n');
const approval=(s,b,over={})=>({approved:true,origin:'developer-selected-local',revision:s.revision,sha256:sha256(b),...over});
const load=(s,b,over)=>s.reload(b,approval(s,b,over));
test('actual literal renderer reloads two explicitly reviewed generations, preserves compatible selection',async()=>{
 const s=new LiteralPreviewSession();let b=source();assert.equal((await load(s,b)).preview.blocks[1].text,'Second');s.select(1);
 b=source({blocks:[{type:'text',text:'Changed'},{type:'text',text:'Other'}]});const r=await load(s,b);assert.equal(r.revision,2);assert.equal(r.state.selection,1);assert.equal(r.preview.blocks[0].text,'Changed');assert.equal(r.sourceDigest,sha256(b));
 r.preview.blocks[0].text='tamper';assert.equal(s.snapshot.preview.blocks[0].text,'Changed');
});
test('schema mismatch resets selection and different identity cannot inherit state',async()=>{
 const s=new LiteralPreviewSession();await load(s,source());s.select(1);
 assert.equal((await load(s,source({blocks:[{type:'text',text:'One'}]}))).state.selection,0);
 await load(s,source());s.select(1);assert.equal((await load(s,source({id:'other-demo'}))).state.selection,0);
});
test('failed builds retain last-good exact state and revision; no source execution',async()=>{
 const s=new LiteralPreviewSession();await load(s,source());s.select(1);const previous=s.snapshot;
 for(const b of [Buffer.from('invalid'),source({blocks:[{type:'value',resource:'private',label:'Secret'}]}),source({script:'throw Error()'}),source({blocks:[{type:'text',text:'x'.repeat(1025)}]}),Buffer.from([0xff]),source({blocks:[]})]){
  await assert.rejects(load(s,b));assert.deepEqual(s.snapshot,previous);
 }
});
test('approval exact source digest, revision, origin and flag; stale/replayed denied',async()=>{
 const s=new LiteralPreviewSession(),b=source();const a=approval(s,b);await s.reload(b,a);
 for(const override of [{revision:0},{sha256:'0'.repeat(64)},{origin:'community'},{approved:false},{grants:[]}])await assert.rejects(load(s,b,override));
 assert.equal(s.revision,1);await assert.rejects(s.reload(b,a));
});
test('single pending reload, copy isolation, cancellation and close preserve boundary',async()=>{
 const s=new LiteralPreviewSession();await load(s,source());const previous=s.snapshot;
 let b=source({title:'New'});let p=load(s,b);await assert.rejects(load(s,b));s.cancel();await assert.rejects(p);assert.deepEqual(s.snapshot,previous);
 b=source({title:'Safe'});p=load(s,b);b.fill(0);assert.equal((await p).preview.title,'Safe');
 const controller=new AbortController();controller.abort();b=source();await assert.rejects(s.reload(b,approval(s,b),{signal:controller.signal}));
 p=load(s,b);s.close();await assert.rejects(p);assert.equal(s.snapshot,null);await assert.rejects(load(s,b));
});
test('actual selected regular file and CLI preview, no symlink or oversized read',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'paradise-dev-preview-'));
 try{
  const path=join(dir,'selected.json'),b=source();await writeFile(path,b);assert.deepEqual(await readSelectedLiteral(path),b);
  const result=JSON.parse(execFileSync(process.execPath,['tools/developer/preview.mjs','--source',path,'--approved-sha256',sha256(b)],{encoding:'utf8'}));assert.equal(result.preview.blocks[0].text,'First');
  const link=join(dir,'linked');await symlink(path,link);await assert.rejects(readSelectedLiteral(link));await assert.rejects(readSelectedLiteral(dir));
  await writeFile(path,Buffer.alloc(16385));await assert.rejects(readSelectedLiteral(path));
 }finally{await rm(dir,{recursive:true,force:true})}
});
