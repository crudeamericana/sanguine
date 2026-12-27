// Provider-neutral admission policy. Existing signed synthetic adapter remains proof verifier.
import {hash,verifyEnvelope} from './core.mjs';
const H=/^[0-9a-f]{64}$/;
const ck=(v,m)=>{if(!v)throw Error(m)};
const hex=x=>typeof x==='string'&&H.test(x);
const names=Object.freeze(['synthetic-local','world-id','privado-id','human-passport']);
export function personhoodAudience(networkId){ck(hex(networkId),'network identifier required');return hash({domain:'paradise.personhood.audience.v1',networkId,scope:'one-primary-human'})}
export function createPersonhoodPolicy({mode='disabled',networkId,adapter,issuerPin,hasHuman}={}){
 ck(['disabled','synthetic','production'].includes(mode),'unsupported policy mode');
 const audience=personhoodAudience(networkId);
 ck(typeof hasHuman==='function','trusted identity eligibility required');
 if(mode==='synthetic'){
  ck(hex(issuerPin)&&adapter&&['challenge','accept','verifyFresh','verifyPersonhood','trustConfiguration','checkpoint'].every(k=>typeof adapter[k]==='function'),'exact synthetic adapter configuration required');
  const config=adapter.trustConfiguration();
  ck(Array.isArray(config)&&config.filter(x=>x.until===null).length===1&&config.some(x=>x.issuer===issuerPin&&x.until===null),'synthetic issuer pin mismatch');
  ck(adapter.checkpoint().audience===audience,'adapter audience mismatch');
 }else ck(adapter===undefined&&issuerPin===undefined,'production/disabled mode rejects synthetic verifier');
 function eligible(actor){ck(hex(actor)&&hasHuman(actor)===true,'eligible authenticated Paradise human required')}
 function enabled(provider){ck(mode==='synthetic'&&provider==='synthetic-local','provider unavailable pending approved production review')}
 function providers(){return names.map(id=>({id,available:mode==='synthetic'&&id==='synthetic-local',assurance:id==='synthetic-local'?'synthetic-only':'unreviewed',requiresOptIn:true}))}
 function request({actor,provider,consent}={}){
  enabled(provider); eligible(actor);ck(consent===true,'explicit provider opt-in required');
  ck(adapter.trustConfiguration().some(x=>x.issuer===issuerPin&&x.until===null),'issuer disabled');
  const c=adapter.challenge(actor);ck(c.audience===audience&&c.actor===actor,'adapter challenge mismatch');
  return Object.freeze({...c,provider,scope:'one-primary-human',assurance:'synthetic-only'});
 }
 function accept({provider,consent,attestation}={}){
  enabled(provider);
  const c=verifyEnvelope(consent),a=verifyEnvelope(attestation);eligible(c.actor);
  ck(c.kind==='personhood.consent'&&a.kind==='personhood.attestation'&&a.actor===issuerPin,'pinned issuer consent/proof required');
  ck(adapter.trustConfiguration().some(x=>x.issuer===issuerPin&&x.until===null),'issuer disabled');
  const r=adapter.accept({consent:c,attestation:a});
  return Object.freeze({actor:r.actor,proof:r.proof,expiresAt:r.expiresAt,assurance:'synthetic-only'});
 }
 function verifyFresh({actor,proof}={}){
  enabled('synthetic-local');eligible(actor);ck(hex(proof),'opaque proof required');
  ck(adapter.trustConfiguration().some(x=>x.issuer===issuerPin&&x.until===null),'issuer disabled');
  return adapter.verifyFresh({actor,proof});
 }
 // Historical replay only; never use this as the admission verifier for a fresh write.
 function verifyHistorical({actor,proof}={}){
  enabled('synthetic-local');ck(hex(actor)&&hex(proof),'opaque proof required');
  return adapter.verifyPersonhood({actor,proof});
 }
 return Object.freeze({providers,request,accept,verifyFresh,verifyHistorical,audience,mode});
}
