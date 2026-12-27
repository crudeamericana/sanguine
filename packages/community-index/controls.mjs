// Local-first community operation boundary. Caller is trusted native host, not widget JavaScript.
import {randomBytes} from 'node:crypto';
import {canonical,inspectPackage,sha256} from '../app-framework/protocol.mjs';
import {inspectPublication,installPublication,exportPublication,forkDeclaration,remixDeclaration} from './publication.mjs';
const MAX=2*1024*1024, MAX_CHAIN=8;
const check=(ok,message)=>{if(!ok)throw Error(message)};
const shape=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
function parse(raw){
 check(typeof raw==='string'||Buffer.isBuffer(raw)||raw instanceof Uint8Array,'bounded bundle bytes required');
 const b=Buffer.from(raw);check(b.length>0&&b.length<=MAX,'bundle byte limit');
 const s=new TextDecoder('utf-8',{fatal:true}).decode(b),v=JSON.parse(s);
 check(s===canonical(v)||s===canonical(v)+'\n','noncanonical bundle');return v
}
function chainOf(raw){
 const v=parse(raw);check(shape(v,['format','chain'])&&v.format==='paradise.community.bundle.v1'&&Array.isArray(v.chain)&&v.chain.length>0&&v.chain.length<=MAX_CHAIN,'invalid bundle');
 let parent=null;const seen=new Set(),ids=new Set();
 const inspected=v.chain.map(env=>{
  const p=inspectPublication(env);check(!seen.has(p.publicationDigest)&&!ids.has(p.package.manifest.id),'duplicate lineage');
  seen.add(p.publicationDigest);ids.add(p.package.manifest.id);
  check(p.body.parent===(parent?.publicationDigest??null),'missing or mismatched parent');
  if(parent)check(p.package.manifest.source.kind==='declarative'&&p.body.license===parent.body.license&&p.body.licenseTextSha256===parent.body.licenseTextSha256&&p.body.attribution===parent.body.attribution,'fork must preserve inherited attribution and license');
  if(parent)check(p.package.resources.every(r=>parent.package.resources.includes(r)),'fork may not add capabilities');
  parent=p;return p
 });
 return {bundle:v,chain:inspected,leaf:inspected.at(-1),digest:sha256(Buffer.from(canonical(v)))}
}
export function inspectBundle(raw){
 const p=chainOf(raw);
 return {digest:p.digest,publication:p.leaf.publicationDigest,manifest:p.leaf.package.manifest,resources:[...p.leaf.package.resources],author:p.leaf.body.author,attribution:p.leaf.body.attribution,licenseText:p.bundle.chain.at(-1).licenseText,lineage:p.chain.map(a=>({publication:a.publicationDigest,manifest:a.package.digest,author:a.body.author,id:a.package.manifest.id,version:a.package.manifest.version,license:a.body.license,licenseTextSha256:a.body.licenseTextSha256,attribution:a.body.attribution}))}
}
const serialize=chain=>{const raw=canonical({format:'paradise.community.bundle.v1',chain})+'\n';chainOf(raw);return raw};
export function createCommunityControls(store,{signingIdentity}={}){
 check(store&&typeof store.install==='function'&&typeof store.rollback==='function','trusted app store required');
 let pending,pendingRemix;
 function inspect(raw){pending=undefined;pendingRemix=undefined;const p=chainOf(raw),review=inspectBundle(raw);
  const ticket=randomBytes(16).toString('hex');pending={p,ticket};
  return {...review,ticket}}
 function approve(m){const current=pending;pending=undefined;pendingRemix=undefined;
  check(current&&m?.approved===true&&m.licenseReviewed===true&&m.ticket===current.ticket&&m.digest===current.p.digest,'fresh exact publication review required');
  const p=current.p.leaf.package;
  check(canonical(m.resources)===canonical(p.resources),'exact resources required');
  return current.p
 }
 return Object.freeze({
  inspect,
  cancel(){pending=undefined;pendingRemix=undefined},
  install(m){const p=approve(m);return installPublication(store,p.bundle.chain.at(-1),{approval:{digest:p.leaf.package.digest,resources:p.leaf.package.resources},licenseReviewed:true})},
  rollback(m){const p=approve(m),pkg=p.leaf.package;return store.rollback(pkg.manifest.id,pkg.manifest.version,{digest:pkg.digest,resources:pkg.resources})},
  fork(m){const p=approve(m),env=p.bundle.chain.at(-1);
   check(p.chain.length<MAX_CHAIN,'lineage limit');
   return {draft:forkDeclaration(env,{id:m.id,version:m.version,title:m.title,approved:true}),parentBundle:serialize(p.bundle.chain)}
  },
  // First consent reviews the parent; second consent, if signing, reviews the actual child.
  remix(m){const parent=approve(m),env=parent.bundle.chain.at(-1);
   check(parent.chain.length<MAX_CHAIN,'lineage limit');
   check(!parent.chain.some(p=>p.package.manifest.id===m.id),'duplicate lineage ID');
   const draft=remixDeclaration(env,{id:m.id,version:m.version,title:m.title,edits:m.edits,approved:true});
   const p=inspectPackage(draft.bytes),parentBundle=serialize(parent.bundle.chain),ticket=randomBytes(16).toString('hex');
   const author=signingIdentity?.author??null;
   // Store immutable canonical bytes, not mutable objects returned to the caller.
   pendingRemix={parent,canonicalBytes:canonical(p.bytes),digest:p.digest,resources:canonical(p.resources),ticket,author};
   return {draft,parentBundle,review:{ticket,digest:p.digest,resources:[...p.resources],manifest:p.manifest,blocks:p.widget.blocks,licenseText:draft.licenseText,attribution:draft.attribution,parent:draft.parent,lineage:inspectBundle(parentBundle).lineage,canSign:!!signingIdentity,signingAuthor:author}};
  },
  publishRemix(bytes,m){const current=pendingRemix;pending=undefined;pendingRemix=undefined;
   check(signingIdentity&&current&&current.author===signingIdentity.author&&m?.approved===true&&m.licenseReviewed===true&&m.ticket===current.ticket&&m.digest===current.digest,'fresh exact remix review and trusted signing identity required');
   const p=inspectPackage(bytes),parent=current.parent,env=parent.bundle.chain.at(-1);
   check(canonical(p.bytes)===current.canonicalBytes&&p.digest===current.digest&&canonical(p.resources)===current.resources&&canonical(m.resources)===current.resources,'remix content or resources differ from review');
   const signed=exportPublication(p.bytes,{author:signingIdentity.author,privateKey:signingIdentity.privateKey,parent:parent.leaf.publicationDigest,licenseText:env.licenseText,attribution:env.body.attribution,approval:{digest:p.digest,resources:p.resources},licenseReviewed:true});
   return serialize([...parent.bundle.chain,signed])
  },
  publishRoot(bytes,m){pending=undefined;pendingRemix=undefined;check(signingIdentity&&m?.approved===true&&m.licenseReviewed===true,'explicit local signing consent required');
   const p=inspectPackage(bytes);check(m.digest===p.digest&&canonical(m.resources)===canonical(p.resources),'exact package review required');
   check(m.licenseTextSha256===sha256(Buffer.from(m.licenseText)),'exact license review required');
   const env=exportPublication(bytes,{author:signingIdentity.author,privateKey:signingIdentity.privateKey,licenseText:m.licenseText,attribution:m.attribution,approval:{digest:p.digest,resources:p.resources},licenseReviewed:true});
   return serialize([env])
  },
  publishFork(bytes,m){pendingRemix=undefined;check(signingIdentity,'trusted signing identity required');const parent=approve(m);
   check(parent.chain.length<MAX_CHAIN,'lineage limit');
   const p=inspectPackage(bytes),env=parent.bundle.chain.at(-1);
   check(m.forkDigest===p.digest&&canonical(m.forkResources)===canonical(p.resources),'exact fork package review required');
   const expected=forkDeclaration(env,{id:p.manifest.id,version:p.manifest.version,title:p.manifest.title,approved:true});
   check(canonical(expected.bytes)===canonical(p.bytes),'fork draft mismatch');
   const signed=exportPublication(bytes,{author:signingIdentity.author,privateKey:signingIdentity.privateKey,parent:parent.leaf.publicationDigest,licenseText:env.licenseText,attribution:env.body.attribution,approval:{digest:p.digest,resources:p.resources},licenseReviewed:true});
   return serialize([...parent.bundle.chain,signed])
  }
 })
}
