import {createHash,createPublicKey,sign,verify,randomBytes} from 'node:crypto';
const HEX64=/^[0-9a-f]{64}$/;
const HEX32=/^[0-9a-f]{32}$/;
const HEX128=/^[0-9a-f]{128}$/;
const KIND=/^[a-z][a-z0-9.-]{0,63}$/;
const DOMAIN=Buffer.from('paradise-social-envelope-v1\0');
const SPKI=Buffer.from('302a300506032b6570032100','hex');
export const MAX_RECORD_BYTES=64*1024;
export function canonical(value){
  let nodes=0,bytes=0;const parts=[];
  function emit(s){bytes+=Buffer.byteLength(s);if(bytes>MAX_RECORD_BYTES)throw Error('record bounds');parts.push(s)}
  function encode(v,depth){
    if(++nodes>8192||depth>24)throw Error('JSON bounds');
    if(v===null||typeof v==='boolean'){emit(JSON.stringify(v));return}
    if(typeof v==='string'){if(v.length>32768||/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(v))throw Error('string bounds');emit(JSON.stringify(v));return}
    if(typeof v==='number'){if(!Number.isSafeInteger(v)||Object.is(v,-0))throw Error('integer required');emit(String(v));return}
    if(Array.isArray(v)){if(v.length>2048||Reflect.ownKeys(v).length!==v.length+1)throw Error('array bounds');emit('[');for(let i=0;i<v.length;i++){const d=Object.getOwnPropertyDescriptor(v,String(i));if(!d||!Object.hasOwn(d,'value'))throw Error('array element');if(i)emit(',');encode(d.value,depth+1)}emit(']');return}
    if(typeof v!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw Error('plain JSON required');
    const keys=Object.keys(v).sort();if(keys.length>256||Reflect.ownKeys(v).length!==keys.length)throw Error('object bounds');
    emit('{');for(let i=0;i<keys.length;i++){const k=keys[i];if(k.length>128||['__proto__','constructor','prototype'].includes(k)||!Object.hasOwn(Object.getOwnPropertyDescriptor(v,k),'value'))throw Error('unsafe key');if(i)emit(',');emit(JSON.stringify(k));emit(':');encode(v[k],depth+1)}emit('}');
  }
  encode(value,0);return parts.join('');
}
export const hash=value=>createHash('sha256').update(canonical(value)).digest('hex');
export function actorId(publicKey){if(typeof publicKey!=='string'||!HEX64.test(publicKey))throw Error('key');return createHash('sha256').update(Buffer.from(publicKey,'hex')).digest('hex')}
function exact(o,keys){if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).length!==keys.length||!keys.every(k=>Object.hasOwn(o,k)))throw Error('unexpected fields')}
function body(e){return {version:e.version,actor:e.actor,publicKey:e.publicKey,kind:e.kind,payload:e.payload,nonce:e.nonce}}
function check(e){exact(e,['version','actor','publicKey','kind','payload','nonce','signature']);if(e.version!==1||typeof e.kind!=='string'||!KIND.test(e.kind)||typeof e.nonce!=='string'||!HEX32.test(e.nonce)||e.actor!==actorId(e.publicKey)||typeof e.signature!=='string'||!HEX128.test(e.signature))throw Error('invalid envelope');if(!e.payload||typeof e.payload!=='object'||Array.isArray(e.payload))throw Error('payload object required')}
function deepFreeze(v){if(v&&typeof v==='object'){Object.freeze(v);for(const x of Object.values(v))deepFreeze(x)}return v}
// Only this module's own recursively frozen JSON outputs are cache keys.
// Untrusted objects (even caller-frozen objects) always pass full canonicalization,
// schema validation and Ed25519 verification. Weak keys do not keep private data
// alive after its owning graph/vault releases it. No identity authority is cached.
const verifiedIds=new WeakMap();
export function verifyEnvelope(e){
 if(e&&typeof e==='object'&&verifiedIds.has(e))return e;
 const serialized=canonical(e),value=JSON.parse(serialized);check(value);
 const key=createPublicKey({key:Buffer.concat([SPKI,Buffer.from(value.publicKey,'hex')]),format:'der',type:'spki'});
 if(!verify(null,Buffer.concat([DOMAIN,Buffer.from(canonical(body(value)))]),key,Buffer.from(value.signature,'hex')))throw Error('signature rejected');
 deepFreeze(value);verifiedIds.set(value,createHash('sha256').update(serialized).digest('hex'));return value
}
export function signEnvelope(privateKey,kind,payload,nonce=randomBytes(16).toString('hex')){const key=createPublicKey(privateKey);if(key.asymmetricKeyType!=='ed25519')throw Error('Ed25519 required');const raw=key.export({format:'der',type:'spki'}).subarray(-32).toString('hex');const e={version:1,actor:actorId(raw),publicKey:raw,kind,payload:JSON.parse(canonical(payload)),nonce};return verifyEnvelope({...e,signature:sign(null,Buffer.concat([DOMAIN,Buffer.from(canonical(e))]),privateKey).toString('hex')})}
export function recordId(envelope){return verifiedIds.get(verifyEnvelope(envelope))}
