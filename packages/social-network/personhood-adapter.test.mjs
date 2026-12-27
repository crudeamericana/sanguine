import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {hash,signEnvelope} from './core.mjs';
import {createPersonhoodAdapter} from './personhood-adapter.mjs';
function fixture(){
  let t=10000;
  const make=()=>{const {privateKey}=generateKeyPairSync('ed25519');const sign=(kind,payload)=>signEnvelope(privateKey,kind,payload);return{id:sign('identity.register',{type:'external-human'}).actor,sign}};
  const issuer=make(),next=make(),actor=make(),other=make(),rogue=make(),audience=hash('synthetic audience'),subject=hash('opaque subject');
  const config=[{issuer:issuer.id,from:0,until:null}];
  const adapter=createPersonhoodAdapter({audience,trustedIssuers:config,now:()=>t});
  const pair=(who=actor,by=issuer,subjectId=subject)=>{
    const c=adapter.challenge(who.id),consent=who.sign('personhood.consent',{challenge:c.challenge,audience:c.audience,expiresAt:c.expiresAt});
    const a={actor:who.id,challenge:c.challenge,audience:c.audience,subject:subjectId,expiresAt:c.expiresAt,consentId:hash(consent)};
    return {consent,attestation:by.sign('personhood.attestation',a)};
  };
  return{issuer,next,actor,other,rogue,audience,subject,config,adapter,pair,advance:n=>{t+=n},now:()=>t};
}
test('signed challenge and user consent produce opaque receipt, no public subject',()=>{
  const f=fixture(),p=f.pair(),r=f.adapter.accept(p);
  assert.equal(r.actor,f.actor.id);assert.equal(r.assurance,'synthetic-issuer-evidence');assert.ok(!JSON.stringify(r).includes(f.subject));
  assert.deepEqual(f.adapter.verifyFresh({actor:f.actor.id,proof:r.proof}),{subject:f.subject});
  assert.throws(()=>f.adapter.verifyPersonhood({actor:f.other.id,proof:r.proof}),/lookup/);
  assert.throws(()=>f.adapter.accept(p),/challenge/);
  assert.throws(()=>f.adapter.accept(f.pair(f.other,f.issuer,f.subject)),/duplicate/);
});
test('wrong issuer, wrong actor, wrong audience, mutated signature and missing consent rejected',()=>{
 const f=fixture(),p=f.pair();
 assert.throws(()=>f.adapter.accept({consent:p.consent,attestation:f.rogue.sign('personhood.attestation',p.attestation.payload)}),/issuer/);
 for(const change of [{actor:f.other.id},{audience:hash('wrong')},{consentId:hash('wrong')}])assert.throws(()=>f.adapter.accept({consent:p.consent,attestation:f.issuer.sign('personhood.attestation',{...p.attestation.payload,...change})}),/binding/);
 assert.throws(()=>f.adapter.accept({consent:p.consent,attestation:{...p.attestation,payload:{...p.attestation.payload,subject:hash('tamper')}}}),/signature/);
 assert.throws(()=>f.adapter.accept({attestation:p.attestation}));
 assert.doesNotThrow(()=>f.adapter.accept(p));
});
test('expiry fences fresh proof, historical replay remains deterministic and pending challenges die on reopen',()=>{
 const f=fixture(),p=f.pair(),accepted=f.adapter.accept(p),delayed=f.pair(f.other,f.issuer,hash('another'));
 const restarted=createPersonhoodAdapter({audience:f.audience,trustedIssuers:f.config,now:f.now,checkpoint:f.adapter.checkpoint()});
 assert.throws(()=>restarted.accept(delayed),/challenge/);
 f.advance(301000);
 assert.throws(()=>f.adapter.verifyFresh({actor:f.actor.id,proof:accepted.proof}),/fresh/);
 assert.throws(()=>f.adapter.accept(delayed),/expired/);
 assert.deepEqual(restarted.verifyPersonhood({actor:f.actor.id,proof:accepted.proof}),{subject:f.subject});
});
test('local issuer rotation rejects old fresh attestations but restores anchored historical proof',()=>{
 const f=fixture(),accepted=f.adapter.accept(f.pair());f.advance(1);f.adapter.rotateIssuer(f.issuer.id,f.next.id);
 assert.throws(()=>f.adapter.verifyFresh({actor:f.actor.id,proof:accepted.proof}),/fresh/);
 assert.throws(()=>f.adapter.accept(f.pair(f.other,f.issuer,hash('other'))),/issuer/);
 const next=f.adapter.accept(f.pair(f.other,f.next,hash('other')));
 const checkpoint=f.adapter.checkpoint(),trust=f.adapter.trustConfiguration();
 const restored=createPersonhoodAdapter({audience:f.audience,trustedIssuers:trust,now:f.now,checkpoint});
 assert.deepEqual(restored.verifyPersonhood({actor:f.actor.id,proof:accepted.proof}),{subject:f.subject});
 assert.deepEqual(restored.verifyFresh({actor:f.other.id,proof:next.proof}),{subject:hash('other')});
 assert.throws(()=>createPersonhoodAdapter({audience:f.audience,trustedIssuers:f.config,now:f.now,checkpoint}),/issuer/);
 f.advance(1);f.adapter.revokeIssuer(f.next.id);
 assert.throws(()=>f.adapter.verifyFresh({actor:f.other.id,proof:next.proof}),/fresh/);
});
