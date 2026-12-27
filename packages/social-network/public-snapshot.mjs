// An explicit offline disclosure, not a transport or federation authority.
import {createPublicKey,createHash} from 'node:crypto';
import {actorId,canonical,hash,recordId,signEnvelope,verifyEnvelope} from './core.mjs';
import {inspectBundle} from '../community-index/controls.mjs';
import {inspectPackage} from '../app-framework/protocol.mjs';
const HEX=/^[a-f0-9]{64}$/,MAX=64,POSTS=8;
const fail=(ok,message)=>{if(!ok)throw Error(message)};
const exact=(o,keys)=>fail(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k)),'unexpected public fields');
const sha=b=>createHash('sha256').update(b).digest('hex');
const clone=x=>structuredClone(x);
function checkSnapshot(raw){
 const envelope=verifyEnvelope(raw);fail(envelope.kind==='public.snapshot','public snapshot required');const {actor,payload:p}=envelope;
 exact(p,['card','composer','bundle','proof','posts','rightsConfirmed']);fail(p.rightsConfirmed===true,'explicit rights consent required');
 const {card,composer,bundle}=p;
 exact(card,['id','actor','repo','title','description','version','artifact','digest','size','visibility','share']);
 exact(composer,['repo','draft','actor','reviewer','title','repositoryName','repositoryDescription','description','version','appId','publication','bundleDigest','manifestDigest','source','artifact','license','licenseTextSha256','attribution','parent','root','lineage','resources','toolchain','preview','visibility','share']);
 const proof=verifyEnvelope(p.proof);exact(proof.payload,['repo','draft','review','approvalDigest','visibility','share']);
 fail(card.visibility==='public'&&card.share===true&&composer.visibility==='public'&&composer.share===true&&proof.kind==='publish.release'&&proof.payload.visibility==='public'&&proof.payload.share===true,'only explicitly published shared releases');
 fail(actor===card.actor&&actor===composer.actor&&actor===proof.actor&&composer.reviewer!==actor&&HEX.test(composer.reviewer)&&HEX.test(proof.payload.review),'release author and reviewer reference mismatch');
 fail(recordId(proof)===card.id&&proof.payload.repo===card.repo&&composer.repo===card.repo&&proof.payload.draft===composer.draft&&proof.payload.approvalDigest===hash({domain:'paradise.social.publish-review.v1',composer}),'signed release composer mismatch');
 fail(card.title===composer.title&&card.description===composer.description&&card.version===composer.version&&card.artifact===composer.publication,'release card differs');
 fail(typeof bundle==='string'&&Buffer.byteLength(bundle)===card.size&&card.digest===sha(Buffer.from(bundle)),'exact artifact bytes required');
 const b=inspectBundle(bundle),leaf=JSON.parse(bundle).chain.at(-1),pkg=inspectPackage(leaf.package);
 fail(actorId(b.author)===actor&&b.publication===card.artifact&&b.digest===composer.bundleDigest&&pkg.digest===composer.manifestDigest&&pkg.manifest.id===composer.appId&&pkg.manifest.title===card.title&&pkg.manifest.version===card.version&&pkg.manifest.source.sha256===composer.source&&pkg.manifest.artifact.sha256===composer.artifact,'artifact evidence mismatch');
 fail(pkg.manifest.license===composer.license&&sha(Buffer.from(b.licenseText))===composer.licenseTextSha256&&b.attribution===composer.attribution&&canonical(b.lineage)===canonical(composer.lineage)&&canonical(b.resources)===canonical(composer.resources)&&canonical(pkg.widget.blocks)===canonical(composer.preview),'license, preview or lineage mismatch');
 fail(Array.isArray(p.posts)&&p.posts.length<=POSTS,'post bound');
 const ids=new Set(),posts=[];
 for(const x of p.posts){const e=verifyEnvelope(x);exact(e.payload,['text']);const id=recordId(e);fail(e.actor===actor&&e.kind==='feed.post'&&typeof e.payload.text==='string'&&e.payload.text.trim().length>0&&e.payload.text.length<=768&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(e.payload.text)&&!ids.has(id),'selected public text proof invalid');ids.add(id);posts.push({id,actor,text:e.payload.text})}
 const view={release:clone(card),composer:clone(composer),posts,verification:{authorSignature:true,exactReleaseComposer:true,artifactLineage:true,independentReview:'referenced-not-independently-disclosed',availability:'offline-copy-only',personhood:'not-verified',execution:'not-approved'}};
 return {envelope,view};
}
export function exportPublicSnapshot({graph,privateKey,releaseId,postIds=[],approved,rightsConfirmed}){
 fail(approved===true&&rightsConfirmed===true,'explicit author disclosure and rights consent required');
 const raw=createPublicKey(privateKey).export({format:'der',type:'spki'}).subarray(-32).toString('hex'),owner=actorId(raw);
 const data=graph.publicDisclosure({owner,releaseId,postIds,approved});
 const e=signEnvelope(privateKey,'public.snapshot',{...data,rightsConfirmed:true});checkSnapshot(e);return e;
}
export function createPublicSnapshotIndex(){
 const snapshots=new Map(),nonces=new Map(),releases=new Map(),posts=new Map();let bytes=0;
 function receive(raw){
  const {envelope:e,view}=checkSnapshot(raw),id=recordId(e),nonce=e.actor+':'+e.nonce;
  if(snapshots.has(id))return {id,duplicate:true};
  fail(!nonces.has(nonce),'snapshot nonce conflict');
  const size=Buffer.byteLength(canonical(e));fail(snapshots.size<MAX&&bytes+size<=2*1024*1024,'offline snapshot quota');
  const prior=releases.get(view.release.id);fail(!prior||hash(prior.view.release)===hash(view.release)&&hash(prior.view.composer)===hash(view.composer),'immutable release conflict');
  for(const p of view.posts){const old=posts.get(p.id);fail(!old||hash(old)===hash(p),'immutable public post conflict')}
  snapshots.set(id,e);nonces.set(nonce,id);bytes+=size;
  releases.set(view.release.id,{view:clone(view),bundle:e.payload.bundle});
  for(const p of view.posts)posts.set(p.id,clone(p));
  return {id,duplicate:false};
 }
 return Object.freeze({receive,release:id=>releases.has(id)?clone(releases.get(id).view):null,posts:()=>[...posts.values()].map(clone),counts:()=>({snapshots:snapshots.size,releases:releases.size,posts:posts.size,scope:'offline-only'})});
}
