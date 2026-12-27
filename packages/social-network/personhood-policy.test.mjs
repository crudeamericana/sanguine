import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {actorId,signEnvelope,hash} from './core.mjs';
import {createPersonhoodAdapter} from './personhood-adapter.mjs';
import {createPersonhoodPolicy,personhoodAudience} from './personhood-policy.mjs';
const networkId='a'.repeat(64),subject='b'.repeat(64);
const key=()=>{const {privateKey,publicKey}=generateKeyPairSync('ed25519');return {privateKey,actor:actorId(publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('hex'))}};
const setup=()=>{const issuer=key(),user=key(),other=key();let now=1000;const supported=new Set([user.actor,other.actor]);const adapter=createPersonhoodAdapter({audience:personhoodAudience(networkId),trustedIssuers:[{issuer:issuer.actor,from:0,until:null}],now:()=>now});
 const config={mode:'synthetic',networkId,adapter,issuerPin:issuer.actor,hasHuman:a=>supported.has(a)};
 const p=createPersonhoodPolicy(config);
 const request=(by=user)=>p.request({actor:by.actor,provider:'synthetic-local',consent:true});
 const pair=(challenge,by=user,signer=issuer,patch={})=>{const consent=signEnvelope(by.privateKey,'personhood.consent',{challenge:challenge.challenge,audience:challenge.audience,expiresAt:challenge.expiresAt});const attestation=signEnvelope(signer.privateKey,'personhood.attestation',{actor:by.actor,challenge:challenge.challenge,audience:challenge.audience,subject,expiresAt:challenge.expiresAt,consentId:hash(consent),...patch});return {provider:'synthetic-local',consent,attestation}};
 return {p,config,issuer,user,other,adapter,supported,request,pair,advance:x=>now+=x};
};
test('only explicitly configured synthetic provider available, production rejects synthetic adapter',()=>{
 const f=setup();assert.equal(f.p.providers().filter(x=>x.available).length,1);
 for(const id of ['world-id','privado-id','human-passport'])assert.throws(()=>f.p.request({actor:f.user.actor,provider:id,consent:true}),/unavailable/);
 assert.throws(()=>createPersonhoodPolicy({...f.config,mode:'production'}),/rejects synthetic/);
 const disabled=createPersonhoodPolicy({mode:'production',networkId,hasHuman:()=>true});assert.ok(disabled.providers().every(x=>!x.available));
 assert.throws(()=>createPersonhoodPolicy({...f.config,issuerPin:'d'.repeat(64)}),/pin mismatch/);
 assert.throws(()=>createPersonhoodPolicy({...f.config,networkId:'e'.repeat(64)}),/audience mismatch/);
});
test('signed, consent-bound synthetic receipt no public subject; scoped uniqueness and replay held',()=>{
 const f=setup();assert.throws(()=>f.p.request({actor:f.user.actor,provider:'synthetic-local',consent:false}),/opt-in/);
 assert.throws(()=>f.p.request({actor:key().actor,provider:'synthetic-local',consent:true}),/eligible/);
 const c=f.request(),pair=f.pair(c),r=f.p.accept(pair);assert.equal(r.assurance,'synthetic-only');assert.equal(Object.hasOwn(r,'subject'),false);
 assert.deepEqual(f.p.verifyFresh({actor:f.user.actor,proof:r.proof}),{subject});
 assert.throws(()=>f.p.accept(pair),/unknown|duplicate/);
 assert.throws(()=>f.p.accept(f.pair(f.request(f.other),f.other)),/duplicate/);
});
test('reject wrong signer, audience, substituted actor, expiration and revoked eligibility',()=>{
 const f=setup(),c=f.request();
 assert.throws(()=>f.p.accept(f.pair(c,f.user,f.other)),/pinned issuer/);
 assert.throws(()=>f.p.accept(f.pair(c,f.user,f.issuer,{audience:'f'.repeat(64)})),/binding/);
 assert.throws(()=>f.p.accept(f.pair(c,f.user,f.issuer,{actor:f.other.actor})),/binding/);
 f.supported.delete(f.user.actor);assert.throws(()=>f.p.accept(f.pair(c)),/eligible/);
 f.supported.add(f.user.actor);const r=f.p.accept(f.pair(c));f.advance(300001);
 assert.throws(()=>f.p.verifyFresh({actor:r.actor,proof:r.proof}),/fresh/);
 assert.deepEqual(f.p.verifyHistorical({actor:r.actor,proof:r.proof}),{subject});
});
test('issuer revocation disables fresh proof, replacement pin uses trusted operator config, history retained',()=>{
 const f=setup(),r=f.p.accept(f.pair(f.request())),replacement=key();f.advance(1);
 f.adapter.rotateIssuer(f.issuer.actor,replacement.actor);
 assert.throws(()=>f.p.verifyFresh({actor:r.actor,proof:r.proof}),/disabled/);
 assert.deepEqual(f.p.verifyHistorical({actor:r.actor,proof:r.proof}),{subject});
 const rotated=createPersonhoodPolicy({...f.config,issuerPin:replacement.actor});assert.equal(rotated.providers()[0].available,true);
 assert.throws(()=>rotated.verifyFresh({actor:r.actor,proof:r.proof}),/fresh/);
});
