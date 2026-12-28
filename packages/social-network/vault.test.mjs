import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {verifyEnvelope} from './core.mjs';
import {openVault,recoverVault} from './vault.mjs';
async function fixture(t){
 const base=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'paradise-vault-'));
 t.after(()=>fs.rm(base,{recursive:true,force:true}));
 const root=path.join(base,'vault'),recovered=path.join(base,'recovered');
 for(const p of [root,recovered]){await fs.mkdir(p,{mode:0o700});await fs.chmod(p,0o700)}
 return{base,root,recovered,passphrase:randomBytes(32),recoveryPassphrase:randomBytes(32),newPassphrase:randomBytes(32)};
}
test('explicit creation then reopen: real Ed25519 signing, exact actor and stable state key',async t=>{
 const f=await fixture(t);await assert.rejects(openVault(f),/explicit creation/);
 const v=await openVault({...f,create:true});assert.deepEqual(v.list(),[]);
 const a=await v.createIdentity('paradise-human'),b=await v.createIdentity('external-agent');
 assert.deepEqual(Object.keys(a).sort(),['id','publicKey','type']);
 const e=v.sign(a.id,'identity.register',{type:a.type});
 assert.equal(verifyEnvelope(e).actor,a.id);
 assert.throws(()=>v.sign(a.id,'identity.register',{type:'external-agent'}),/type mismatch/);
 const state=v.stateKey(),copy=v.stateKey();copy.fill(0);assert.deepEqual(v.stateKey(),state);
 assert.equal((await fs.stat(path.join(f.root,'vault.enc'))).mode&0o777,0o600);
 assert.equal((await fs.stat(path.join(f.root,'vault.lock'))).mode&0o777,0o600);
 assert.ok(!(await fs.readFile(path.join(f.root,'vault.enc'))).includes(state));
 await assert.rejects(openVault(f),/locked/);
 await v.close();await v.close();assert.throws(()=>v.list(),/unavailable/);
 await assert.rejects(openVault({...f,create:true}),/already exists/);
 await assert.rejects(openVault({...f,passphrase:randomBytes(32)}),/authentication failed/);
 const r=await openVault(f);assert.deepEqual(r.list(),[a,b]);assert.deepEqual(r.stateKey(),state);assert.equal(verifyEnvelope(r.sign(b.id,'feed.post',{text:'synthetic'})).actor,b.id);await r.close();
});
test('recovery requires explicit approval, separate encrypted package and empty destination',async t=>{
 const f=await fixture(t),v=await openVault({...f,create:true});const a=await v.createIdentity('external-human'),state=v.stateKey();
 await assert.rejects(v.exportRecovery({passphrase:f.recoveryPassphrase}),/approval/);
 const recovery=await v.exportRecovery({passphrase:f.recoveryPassphrase,approved:true});assert.equal(recovery.subarray(0,8).toString(),'PDREC001');assert.ok(!recovery.includes(state));await v.close();
 const args={root:f.recovered,recovery,passphrase:f.recoveryPassphrase,newPassphrase:f.newPassphrase};
 await assert.rejects(recoverVault(args),/approval/);
 await assert.rejects(recoverVault({...args,approved:true,passphrase:randomBytes(32)}),/authentication failed/);
 const bad=Buffer.from(recovery);bad[bad.length-1]^=1;await assert.rejects(recoverVault({...args,recovery:bad,approved:true}),/authentication failed/);
 await fs.writeFile(path.join(f.recovered,'sentinel'),'unchanged',{mode:0o600});await assert.rejects(recoverVault({...args,approved:true}),/empty/);assert.equal(await fs.readFile(path.join(f.recovered,'sentinel'),'utf8'),'unchanged');await fs.unlink(path.join(f.recovered,'sentinel'));
 const restored=await recoverVault({...args,approved:true});assert.deepEqual(restored.list(),[a]);assert.deepEqual(restored.stateKey(),state);assert.equal(restored.sign(a.id,'feed.post',{text:'test'}).actor,a.id);await restored.close();
 await assert.rejects(recoverVault({...args,approved:true}),/exists/);
});
test('tamper, symlink/hardlink, stale lock and wrong modes fail closed',async t=>{
 const f=await fixture(t),v=await openVault({...f,create:true});await v.close();
 const file=path.join(f.root,'vault.enc'),original=await fs.readFile(file),bad=Buffer.from(original);bad[bad.length-1]^=1;await fs.writeFile(file,bad);await assert.rejects(openVault(f),/authentication failed/);
 await fs.writeFile(file,original);await fs.chmod(file,0o644);await assert.rejects(openVault(f),/unsafe vault file/);await fs.chmod(file,0o600);
 await fs.unlink(file);const target=path.join(f.base,'outside');await fs.writeFile(target,'sentinel',{mode:0o600});await fs.symlink(target,file);await assert.rejects(openVault(f));await fs.unlink(file);await fs.link(target,file);await assert.rejects(openVault(f));await fs.unlink(file);assert.equal(await fs.readFile(target,'utf8'),'sentinel');
 await fs.writeFile(file,original,{mode:0o600});await fs.writeFile(path.join(f.root,'vault.lock'),'stale',{mode:0o600});await assert.rejects(openVault(f),/locked/);assert.equal(await fs.readFile(path.join(f.root,'vault.lock'),'utf8'),'stale');
});
test('concurrent identity creation serialized; modified file poisons further writes',async t=>{
 const f=await fixture(t),v=await openVault({...f,create:true});
 const rows=await Promise.all([v.createIdentity('external-human'),v.createIdentity('external-agent')]);assert.deepEqual(v.list(),rows);assert.notEqual(rows[0].id,rows[1].id);
 await fs.writeFile(path.join(f.root,'vault.enc'),'changed');await assert.rejects(v.createIdentity('external-human'),/file changed/);assert.throws(()=>v.list(),/unavailable/);await v.close();assert.equal(await fs.readFile(path.join(f.root,'vault.enc'),'utf8'),'changed');
});

