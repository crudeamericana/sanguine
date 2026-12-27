// Local synthetic identity ledger. All authority changes use verified envelopes.
// This is not a personhood service, external identity federation, or key custody.
import { hash, verifyEnvelope } from './core.mjs';

const TYPES = new Set(['paradise-human','paradise-primary-agent','external-human','external-agent']);
export const IDENTITY_SCOPES = Object.freeze(['post','publish','comment','follow','like','repost','room','seed']);
const SCOPES = new Set(IDENTITY_SCOPES);
const HEX64 = /^[0-9a-f]{64}$/;
const MAX_IDENTITIES = 1024;
const MAX_EVENTS = 16384;
const MAX_PENDING = 1024;
function requireThat(test, message) { if (!test) throw new Error(message); }
function id(value) { requireThat(typeof value === 'string' && HEX64.test(value), 'invalid identity reference'); return value; }
function exact(obj, keys) {
  requireThat(obj && typeof obj === 'object' && !Array.isArray(obj), 'invalid identity payload');
  const actual=Object.keys(obj).sort(), expected=[...keys].sort();
  requireThat(actual.length===expected.length&&actual.every((k,i)=>k===expected[i]), 'unexpected identity fields');
}
function scopes(value) {
  requireThat(Array.isArray(value) && value.length > 0 && value.length <= SCOPES.size && value.every(s => SCOPES.has(s)) &&
    new Set(value).size === value.length, 'invalid or duplicate scope');
  return [...value].sort();
}
function subset(a,b) { return a.every(s=>b.includes(s)); }

/**
 * verifyPersonhood is an explicitly configured, synchronous LOCAL fixture.
 * Input is a verified actor key fingerprint and opaque proof reference.
 * A trusted fixture can resolve it to a 64hex network-scoped subject commitment.
 * Never expose the commitment or proof in public views. No real verification.
 */
