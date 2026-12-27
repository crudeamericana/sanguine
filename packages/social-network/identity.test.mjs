import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {hash, signEnvelope} from './core.mjs';
import {createIdentityState, IDENTITY_SCOPES} from './identity.mjs';

function setup() {
  const proofTable=new Map();
  const verifier=({actor,proof})=>{
    const entry=proofTable.get(proof);
    if(!entry||entry.actor!==actor) throw Error('fixture proof rejected');
    return {subject:entry.subject};
  };
  const state=createIdentityState({verifyPersonhood:verifier});
  const key = type => {
    const {privateKey}=generateKeyPairSync('ed25519');
    const registered=signEnvelope(privateKey,'identity.register',{type});
    state.apply(registered);
    return {id:registered.actor, sign:(kind,payload,nonce)=>signEnvelope(privateKey,kind,payload,nonce)};
  };
  const apply = (k,kind,payload,nonce) => {
    const e=k.sign(kind,payload,nonce); state.apply(e); return hash(e);
  };
  const attest=(k,subject,proof=hash({fixture:k.id,subject}))=>{
    proofTable.set(proof,{actor:k.id,subject}); apply(k,'identity.attest',{proof}); return proof;
  };
  const link=(human,agent,scopes)=>{
    const request=apply(human,'identity.link.request',{agent:agent.id,scopes});
    apply(agent,'identity.link.accept',{request}); return request;
  };
  return {state,key,apply,attest,link,verifier,proofTable};
}
test('four routes remain distinct; client choice alone cannot create assurance',()=>{
  const {state,key,apply,attest}=setup();
  const human=key('paradise-human'), primary=key('paradise-primary-agent');
  const web=key('external-human'), independent=key('external-agent');
  for(const k of [human,primary,web,independent]) {
    assert.equal(state.view(k.id).assurance,'key-only');
    assert.equal(state.view(k.id).keyContinuity,'verified-key');
    assert.equal(state.view(k.id).linkedHuman,null);
  }
  for(const s of IDENTITY_SCOPES) {
    assert.equal(state.authorize(primary.id,s),false);
    assert.equal(state.authorize(human.id,s),true);
    assert.equal(state.authorize(web.id,s),true);
    assert.equal(state.authorize(independent.id,s),true);
  }
  assert.throws(()=>apply(web,'identity.attest',{proof:hash('web')}),/eligible/);
  assert.throws(()=>apply(human,'identity.link.request',{agent:primary.id,scopes:['post']}),/verified human/);
  const subject=hash('private synthetic commitment'), proof=attest(human,subject);
  const publicView=JSON.stringify(state.view(human.id));
  assert.ok(!publicView.includes(proof)&&!publicView.includes(subject));
  assert.equal(state.view(human.id).assurance,'key-only');
  apply(human,'identity.disclose',{public:true});
  assert.equal(state.view(human.id).assurance,'synthetic-personhood-evidence');
  assert.ok(!JSON.stringify(state.view(human.id)).includes(subject));
  apply(human,'identity.disclose',{public:false});
  assert.equal(state.view(human.id).assurance,'key-only');
  assert.equal(state.view(primary.id).assurance,'key-only');
});
test('attestation requires configured trusted fixture, exact actor and unique subject',()=>{
  const {state,key,apply,attest,proofTable}=setup();
  const a=key('paradise-human'), b=key('paradise-human');
  const subject=hash('person1'), proof=attest(a,subject);
  assert.throws(()=>apply(b,'identity.attest',{proof}),/already used/);
  const otherProof=hash('different proof for same person');
  proofTable.set(otherProof,{actor:b.id,subject});
  assert.throws(()=>apply(b,'identity.attest',{proof:otherProof}),/subject already represented/);
  const wrongProof=hash('wrong actor');
  proofTable.set(wrongProof,{actor:a.id,subject:hash('person2')});
  assert.throws(()=>apply(b,'identity.attest',{proof:wrongProof}),/fixture proof rejected/);
  assert.equal(state.view(b.id).assurance,'key-only');
  const noVerifier=createIdentityState();
  noVerifier.apply(b.sign('identity.register',{type:'paradise-human'}));
  assert.throws(()=>noVerifier.apply(b.sign('identity.attest',{proof:otherProof})),/verifier unavailable/);
});
test('mutual link consent, one primary per independently proven subject and exact scope',()=>{
  const {state,key,apply,attest,link}=setup();
  const human=key('paradise-human'), human2=key('paradise-human');
  const primary=key('paradise-primary-agent'), primary2=key('paradise-primary-agent');
  const web=key('external-agent');
  attest(human,hash('h1')); attest(human2,hash('h2'));
  assert.throws(()=>apply(human,'identity.link.request',{agent:primary.id,scopes:['everything']}),/invalid/);
  assert.throws(()=>apply(human,'identity.link.request',{agent:web.id,scopes:['post']}),/invalid primary/);
  const req=apply(human,'identity.link.request',{agent:primary.id,scopes:['post','publish']});
  assert.equal(state.view(primary.id).linkedHuman,null);
  assert.throws(()=>apply(primary2,'identity.link.accept',{request:req}),/no matching/);
  assert.throws(()=>apply(human,'identity.link.accept',{request:req}),/no matching/);
  const competing=apply(human2,'identity.link.request',{agent:primary.id,scopes:['like']});
  apply(primary,'identity.link.accept',{request:req});
  assert.throws(()=>apply(primary,'identity.link.accept',{request:competing}),/no matching/);
  assert.equal(state.view(primary.id).linkedHuman,human.id);
  assert.equal(state.view(human.id).linkedPrimary,primary.id);
  assert.equal(state.authorize(primary.id,'publish'),true);
  assert.equal(state.authorize(primary.id,'publish',human.id),true);
  assert.equal(state.authorize(primary.id,'like'),false);
  assert.throws(()=>link(human,primary2,['post']),/already exists/);
  assert.throws(()=>link(human2,primary,['post']),/already exists/);
  assert.throws(()=>apply(web,'identity.link.revoke',{human:human.id,agent:primary.id}),/unauthorized/);
  apply(primary,'identity.link.revoke',{human:human.id,agent:primary.id});
  assert.equal(state.authorize(primary.id,'post'),false);
  link(human,primary2,['like']);
  assert.equal(state.view(human.id).linkedPrimary,primary2.id);
});
test('subagent consent narrows scopes and revocation removes dependent grants',()=>{
  const {state,key,apply,attest,link}=setup();
  const human=key('paradise-human'), primary=key('paradise-primary-agent');
  const child=key('external-agent'), outsider=key('external-agent');
  attest(human,hash('person')); link(human,primary,['post','comment']);
  assert.throws(()=>apply(primary,'identity.delegate.request',{agent:child.id,scopes:['publish']}),/exceeds/);
  const req=apply(primary,'identity.delegate.request',{agent:child.id,scopes:['comment']});
  assert.throws(()=>apply(outsider,'identity.delegate.accept',{request:req}),/no matching/);
  assert.equal(state.authorize(child.id,'comment',human.id),false);
  apply(child,'identity.delegate.accept',{request:req});
  assert.equal(state.view(child.id).delegatedUnder,primary.id);
  assert.equal(state.authorize(child.id,'comment',primary.id),true);
  assert.equal(state.authorize(child.id,'comment',human.id),true);
  assert.equal(state.authorize(child.id,'publish',human.id),false);
  assert.equal(state.authorize(child.id,'publish'),true); // as own independent key, not the human
  apply(human,'identity.delegate.revoke',{primary:primary.id,agent:child.id});
  assert.equal(state.authorize(child.id,'comment',human.id),false);
  const req2=apply(primary,'identity.delegate.request',{agent:child.id,scopes:['post']});
  apply(child,'identity.delegate.accept',{request:req2});
  apply(human,'identity.link.revoke',{human:human.id,agent:primary.id});
  assert.equal(state.authorize(primary.id,'post'),false);
  assert.equal(state.authorize(child.id,'post',human.id),false);
  assert.equal(state.view(child.id).delegatedUnder,null);
});
test('rotation requires old and new keys; continuity moves only once with grants revoked',()=>{
  const {state,key,apply,attest,link,proofTable}=setup();
  const old=key('paradise-human'), replacement=key('paradise-human'), unrelated=key('paradise-human');
  const agent=key('paradise-primary-agent'); const subject=hash('subject');
  attest(old,subject); link(old,agent,['comment']);
  const req=apply(old,'identity.rotate.request',{replacement:replacement.id});
  assert.throws(()=>apply(unrelated,'identity.rotate.accept',{request:req}),/no matching/);
  assert.equal(state.has(old.id),true);
  apply(replacement,'identity.rotate.accept',{request:req});
  assert.equal(state.has(old.id),false);
  assert.equal(state.view(old.id).rotatedTo,replacement.id);
  assert.equal(state.view(replacement.id).previousKey,old.id);
  assert.equal(state.view(replacement.id).assurance,'key-only');
  apply(replacement,'identity.disclose',{public:true});
  assert.equal(state.view(replacement.id).assurance,'synthetic-personhood-evidence');
  assert.equal(state.view(replacement.id).linkedPrimary,null);
  assert.equal(state.authorize(agent.id,'comment'),false);
  assert.throws(()=>apply(old,'identity.link.request',{agent:agent.id,scopes:['post']}),/revoked/);
  const anotherProof=hash('duplicate subject, after rotation');
  proofTable.set(anotherProof,{actor:unrelated.id,subject});
  assert.throws(()=>apply(unrelated,'identity.attest',{proof:anotherProof}),/subject already represented/);
  apply(replacement,'identity.revoke',{});
  assert.equal(state.has(replacement.id),false);
  assert.throws(()=>apply(unrelated,'identity.attest',{proof:anotherProof}),/subject already represented/);
});
test('invalid envelopes, nonce replay and unexpected fields do not mutate state',()=>{
  const {state,key,apply,attest}=setup();
  const human=key('paradise-human'), primary=key('paradise-primary-agent');
  attest(human,hash('person')); const oldCount=state.snapshot().length;
  const bad=human.sign('identity.link.request',{agent:primary.id,scopes:['post']});
  const tamper={...bad,payload:{agent:primary.id,scopes:['publish']}};
  assert.throws(()=>state.apply(tamper),/signature rejected/);
  assert.throws(()=>apply(human,'identity.revoke',{'':true}),/unexpected/);
  assert.throws(()=>apply(human,'identity.link.request',{agent:primary.id,scopes:['post','post']}),/duplicate scope/);
  assert.equal(state.snapshot().length,oldCount);
  const nonce='a'.repeat(32), req=human.sign('identity.link.request',{agent:primary.id,scopes:['post']},nonce);
  state.apply(req);
  assert.throws(()=>state.apply(req),/replay/);
  assert.throws(()=>apply(human,'identity.revoke',{},nonce),/replay/);
  apply(human,'identity.request.cancel',{request:hash(req)});
  assert.throws(()=>apply(primary,'identity.link.accept',{request:hash(req)}),/no matching/);
  assert.equal(state.has(human.id),true);
});
test('private ordered replay reconstructs exact sanitized public state',()=>{
  const {state,key,apply,attest,link,verifier}=setup();
  const human=key('paradise-human'), primary=key('paradise-primary-agent'), child=key('external-agent');
  attest(human,hash('subject')); link(human,primary,['post']);
  const r=apply(primary,'identity.delegate.request',{agent:child.id,scopes:['post']});
  apply(child,'identity.delegate.accept',{request:r});
  const snapshot=state.snapshot();
  assert.ok(Object.isFrozen(snapshot));
  assert.ok(Object.isFrozen(snapshot[0].payload));
  const restored=createIdentityState({verifyPersonhood:verifier});
  for(const e of snapshot) restored.apply(e);
  for(const k of [human,primary,child]) assert.deepEqual(restored.view(k.id), state.view(k.id));
  assert.equal(restored.authorize(child.id,'post',human.id),true);
});
