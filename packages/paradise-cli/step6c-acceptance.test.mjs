import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,mkdir,writeFile,symlink,chmod,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {evidenceDirectory,verifyImageDigest,verifyProvenance,manualTemplate,validateManualAttestation,writeAutomaticReceipt,MANUAL_GATES,METRIC_LIMITS} from '../../native/macos/acceptance-evidence.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
const sha=b=>createHash('sha256').update(b).digest('hex'),source='a'.repeat(40);
async function fixture(t){const d=await realpath(await mkdtemp(join(tmpdir(),'p6c-')));t.after(()=>rm(d,{recursive:true,force:true}));return d}
const auto={format:'paradise.macos.automatic-acceptance.v1',status:'automated-proof-passed-manual-pending',manualAcceptance:false,source,image:{sha256:'b'.repeat(64),bytes:123},hardware:{arch:'arm64',macos:'15.2',model:'Mac16,1'}};
test('actual owner-only image digest verification refuses aliases, changed bytes and broad mode',async t=>{
 const d=await fixture(t),f=join(d,'package.dmg');await writeFile(f,'fixture',{mode:0o600});
 assert.deepEqual(await verifyImageDigest(f,sha('fixture')),{sha256:sha('fixture'),bytes:7});
 await assert.rejects(verifyImageDigest(f,sha('wrong')),/changed/);
 await symlink(f,join(d,'alias'));await assert.rejects(verifyImageDigest(join(d,'alias'),sha('fixture')),/canonical/);
 await chmod(f,0o644);await assert.rejects(verifyImageDigest(f,sha('fixture')),/Invalid private/);
});
test('acceptance evidence directory must be canonical empty mode0700 and never reuse an existing result',async t=>{
 const d=await fixture(t),out=join(d,'out');await mkdir(out,{mode:0o700});assert.equal(await evidenceDirectory(out),out);
 await symlink(out,join(d,'alias'));await assert.rejects(evidenceDirectory(join(d,'alias')),/Canonical/);
 await chmod(out,0o755);await assert.rejects(evidenceDirectory(out),/Owner-only/);
 await chmod(out,0o700);await writeFile(join(out,'automatic.json'),'previous');await assert.rejects(evidenceDirectory(out),/empty/);
});
test('provenance rejects wrong source, architecture, runtime lock and unverified operator inputs',()=>{
 const p={format:'paradise.macos.build.v1',source,target:'arm64-apple-macos15.0',runtimeLock:'RUNTIME-LOCK.json',inputPath:'canonical driver',signing:'ad-hoc private beta'};
 assert.equal(verifyProvenance(p,source),true);
 for(const fields of [{source:'b'.repeat(40)},{target:'x86_64-apple-macos15.0'},{inputPath:'operator-verified inputs'},{runtimeLock:'other.json'},{signing:'notarized'}])assert.throws(()=>verifyProvenance({...p,...fields},source),/provenance/);
});
test('manual template remains pending and cannot imply completed Finder or measurements',()=>{
 const m=manualTemplate(auto);assert.equal(m.status,'pending');assert.equal(m.operatorAttestation,false);
 assert.ok(Object.values(m.gates).every(x=>x==='pending'));assert.ok(Object.values(m.metrics).every(x=>x===null));
 assert.throws(()=>validateManualAttestation(m,auto),/pending/);
});
test('manual attestation is bound to exact native receipt, all measured budgets and observations',()=>{
 const m=manualTemplate(auto);m.status='recorded';m.operatorAttestation=true;m.gatekeeperObservation='warning-encountered';
 m.gates=Object.fromEntries(MANUAL_GATES.map(x=>[x,'pass']));m.metrics={...METRIC_LIMITS};m.evidence={measurementMethod:'Instruments',workload:'synthetic fixtures',sampleCount:20,visualCaptures:'operator-owned evidence'};
 assert.equal(validateManualAttestation(m,auto).independentlyVerified,false);
 assert.throws(()=>validateManualAttestation({...m,source:'c'.repeat(40)},auto),/bound/);
 assert.throws(()=>validateManualAttestation(m,{...auto,manualAcceptance:true}),/receipt/);
 assert.throws(()=>validateManualAttestation({...m,gatekeeperObservation:'blocked'},auto),/blocked/);
 assert.throws(()=>validateManualAttestation({...m,gates:{...m.gates,'finder-launch-offline':'pending'}},auto),/incomplete/);
 assert.throws(()=>validateManualAttestation({...m,metrics:{...m.metrics,inputP95ms:51}},auto),/outside target/);
 assert.throws(()=>validateManualAttestation({...m,evidence:{...m.evidence,sampleCount:1}},auto),/evidence/);
});
test('portable execution cannot write an automatic native acceptance receipt',async t=>{
 if(process.platform==='darwin'&&process.arch==='arm64')return; // Actual native writer is exercised by operator only.
 const d=await fixture(t);await assert.rejects(writeAutomaticReceipt(d,{}),/actual Apple Silicon/);assert.equal((await evidenceDirectory(d)),d);
});
test('native script mounts only digest-verified private scratch copy, runs isolated offline state and never changes system install/settings',async()=>{
 const script=await readFile(join(root,'native/macos/accept-private-dmg.sh'),'utf8');
 assert.match(script,/test "\$\(uname -s\)" = Darwin && test "\$\(uname -m\)" = arm64/);
 assert.match(script,/digest "\$LOCAL_IMAGE" "\$IMAGE_SHA"/);assert.match(script,/hdiutil attach "\$LOCAL_IMAGE" -readonly/);
 assert.match(script,/STATE="\$TMP\/isolated-synthetic-owner"/);
 assert.match(script,/sandbox-exec -p '\(version 1\) \(allow default\) \(deny network\*\)'/);
 assert.match(script,/--package-smoke "\$STATE"/);assert.match(script,/codesign --verify --deep --strict "\$SECOND"/);
 assert.match(script,/compare "\$SECOND" "\$INVENTORY"/);assert.match(script,/spctl --assess/);
 assert.doesNotMatch(script,/spctl\s+--(?:master-disable|disable)|xattr\s+-d|sudo|ditto[^\n]*\/Applications|Library\/Application Support/);
});

test('native receipt separates clean no-op launch from explicitly seeded synthetic reopen, never claims GUI edit',async()=>{
 const script=await readFile(join(root,'native/macos/accept-private-dmg.sh'),'utf8');
 assert.match(script,/test ! -e "\$LAYOUT" && test ! -L "\$LAYOUT"/);
 assert.match(script,/set -o noclobber; umask 077; cat "\$TMP\/expected-layout.txt" > "\$LAYOUT"/);
 assert.equal((script.match(/cmp "\$TMP\/expected-layout.txt" "\$LAYOUT"/g)??[]).length,2);
 const evidence=await readFile(join(root,'native/macos/acceptance-evidence.mjs'),'utf8');
 assert.match(evidence,/clean-launch-no-layout-write/);assert.match(evidence,/operator-seeded-synthetic-layout-and-approved-widget-reopen/);
});
