// Local, signed repository/release state. Feed admission belongs to the trusted composition host.
// A signed artifact is evidence of bytes/key continuity, never an automatic grant to execute.
import { canonical, hash, verifyEnvelope, recordId } from './core.mjs';
import { inspectBundle } from '../community-index/controls.mjs';
import { sha256 } from '../app-framework/protocol.mjs';
const H=/^[a-f0-9]{64}$/, VERSION_CAP=64, DRAFT_CAP=64, MAX_EVENTS=2048, MAX_REPOS=128, MAX_BUNDLE=32768;
const check=(ok,message)=>{if(!ok)throw Error(message)};
const exact=(x,keys)=>check(x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k)),'unexpected publication fields');
const id=(x)=>check(typeof x==='string'&&H.test(x),'invalid record ID');
const literal=(x,max)=>check(typeof x==='string'&&x.trim().length>0&&Buffer.byteLength(x)<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(x),'invalid literal text');
const scope=(visibility,share)=>check(['public','private'].includes(visibility)&&typeof share==='boolean'&&(!share||visibility==='public'),'invalid publication visibility/share');
const clone=(x)=>structuredClone(x);
export function createPublicationState({hasIdentity}={}){
 check(typeof hasIdentity==='function','trusted identity lookup required');
 const repos=new Map(), drafts=new Map(), reviews=new Map(), releases=new Map(), publicArtifacts=new Map(), events=new Map(), nonces=new Map();
 const known=(a)=>typeof a==='string'&&H.test(a)&&hasIdentity(a)===true;
 const canDraft=(d,v)=>known(v)&&(v===d.owner||v===d.reviewer);
 function findRepo(repo){id(repo);const r=repos.get(repo);check(r,'unknown repository');return r}
 function findDraft(repo,draft){id(draft);const d=drafts.get(draft);check(d?.repo===repo,'unknown draft');return d}
 function card(r){return clone(r.card)}
 function preparePublish(repo,draft,viewer){
  const r=repos.get(repo), d=drafts.get(draft);
  if(!r||!d||d.repo!==repo||!canDraft(d,viewer))return null;
  const reviewed=reviews.has(d.review??'')&&known(d.reviewer), eligible=r.latest===draft&&!d.released;
  return clone({...d.composer,bundle:d.bundle,approvalDigest:d.approvalDigest,eligible,reviewed,readyToPublish:eligible&&reviewed&&known(d.owner)});
 }
 function apply(raw){
  const e=verifyEnvelope(raw), {actor,kind,payload:p,nonce}=e;
  check(known(actor),'active signed actor required');
  const event=recordId(e), nonceKey=actor+':'+nonce;
  if(events.has(event))return clone(events.get(event));
  check(!nonces.has(nonceKey),'record nonce replay');
  check(events.size<MAX_EVENTS,'publication record limit');
  let result;
  switch(kind){
   case 'repo.create': {
    exact(p,['name','description']);literal(p.name,128);literal(p.description,2048);
    check(repos.size<MAX_REPOS,'repository limit');
    const r={id:event,owner:actor,name:p.name,description:p.description,drafts:[],releases:[],latest:null,binding:null};
    repos.set(event,r);result={id:event,repo:event,actor,kind};break;
   }
   case 'repo.draft': {
    exact(p,['repo','bundle','description','reviewer','visibility','share']);
    const r=findRepo(p.repo);check(r.owner===actor,'repository owner required');
    literal(p.description,2048);id(p.reviewer);check(known(p.reviewer)&&p.reviewer!==actor,'independent known reviewer required');
    scope(p.visibility,p.share);
    check(r.drafts.length<DRAFT_CAP&&typeof p.bundle==='string'&&Buffer.byteLength(p.bundle)<=MAX_BUNDLE,'draft/bundle limit');
    const b=inspectBundle(p.bundle), m=b.manifest;
    check(b.author===e.publicKey,'artifact leaf must use repository owner key');
    // A fork can refer only to previously public, exact signed ancestors in this graph.
    // Imported/unavailable lineage stays held until rights and visibility can be established.
    const lineage=b.lineage, ancestors=lineage.slice(0,-1);
    for(const a of ancestors)check(publicArtifacts.has(a.publication),'ancestor not publicly released');
    const binding={app:m.id,license:m.license,licenseTextSha256:lineage.at(-1).licenseTextSha256,attribution:b.attribution,ancestors:ancestors.map(a=>a.publication)};
    if(r.binding)check(canonical(r.binding)===canonical(binding),'repository lineage/license binding mismatch');
    check(!r.releases.some(x=>releases.get(x).card.version===m.version),'immutable version already released');
    const signed=JSON.parse(p.bundle).chain.at(-1), blocks=JSON.parse(signed.package.artifact).blocks;
    const composer={repo:r.id,draft:event,actor,reviewer:p.reviewer,title:m.title,repositoryName:r.name,repositoryDescription:r.description,description:p.description,version:m.version,appId:m.id,publication:b.publication,bundleDigest:b.digest,manifestDigest:lineage.at(-1).manifest,source:m.source.sha256,artifact:m.artifact.sha256,license:m.license,licenseTextSha256:binding.licenseTextSha256,attribution:b.attribution,parent:ancestors.at(-1)?.publication??null,root:ancestors[0]?.publication??b.publication,lineage,resources:b.resources,toolchain:m.toolchain,preview:blocks,visibility:p.visibility,share:p.share};
    const approvalDigest=hash({domain:'paradise.social.publish-review.v1',composer});
    const d={id:event,repo:r.id,owner:actor,reviewer:p.reviewer,composer,approvalDigest,bundle:p.bundle,review:null,released:null};
    r.binding=binding;r.latest=event;r.drafts.push(event);drafts.set(event,d);
    result={id:event,repo:r.id,actor,kind,approvalDigest};break;
   }
   case 'repo.review': {
    exact(p,['repo','draft','approvalDigest','approve']);
    const r=findRepo(p.repo), d=findDraft(r.id,p.draft);
    check(r.latest===d.id&&!d.released&&!d.review,'draft is no longer awaiting review');
    check(actor===d.reviewer&&actor!==r.owner&&known(r.owner),'designated independent reviewer required');
    check(p.approve===true&&p.approvalDigest===d.approvalDigest,'exact approval required');
    d.review=event;reviews.set(event,{id:event,draft:d.id,actor,approvalDigest:d.approvalDigest});
    result={id:event,repo:r.id,draft:d.id,actor,kind};break;
   }
   case 'publish.release': {
    exact(p,['repo','draft','review','approvalDigest','visibility','share']);
    scope(p.visibility,p.share);
    const r=findRepo(p.repo), d=findDraft(r.id,p.draft);
    check(r.owner===actor&&r.latest===d.id&&!d.released,'reviewed current draft and owner required');
    const review=reviews.get(p.review);
    check(d.review===p.review&&review?.draft===d.id&&review.approvalDigest===d.approvalDigest&&known(review.actor),'independent active review required');
    check(p.approvalDigest===d.approvalDigest&&p.visibility===d.composer.visibility&&p.share===d.composer.share,'release differs from reviewed composer');
    check(r.releases.length<VERSION_CAP&&!r.releases.some(x=>releases.get(x).card.version===d.composer.version),'immutable version limit/duplicate');
    const c=d.composer;
    check(!publicArtifacts.has(c.publication),'artifact already publicly released');
    const releaseCard={id:event,actor,repo:r.id,title:c.title,description:c.description,version:c.version,artifact:c.publication,digest:sha256(Buffer.from(d.bundle)),size:Buffer.byteLength(d.bundle),visibility:c.visibility,share:c.share};
    const value={card:releaseCard,composer:clone(c),bundle:d.bundle,review:clone(review),approvalDigest:d.approvalDigest};
    // All validation is complete before any release mutation. Trusted host commits its feed projection atomically.
    releases.set(event,value);d.released=event;r.releases.push(event);
    if(c.visibility==='public')publicArtifacts.set(c.publication,event);
    result=card(value);break;
   }
   default:throw Error('unsupported publication record');
  }
  nonces.set(nonceKey,event);events.set(event,clone(result));return clone(result);
 }
 function release(releaseId,viewer){
  const r=releases.get(releaseId);if(!r)return null;
  const c=r.composer;if(c.visibility!=='public'&&(!known(viewer)||(viewer!==c.actor&&viewer!==c.reviewer)))return null;
  return clone({ ...r.card, evidence:r.composer,review:r.review,approvalDigest:r.approvalDigest,bundle:r.bundle });
 }
 function publicRelease(releaseId){const r=releases.get(releaseId);return r?.card.visibility==='public'?card(r):null}
 function repository(repoId,viewer){
  const r=repos.get(repoId);if(!r)return null;
  const ownerView=known(viewer)&&viewer===r.owner;
  const visibleReleases=r.releases.map(x=>releases.get(x)).filter(x=>x.card.visibility==='public'||ownerView||known(viewer)&&viewer===x.composer.reviewer).map(card);
  const visibleDrafts=r.drafts.map(x=>drafts.get(x)).filter(d=>canDraft(d,viewer)).map(d=>preparePublish(r.id,d.id,viewer));
  if(!ownerView&&!visibleReleases.length&&!visibleDrafts.length)return null;
  return clone({id:r.id,owner:r.owner,name:r.name,description:r.description,releases:visibleReleases,drafts:visibleDrafts});
 }
 function publicProject(repoId){return repository(repoId,undefined)}
 return Object.freeze({apply,preparePublish,release,publicRelease,repository,publicProject});
}
