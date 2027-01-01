// Local signed collaboration and retention state. No transport, background seeding,
// E2EE, or public availability guarantee. Checkpoints are private authenticated-store data.
import { createHash } from 'node:crypto';
import { verifyEnvelope, recordId } from './core.mjs';
const HEX = /^[0-9a-f]{64}$/;
const DAY = 86400000;
export const COLLAB_LIMITS = Object.freeze({
  rooms: 64, roomsPerOwner: 8, members: 16, invitations: 32, messages: 128,
  textBytes: 2048, records: 8192, blocks: 256, claims: 128, claimsPerActor: 8,
  bytesPerClaim: 32768, bytesPerActor: 131072, bytesTotal: 1048576, ttlMs: 7 * DAY
});
const L = COLLAB_LIMITS;
const fail = () => { throw new Error('collaboration request denied'); };
function fields(p, keys) {
  if (!p || typeof p !== 'object' || Array.isArray(p) ||
      Object.keys(p).length !== keys.length || keys.some(k => !Object.hasOwn(p,k))) fail();
}
function validId(v) { if (typeof v !== 'string' || !HEX.test(v)) fail(); return v; }
function string(v,max) {
  if (typeof v !== 'string' || !v.trim() || Buffer.byteLength(v,'utf8') > max) fail();
  return v;
}
const digest = b => createHash('sha256').update(b).digest('hex');
const copy = o => structuredClone(o);
export function createCollaborationState({hasIdentity: identityLookup, publicRelease, now = Date.now, checkpoint: saved} = {}) {
  if (typeof identityLookup !== 'function' || typeof publicRelease !== 'function' ||
      typeof now !== 'function') fail();
  const rooms = new Map(), claims = new Map(), records = new Set(), nonces = new Set();
  const blocked = new Map();
  let sequence=0, watermark=0, historical=null, capture=null, replayAt=null;
  const events=[];
  const validTime=t=>{if(!Number.isSafeInteger(t)||t<0||t>Number.MAX_SAFE_INTEGER-L.ttlMs)fail();return t;};
  const time=()=>replayAt===null?(watermark=Math.max(validTime(now()),watermark)):replayAt;
  function hasIdentity(a){
    if(historical!==null)return historical.has(a);
    const ok=Boolean(identityLookup(a));
    if(ok&&capture)capture.add(a);
    return ok;
  }
  const expiry = (v,t) => {
    if (!Number.isSafeInteger(v) || v <= t || v > t+L.ttlMs) fail();
    return v;
  };
  const member = (r,a) => Boolean(r && r.members.has(a) && !r.closed);
  const isBlocked = (a,b) => blocked.get(a)?.has(b) || blocked.get(b)?.has(a);
  const dmBlocked = r => r.mode === 'dm' && [...r.members.keys()].some(a=>!hasIdentity(a)||[...r.members.keys()].some(b=>a!==b && isBlocked(a,b)));
  const active = (id,a) => {
    const r=rooms.get(validId(id));
    if (!member(r,a) || dmBlocked(r)) fail();
    return r;
  };
  const owner = (id,a) => { const r=active(id,a); if (r.owner!==a) fail(); return r; };
  const releaseMeta = (id) => {
    const m=publicRelease(id);
    if (!m || typeof m.digest !== 'string' || !HEX.test(m.digest) ||
        !Number.isSafeInteger(m.size) || m.size < 1 || m.size > L.bytesPerClaim) return null;
    // Authorization callback must return null for invisible, withdrawn or unauthorized releases.
    return {digest:m.digest,size:m.size};
  };
  const claimKey = (actor,release) => actor+':'+release;
  function fresh(c,t) {
    const m=releaseMeta(c.release);
    return c.expiresAt > t && Boolean(hasIdentity(c.actor)) &&
      m?.digest===c.digest && m.size===c.bytes.length;
  }
  function prune(t) {
    for (const [key,c] of claims) if (!fresh(c,t)) claims.delete(key);
  }
  function apply(input, options = {}) {
    capture=new Set();
    try{return admit(input,options);}finally{capture=null;}
  }
  function admit(input, options = {}) {
    const e = verifyEnvelope(input);
    const {actor,payload:p,kind,nonce} = e;
    if (!hasIdentity(actor)) fail();
    const id = recordId(e), n = actor+':'+nonce;
    if (records.has(id) || nonces.has(n) || records.size >= L.records || sequence>=Number.MAX_SAFE_INTEGER) fail();
    const t=time();
    // Prepare mutation only after all validation. Returned view never includes content from other rooms.
    let commit;
    switch(kind) {
      case 'room.create': {
        fields(p,['mode','title']);
        if (!['group','dm','project'].includes(p.mode)) fail();
        const title=string(p.title,120);
        if (rooms.size>=L.rooms || [...rooms.values()].filter(r=>r.owner===actor && !r.closed).length>=L.roomsPerOwner) fail();
        const r={id,owner:actor,mode:p.mode,title,members:new Map([[actor,{joined:sequence+1,notifications:true}]]),invitations:new Map(),messages:[],closed:false};
        commit=()=>rooms.set(id,r); break;
      }
      case 'room.invite': {
        fields(p,['room','target','expiresAt']);
        const r=owner(p.room,actor), target=validId(p.target), expiresAt=expiry(p.expiresAt,t);
        if (target===actor || !hasIdentity(target) || member(r,target) || isBlocked(actor,target) ||
            r.members.size >= (r.mode==='dm'?2:L.members)) fail();
        // Bound outstanding invitation history and replace expired invitations only on success.
        const live=[...r.invitations.values()].filter(v=>!v.used && v.expiresAt>t);
        if (live.length>=L.invitations || live.some(v=>v.target===target) ||
            (r.mode==='dm' && live.length!==0)) fail();
        commit=()=>{
          for(const [k,v] of r.invitations) if(v.used||v.expiresAt<=t) r.invitations.delete(k);
          r.invitations.set(id,{id,target,expiresAt});
        }; break;
      }
      case 'room.accept': {
        fields(p,['room','invitation']); const r=rooms.get(validId(p.room));
        const v=r?.invitations.get(validId(p.invitation));
        if (!r || r.closed || !hasIdentity(r.owner) || !v || v.used || v.target!==actor || v.expiresAt<=t ||
            member(r,actor) || isBlocked(r.owner,actor) ||
            r.members.size >= (r.mode==='dm'?2:L.members)) fail();
        commit=()=>{r.invitations.delete(v.id);r.members.set(actor,{joined:sequence+1,notifications:true});};break;
      }
      case 'room.message': {
        fields(p,['room','text']);const r=active(p.room,actor);
        if (r.mode==='dm' && r.members.size!==2) fail();
        const text=string(p.text,L.textBytes);
        if (r.messages.length>=L.messages) fail();
        commit=()=>r.messages.push({id,author:actor,text,seq:sequence+1,redacted:false});break;
      }
      case 'room.leave': {
        fields(p,['room']); const r=rooms.get(validId(p.room));
        if(!member(r,actor)||r.owner===actor) fail();
        commit=()=>r.members.delete(actor);break;
      }
      case 'room.revoke': {
        fields(p,['room','target']); const r=rooms.get(validId(p.room)),target=validId(p.target);
        // Owner can revoke even when DM is blocked. No new read is granted.
        if(!member(r,actor)||r.owner!==actor||target===actor||
          (!member(r,target)&&![...r.invitations.values()].some(v=>v.target===target))) fail();
        commit=()=>{r.members.delete(target);for(const [k,v] of r.invitations) if(v.target===target) r.invitations.delete(k);};break;
      }
      case 'room.close': {
        fields(p,['room']); const r=rooms.get(validId(p.room));
        if(!member(r,actor)||r.owner!==actor)fail();
        commit=()=>{r.closed=true;r.members.clear();r.invitations.clear();r.messages=[];};break;
      }
      case 'room.notify': {
        fields(p,['room','enabled']);const r=active(p.room,actor);
        if(typeof p.enabled!=='boolean')fail();
        commit=()=>{r.members.get(actor).notifications=p.enabled;};break;
      }
      case 'room.block': {
        fields(p,['target','enabled']);const target=validId(p.target);
        if(target===actor||!hasIdentity(target)||typeof p.enabled!=='boolean')fail();
        const previous=blocked.get(actor), total=[...blocked.values()].reduce((s,m)=>s+m.size,0);
        if(p.enabled && !previous?.has(target) && total>=L.blocks)fail();
        commit=()=>{
          if(p.enabled){ const set=previous||new Set(); set.add(target);blocked.set(actor,set); }
          else if(previous){ previous.delete(target);if(!previous.size)blocked.delete(actor); }
        };break;
      }
      case 'room.redact': {
        fields(p,['room','message']);const r=active(p.room,actor), m=r.messages.find(m=>m.id===validId(p.message));
        if(!m || m.redacted || (r.owner!==actor&&m.author!==actor))fail();
        commit=()=>{m.redacted=true;m.text='';};break;
      }
      case 'seed.opt-in': {
        fields(p,['release','digest','expiresAt','rightsConfirmed']);const release=validId(p.release);
        const hex=validId(p.digest),expiresAt=expiry(p.expiresAt,t),m=releaseMeta(release);
        if(p.rightsConfirmed!==true||!m||m.digest!==hex||!(options.bytes instanceof Uint8Array)||
          options.bytes.byteLength!==m.size||digest(options.bytes)!==hex)fail();
        const k=claimKey(actor,release), live=[...claims.entries()].filter(([,c])=>fresh(c,t));
        const other=live.filter(([key])=>key!==k).map(([,c])=>c);
        const mine=other.filter(c=>c.actor===actor);
        const sum=cs=>cs.reduce((s,c)=>s+c.bytes.length,0);
        if(other.length>=L.claims||mine.length>=L.claimsPerActor||
          sum(other)+m.size>L.bytesTotal||sum(mine)+m.size>L.bytesPerActor)fail();
        const bytes=Buffer.from(options.bytes), c={actor,release,digest:hex,bytes,expiresAt,checkedAt:t,record:id};
        commit=()=>{prune(t);claims.set(k,c);};break;
      }
      case 'seed.stop': {
        fields(p,['release','digest']);const release=validId(p.release),hex=validId(p.digest), k=claimKey(actor,release),c=claims.get(k);
        if(!c||c.digest!==hex)fail();
        commit=()=>claims.delete(k);break;
      }
      default:fail();
    }
    commit(); records.add(id); nonces.add(n);sequence++;
    watermark=Math.max(watermark,t);
    if(historical===null)events.push({envelope:e,admittedAt:t,identities:[...capture].sort(),seedSize:kind==='seed.opt-in'?options.bytes.byteLength:null});
    return Object.freeze({id});
  }
  function room(id,viewer) {
    if(typeof id!=='string'||!HEX.test(id)||!hasIdentity(viewer))return null;
    const r=rooms.get(id);
    if (!member(r,viewer)||dmBlocked(r)) return null;
    const m=r.members.get(viewer);
    // Membership episodes don't expose history from before joining/rejoining.
    return copy({id:r.id,mode:r.mode,title:r.title,owner:r.owner,notifications:m.notifications,
      members:[...r.members.keys()].filter(a=>hasIdentity(a)&&(a===viewer||!isBlocked(viewer,a))),
      messages:r.messages.filter(x=>x.seq>=m.joined&&!isBlocked(viewer,x.author)).map(x=>({
        id:x.id,author:x.author,text:x.redacted?'':x.text,redacted:x.redacted
      }))});
  }
  function list(viewer) {
    if(!hasIdentity(viewer))return [];
    return [...rooms.keys()].map(id=>room(id,viewer)).filter(Boolean);
  }
  function invitations(viewer) {
    if(!hasIdentity(viewer)) return [];
    const t=time(), rows=[];
    for(const r of rooms.values()) if(!r.closed&&hasIdentity(r.owner)&&!isBlocked(r.owner,viewer)) {
      for(const v of r.invitations.values()) if(v.target===viewer && !v.used && v.expiresAt>t)
        rows.push({room:r.id,invitation:v.id,owner:r.owner,mode:r.mode,title:r.title,expiresAt:v.expiresAt});
    }
    return copy(rows);
  }
  function availability(id,viewer) {
    if(typeof id!=='string'||!HEX.test(id)) return null;
    const t=time();prune(t);if(!releaseMeta(id))return null;
    const rows=[...claims.values()].filter(c=>c.release===id);
    // This is observed local verified byte retention only; never peer count/retrievability guarantee.
    return Object.freeze({release:id,localRetentions:rows.length,lastChecked:rows.length?Math.max(...rows.map(c=>c.checkedAt)):null,
      nextExpiry:rows.length?Math.min(...rows.map(c=>c.expiresAt)):null,scope:'local-only',
      retainedByViewer:Boolean(rows.some(c=>c.actor===viewer))});
  }
  // Owner's exact live expiry, never inferred from another actor's retention.
  function retainedUntil(id,viewer) {
    if(typeof id!=='string'||!HEX.test(id)||!hasIdentity(viewer))return null;
    const t=time();prune(t);if(!releaseMeta(id))return null;
    const c=claims.get(claimKey(viewer,id));return c&&digest(c.bytes)===c.digest?c.expiresAt:null;
  }
  function readRetained(id,viewer) {
    if(typeof id!=='string'||!HEX.test(id)||!hasIdentity(viewer))return null;
    const t=time();prune(t);if(!releaseMeta(id))return null;
    const c=claims.get(claimKey(viewer,id));
    return c&&digest(c.bytes)===c.digest?Buffer.from(c.bytes):null;
  }
  // Only the authenticated owner-store may supply this checkpoint. It is not a public
  // import or proof of historical identity verification. No historical seed bytes.
  // Read-only freshness summary: no replay, cloning or retained-byte encoding.
  function retentionIds(){
    const t=time();
    return [...claims.values()].filter(c=>fresh(c,t)).map(c=>c.record+':'+c.digest).sort();
  }
  function checkpoint(){
    const t=time();
    const retention=[...claims.values()].filter(c=>fresh(c,t)).map(c=>({id:c.record,digest:c.digest,bytes:c.bytes.toString('base64')}));
    return copy({version:1,watermark:t,events,retention});
  }
  function restore(s){
    fields(s,['version','watermark','events','retention']);
    if(s.version!==1||!Array.isArray(s.events)||s.events.length>L.records||
      !Array.isArray(s.retention)||s.retention.length>L.claims)fail();
    const horizon=validTime(s.watermark), latest=new Map();
    for(const v of s.events){
      fields(v,['envelope','admittedAt','identities','seedSize']);
      const e=verifyEnvelope(v.envelope),t=validTime(v.admittedAt);
      if(t<watermark||t>horizon||!Array.isArray(v.identities)||v.identities.length>256||
        new Set(v.identities).size!==v.identities.length||v.identities.some(a=>typeof a!=='string'||!HEX.test(a))||!v.identities.includes(e.actor))fail();
      const id=recordId(e),n=e.actor+':'+e.nonce;
      if(records.has(id)||nonces.has(n))fail();
      historical=new Set(v.identities);replayAt=t;
      try{
        if(e.kind==='seed.opt-in'||e.kind==='seed.stop'){
          const p=e.payload;
          fields(p,e.kind==='seed.opt-in'?['release','digest','expiresAt','rightsConfirmed']:['release','digest']);
          const release=validId(p.release),hex=validId(p.digest),k=claimKey(e.actor,release);
          if(e.kind==='seed.opt-in'){
            const expiresAt=expiry(p.expiresAt,t);
            if(p.rightsConfirmed!==true||!Number.isSafeInteger(v.seedSize)||v.seedSize<1||v.seedSize>L.bytesPerClaim)fail();
            latest.set(k,{actor:e.actor,release,digest:hex,expiresAt,checkedAt:t,record:id,size:v.seedSize});
          }else{
            if(v.seedSize!==null||latest.get(k)?.digest!==hex)fail();
            latest.delete(k);
          }
          records.add(id);nonces.add(n);sequence++;watermark=t;
        }else{
          if(v.seedSize!==null)fail();
          admit(e);
        }
      }finally{historical=null;replayAt=null;}
      events.push(copy(v));
    }
    watermark=horizon;
    const byId=new Map([...latest.values()].map(c=>[c.record,c])),seen=new Set(), totals=new Map();
    let totalBytes=0;
    for(const v of s.retention){
      fields(v,['id','digest','bytes']);const id=validId(v.id),c=byId.get(id);
      if(!c||seen.has(id)||v.digest!==c.digest||typeof v.bytes!=='string'||v.bytes.length>Math.ceil(L.bytesPerClaim/3)*4)fail();
      seen.add(id);
      const bytes=Buffer.from(v.bytes,'base64');
      if(bytes.toString('base64')!==v.bytes||bytes.length!==c.size||digest(bytes)!==c.digest)fail();
      totalBytes+=bytes.length;const a=totals.get(c.actor)||{count:0,bytes:0};a.count++;a.bytes+=bytes.length;totals.set(c.actor,a);
      if(totalBytes>L.bytesTotal||a.count>L.claimsPerActor||a.bytes>L.bytesPerActor)fail();
      const claim={...c,bytes};
      if(fresh(claim,time()))claims.set(claimKey(c.actor,c.release),claim);
    }
  }
  if(saved!==undefined)restore(saved);
  return Object.freeze({apply,room,rooms:list,invitations,availability,readRetained,retainedUntil,checkpoint,retentionIds});
}
