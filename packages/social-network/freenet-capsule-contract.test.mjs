import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,verify} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {makePackage} from '../app-framework/protocol.mjs';
import {createPortableLayout} from '../app-framework/portable-layout.mjs';
import {inspectCreation} from './creation-artifact.mjs';
import {makeCreationCapsule} from './creation-capsule.mjs';
import {signEnvelope} from './core.mjs';
import {capsuleParams} from '../../scripts/freenet-capsule-fixture.mjs';
const read=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8');
function fixture(){const fields={title:'Fixture tool',description:'Synthetic only',author:'Fixture',license:'CC0-1.0',rightsConfirmed:true,layout:{theme:'dark',swapped:false,expanded:false},widget:makePackage({id:'contract-qa',version:'1.0.0',title:'Fixture',license:'CC0-1.0',blocks:[{type:'text',text:'Synthetic'}]})};const bytes=Buffer.from(createPortableLayout(fields).bytes),proof=signEnvelope(generateKeyPairSync('ed25519').privateKey,'publish.creation',{postType:'publish',descriptor:inspectCreation({kind:'layout',bytes,title:fields.title,description:fields.description,filename:'fixture.json',license:'CC0-1.0',rightsConfirmed:true})});return makeCreationCapsule(proof,bytes)}
test('cross-language capsule contract descriptor binds independent Ed25519 offer/accept and exact original bytes',()=>{
 const c=fixture(),a=generateKeyPairSync('ed25519'),b=generateKeyPairSync('ed25519'),p=capsuleParams(c.bytes,a,b),d=p.descriptor;
 assert.equal(Buffer.from(d.digest).toString('hex'),c.digest);assert.equal(Buffer.from(d.creation_id).toString('hex'),c.creationId);assert.equal(Buffer.from(d.publisher).toString('hex'),c.publisher);assert.equal(d.size,c.bytes.length);assert.equal(d.rights_confirmed,true);assert.equal(d.kind,'signed-creation');assert.notDeepEqual(d.sender,d.recipient);
 const size=Buffer.alloc(4);size.writeUInt32BE(d.size);const body=Buffer.concat([Buffer.from('paradise-freenet-capsule-v1\0'),...['session','sender','recipient'].map(k=>Buffer.from(d[k])),Buffer.from([1]),...['creation_id','publisher','digest'].map(k=>Buffer.from(d[k])),size,Buffer.from([1])]),offer=Buffer.from(p.offer_signature),accept=Buffer.from(p.accept_signature);
 assert.ok(verify(null,Buffer.concat([Buffer.from('offer\0'),body]),a.publicKey,offer));assert.ok(verify(null,Buffer.concat([Buffer.from('accept\0'),body,offer]),b.publicKey,accept));assert.equal(verify(null,Buffer.concat([Buffer.from('accept\0'),body,offer]),a.publicKey,accept),false);body[30]^=1;assert.equal(verify(null,Buffer.concat([Buffer.from('offer\0'),body]),a.publicKey,offer),false);
 assert.throws(()=>capsuleParams(c.bytes,a,a),/independent/);
});
test('separate contract feature, locked existing dependencies, immutable exact state and no shipped peer transport',()=>{
 const cargo=read('crates/sanguine-contract/Cargo.toml'),rust=read('crates/sanguine-contract/src/capsule.rs'),old=read('crates/sanguine-contract/src/lib.rs'),pack=read('native/macos/prove-beta.sh');
 assert.match(cargo,/capsule-contract = \["freenet-stdlib\/contract", "capsule-core"\]/);assert.match(old,/compile_error!\("build board and capsule WASM contracts separately"\)/);assert.match(rust,/sender\.verify_strict/);assert.match(rust,/recipient\.verify_strict/);assert.match(rust,/bytes\.len\(\)!=self\.descriptor\.size as usize/);assert.match(rust,/sha\(bytes\)!=self\.descriptor\.digest/);assert.match(rust,/if incoming==EMPTY\|\|current==incoming/);assert.match(rust,/MAX_CAPSULE: usize = 64 \* 1024/);assert.doesNotMatch(pack,/sanguine-capsule-cli|capsule-contract|freenet-capsule-fixture/);
});
test('actual proof operator stays pinned source-bound loopback-only with restart and original capsule revalidation',()=>{
 const sh=read('scripts/prove-freenet-capsule.sh'),py=read('scripts/prove-freenet-capsule.py'),cli=read('crates/sanguine-contract/src/bin/capsule.rs');assert.match(sh,/deny network\*/);assert.match(sh,/allow network-outbound \(remote ip "localhost:\*"\)/);assert.match(py,/rev-parse','HEAD'/);assert.match(py,/status','--porcelain','--untracked-files=all'/);assert.match(py,/actualContractDelivery':True/);assert.match(py,/publicNetwork':False,'livePeer':False/);assert.match(py,/raw!=expected\[name\]/);assert.match(py,/observed_reason\(1,'capsule digest\/length mismatch'\)/);assert.match(py,/observed_reason\(0,'accept verification'\)/);assert.match(py,/nodes\[0\]\.stop\(\)/);assert.match(py,/both-restart/);assert.match(cli,/addr\.ip\(\)\.is_loopback\(\)/);
});