test('vault signs only exact reviewed local literal root artifacts without exporting private keys',async t=>{
 const f=await fixture(t),v=await openVault({...f,create:true});
 const author=await v.createIdentity('external-human');
 const {makePackage,inspectPackage}=await import('../app-framework/protocol.mjs');
 const {inspectPublication}=await import('../community-index/publication.mjs');
 const model={id:'fixture-widget',version:'1.0.0',title:'Fixture',license:'MIT',blocks:[{type:'text',text:'synthetic'}]};
 const bytes=makePackage(model),approval={digest:inspectPackage(bytes).digest,resources:[]};
 const options={licenseText:'Synthetic fixture license only',attribution:'Fixture author',approval,licenseReviewed:true};
 const envelope=v.signArtifact(author.id,bytes,options);
 const p=inspectPublication(envelope);assert.equal(p.body.author,author.publicKey);assert.equal(p.body.parent,null);assert.equal(p.package.digest,approval.digest);
 assert.deepEqual(Object.keys(envelope).sort(),['body','licenseText','package','signature']);
 assert.ok(!JSON.stringify(envelope).includes('privateKey'));assert.ok(!JSON.stringify(envelope).includes(v.stateKey().toString('hex')));
 const changed=makePackage({...model,blocks:[{type:'text',text:'changed'}]});
 assert.throws(()=>v.signArtifact(author.id,changed,options),/approval/);
 assert.throws(()=>v.signArtifact(author.id,bytes,{...options,licenseReviewed:false}),/license review/);
 assert.throws(()=>v.signArtifact(author.id,bytes,{...options,parent:p.publicationDigest}),/lineage/);
 assert.throws(()=>v.signArtifact('0'.repeat(64),bytes,options),/unknown vault identity/);
 for(const unsafe of [makePackage({...model,sourceKind:'blood',source:'synthetic invalid source'}),makePackage({...model,source:'arbitrary source masquerading as declaration'}),makePackage({...model,resources:['resource-test'],blocks:[{type:'value',label:'Resource',resource:'resource-test'}]})]){
   const inspected=inspectPackage(unsafe);
   assert.throws(()=>v.signArtifact(author.id,unsafe,{...options,approval:{digest:inspected.digest,resources:inspected.resources}}),/literal resource-free/);
 }
 await v.close();assert.throws(()=>v.signArtifact(author.id,bytes,options),/unavailable/);
});

test('vault signs and reads only while its original live encrypted file and lock still match',async t=>{
 const f=await fixture(t),v=await openVault({...f,create:true});const actor=await v.createIdentity('external-human');
 const file=path.join(f.root,'vault.enc'),old=await fs.readFile(file);await fs.writeFile(file,Buffer.concat([old,Buffer.from('tampered')]));
 assert.throws(()=>v.sign(actor.id,'feed.post',{text:'never signed'}),/vault file changed/);assert.throws(()=>v.stateKey(),/unavailable/);assert.throws(()=>v.list(),/unavailable/);await v.close()
});