export function createIdentityState({verifyPersonhood} = {}) {
  requireThat(verifyPersonhood === undefined || typeof verifyPersonhood === 'function', 'invalid verifier');
  const actors = new Map(), subjects = new Map(), proofRefs = new Set();
  const links = new Map(), linkedAgents = new Map(), delegates = new Map();
  const pending = new Map(), seen = new Set(), events = [];
  const active = key => actors.has(key) && !actors.get(key).revoked;
  const actorFor = key => { requireThat(active(id(key)), 'unknown or revoked identity'); return actors.get(key); };
  const verifiedHuman = key => { const a=actorFor(key); requireThat(a.type==='paradise-human'&&a.subject, 'verified human evidence required'); return a; };
  const activeLink = primary => {
    const human = linkedAgents.get(primary), link = human && links.get(human);
    return link && active(human) && active(primary) && link.agent===primary ? link : null;
  };
  const activeDelegate = key => {
    const d=delegates.get(key), link=d && activeLink(d.primary);
    return d && link && active(key) && subset(d.scopes,link.scopes) ? d : null;
  };
  function view(key) {
    if (!actors.has(key)) return null;
    const a=actors.get(key), link=a.type==='paradise-human'?links.get(key):activeLink(key);
    const d=activeDelegate(key);
    return Object.freeze({
      id:key, type:a.type, publicKey:a.publicKey, active:!a.revoked,
      keyContinuity:!a.revoked?'verified-key':'revoked-key',
      assurance:(a.type==='paradise-human'&&a.subject&&a.disclose&&!a.revoked)?'synthetic-personhood-evidence':'key-only',
      linkedPrimary:link && active(link.human)&&active(link.agent)?link.agent:null,
      linkedHuman:link && active(link.human)&&active(link.agent)?link.human:null,
      delegatedUnder:d?d.primary:null,
      previousKey:a.previous||null, rotatedTo:a.rotatedTo||null
    });
  }
  function clearPending(predicate) { for (const [key, value] of pending) if(predicate(value)) pending.delete(key); }
  function unlink(human, agent) {
    links.delete(human); linkedAgents.delete(agent);
    for(const [k,d] of delegates) if(d.primary===agent) delegates.delete(k);
    clearPending(p => p.author===human || p.author===agent || p.agent===agent);
  }
  function addPending(key, entry) {
    requireThat(pending.size<MAX_PENDING,'pending identity requests full');
    requireThat(![...pending.values()].some(p=>p.type===entry.type&&p.author===entry.author&&p.agent===entry.agent),'duplicate pending request');
    pending.set(key,entry);
  }
  function apply(input) {
    const e=verifyEnvelope(input), p=e.payload, a=e.actor;
    const eventId=hash(e), nonceKey=a+':'+e.nonce;
    requireThat(!seen.has(nonceKey),'identity replay');
    requireThat(events.length<MAX_EVENTS,'identity event limit');
    switch(e.kind) {
      case 'identity.register': {
        exact(p,['type']); requireThat(TYPES.has(p.type),'unsupported identity type');
        requireThat(!actors.has(a),'identity already registered');
        requireThat(actors.size<MAX_IDENTITIES,'identity limit');
        actors.set(a,{type:p.type,publicKey:e.publicKey,subject:null,disclose:false,revoked:false,previous:null,rotatedTo:null}); break;
      }
      case 'identity.attest': {
        exact(p,['proof']); id(p.proof);
        const human=actorFor(a); requireThat(human.type==='paradise-human'&&!human.subject,'identity not eligible for attestation');
        requireThat(!proofRefs.has(p.proof),'proof already used');
        requireThat(typeof verifyPersonhood==='function','synthetic verifier unavailable');
        const result=verifyPersonhood(Object.freeze({actor:a,proof:p.proof}));
        exact(result,['subject']); const subject=id(result.subject);
        requireThat(!subjects.has(subject),'subject already represented');
        subjects.set(subject,a); proofRefs.add(p.proof); human.subject=subject; break;
      }
      case 'identity.disclose': {
        exact(p,['public']); requireThat(typeof p.public==='boolean','invalid disclosure choice');
        const human=verifiedHuman(a); human.disclose=p.public; break;
      }
      case 'identity.link.request': {
        exact(p,['agent','scopes']); verifiedHuman(a);
        const agent=actorFor(p.agent); const granted=scopes(p.scopes);
        requireThat(agent.type==='paradise-primary-agent'&&p.agent!==a,'invalid primary agent');
        requireThat(!links.has(a)&&!linkedAgents.has(p.agent),'primary link already exists');
        addPending(eventId,{type:'link',author:a,agent:p.agent,scopes:granted}); break;
      }
      case 'identity.link.accept': {
        exact(p,['request']); actorFor(a);
        const r=pending.get(id(p.request)); requireThat(r&&r.type==='link'&&r.agent===a,'no matching link consent');
        verifiedHuman(r.author);
        requireThat(actors.get(a).type==='paradise-primary-agent'&&!links.has(r.author)&&!linkedAgents.has(a),'primary link no longer available');
        links.set(r.author,{human:r.author,agent:a,scopes:[...r.scopes]});
        linkedAgents.set(a,r.author);
        clearPending(q=>q.type==='link'&&(q.author===r.author||q.agent===a)); break;
      }
      case 'identity.link.revoke': {
        exact(p,['human','agent']); actorFor(a); id(p.human); id(p.agent);
        const link=links.get(p.human);
        requireThat(link&&link.agent===p.agent&&(a===p.human||a===p.agent),'link revocation unauthorized');
        unlink(p.human,p.agent); break;
      }
      case 'identity.delegate.request': {
        exact(p,['agent','scopes']); actorFor(a); const target=actorFor(p.agent);
        const link=activeLink(a), requested=scopes(p.scopes);
        requireThat(link&&target.type==='external-agent'&&p.agent!==a,'invalid delegated agent');
        requireThat(subset(requested,link.scopes),'scope exceeds primary delegation');
        requireThat(!delegates.has(p.agent),'agent already delegated');
        addPending(eventId,{type:'delegate',author:a,agent:p.agent,scopes:requested}); break;
      }
      case 'identity.delegate.accept': {
        exact(p,['request']); actorFor(a);
        const r=pending.get(id(p.request)); requireThat(r&&r.type==='delegate'&&r.agent===a,'no matching delegated consent');
        const link=activeLink(r.author);
        requireThat(link&&actors.get(a).type==='external-agent'&&!delegates.has(a)&&subset(r.scopes,link.scopes),'delegation no longer available');
        delegates.set(a,{primary:r.author,scopes:[...r.scopes]});
        clearPending(q=>q.type==='delegate'&&q.agent===a); break;
      }
      case 'identity.delegate.revoke': {
        exact(p,['primary','agent']); actorFor(a); id(p.primary); id(p.agent);
        const d=delegates.get(p.agent), link=activeLink(p.primary);
        requireThat(d&&d.primary===p.primary&&(a===p.primary||a===p.agent||a===link?.human),'delegate revocation unauthorized');
        delegates.delete(p.agent); clearPending(q=>q.type==='delegate'&&q.agent===p.agent); break;
      }
      case 'identity.request.cancel': {
        exact(p,['request']); actorFor(a);
        const r=pending.get(id(p.request)); requireThat(r&&(r.author===a||r.agent===a),'request cancellation unauthorized');
        pending.delete(p.request); break;
      }
      case 'identity.rotate.request': {
        exact(p,['replacement']); const old=actorFor(a); const replacement=actorFor(p.replacement);
        requireThat(a!==p.replacement&&old.type===replacement.type&&!replacement.subject&&!replacement.previous&&
          !links.has(p.replacement)&&!linkedAgents.has(p.replacement)&&!delegates.has(p.replacement),'replacement identity not eligible');
        addPending(eventId,{type:'rotate',author:a,agent:p.replacement}); break;
      }
      case 'identity.rotate.accept': {
        exact(p,['request']); const replacement=actorFor(a);
        const r=pending.get(id(p.request)); requireThat(r&&r.type==='rotate'&&r.agent===a,'no matching rotation consent');
        const old=actorFor(r.author);
        requireThat(old.type===replacement.type&&!replacement.subject&&!replacement.previous&&
          !links.has(a)&&!linkedAgents.has(a)&&!delegates.has(a),'replacement no longer eligible');
        // Both keys approved. Never silently carry old agent or resource grants.
        const human=linkedAgents.get(r.author), link=links.get(r.author);
        if(human) unlink(human,r.author);
        if(link) unlink(r.author,link.agent);
        delegates.delete(r.author);
        clearPending(q=>[r.author,a].includes(q.author)||[r.author,a].includes(q.agent));
        if(old.subject) { replacement.subject=old.subject; subjects.set(old.subject,a); old.subject=null; }
        replacement.previous=r.author; old.rotatedTo=a; old.revoked=true;
        break;
      }
      case 'identity.revoke': {
        exact(p,[]); const actor=actorFor(a);
        const human=linkedAgents.get(a), link=links.get(a);
        if(human) unlink(human,a);
        if(link) unlink(a,link.agent);
        delegates.delete(a);
        clearPending(q=>q.author===a||q.agent===a);
        actor.revoked=true;
        // Preserve the subject reservation: revocation is not an identity reset.
        break;
      }
      default: throw new Error('unsupported identity event');
    }
    seen.add(nonceKey); events.push(e); return view(a);
  }
  // Optional principal is a permission context, never authority to impersonate
  // or sign for another key. Each actual social envelope retains its true actor.
  function authorize(key, scope, principal=key) {
    if(!SCOPES.has(scope)||!active(key)||!active(principal)) return false;
    const a=actors.get(key);
    if(principal===key) {
      if(a.type==='paradise-primary-agent') return Boolean(activeLink(key)?.scopes.includes(scope));
      return true;
    }
    const link=activeLink(key);
    if(link && principal===link.human) return link.scopes.includes(scope);
    const d=activeDelegate(key), inherited=d&&activeLink(d.primary);
    return Boolean(d && inherited && (principal===d.primary||principal===inherited.human) && d.scopes.includes(scope));
  }
  return Object.freeze({apply,view,has:active,authorize,
    // Private operator replay state. Do not expose on feed/public API.
    snapshot:()=>Object.freeze([...events])});
}
