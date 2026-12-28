// Portable release descriptor, from a trusted scoped graph. Nothing is executed or retained.
import {actorId,hash,canonical as socialCanonical} from './core.mjs';
import {inspectPackage,sha256} from '../app-framework/protocol.mjs';
import {inspectBundle} from '../community-index/controls.mjs';
const H=/^[a-f0-9]{64}$/, MAX=32768;
const ok=(v,m)=>{if(!v)throw Error(m)};
const id=x=>typeof x==='string'&&H.test(x);
const exact=(x,ks)=>ok(x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k)),'invalid descriptor request');
const same=(x,y)=>socialCanonical(x)===socialCanonical(y);
export function createArtifactDescriptor({getRelease}={}){
 ok(typeof getRelease==='function','trusted scoped release resolver required');
 function resolve(releaseId,viewer){
  ok(id(releaseId)&&(viewer===undefined||id(viewer)),'invalid release or viewer');
  const r=getRelease(releaseId,viewer);
  ok(r&&r.id===releaseId&&id(r.actor)&&id(r.repo)&&['public','private'].includes(r.visibility),'release unavailable');
  const c=r.evidence,rev=r.review;
  // Defense in depth; the resolver must also enforce active identity and moderation.
  ok(r.visibility==='public'||(id(viewer)&&(viewer===r.actor||viewer===c?.reviewer)),'release unavailable');
  ok(typeof r.bundle==='string'&&Buffer.byteLength(r.bundle)>0&&Buffer.byteLength(r.bundle)<=MAX,'bundle byte limit');
  const digest=sha256(Buffer.from(r.bundle)),size=Buffer.byteLength(r.bundle), b=inspectBundle(r.bundle);
  ok(r.digest===digest&&r.size===size,'release byte identity mismatch');
  const pkg=inspectPackage(JSON.parse(r.bundle).chain.at(-1).package),leaf=b.lineage.at(-1);
  ok(r.actor===actorId(b.author)&&r.artifact===b.publication&&r.version===b.manifest.version&&r.title===b.manifest.title&&pkg.digest===leaf.manifest,'signed artifact mismatch');
  ok(c&&rev&&id(c.draft)&&id(c.reviewer)&&id(rev.id)&&c.reviewer!==r.actor&&rev.actor===c.reviewer&&rev.draft===c.draft&&rev.approvalDigest===r.approvalDigest&&r.approvalDigest===hash({domain:'paradise.social.publish-review.v1',composer:c}),'exact graph review evidence required');
  ok(c.repo===r.repo&&c.actor===r.actor&&c.title===r.title&&c.version===r.version&&c.description===r.description&&c.visibility===r.visibility&&c.share===r.share&&(!c.share||c.visibility==='public')&&typeof c.share==='boolean','release review scope mismatch');
  ok(c.appId===b.manifest.id&&c.publication===b.publication&&c.bundleDigest===b.digest&&c.manifestDigest===pkg.digest&&c.source===b.manifest.source.sha256&&c.artifact===b.manifest.artifact.sha256&&c.license===b.manifest.license&&c.licenseTextSha256===leaf.licenseTextSha256&&c.attribution===b.attribution&&c.root===b.lineage[0].publication&&c.parent===(b.lineage.at(-2)?.publication??null)&&c.toolchain===b.manifest.toolchain&&same(c.lineage,b.lineage)&&same(c.resources,b.resources)&&same(c.preview,pkg.widget.blocks),'graph artifact evidence mismatch');
  const preview=pkg.widget.blocks.map(block=>block.type==='text'?{type:'text',text:block.text}:{type:'held',label:block.label});
  return {bundle:r.bundle,descriptor:{format:'paradise.artifact-descriptor.v1',releaseId,repository:r.repo,author:r.actor,title:r.title,version:r.version,visibility:r.visibility,publication:b.publication,digest,size,bundleDigest:b.digest,manifestDigest:pkg.digest,sourceDigest:c.source,artifactDigest:c.artifact,license:b.manifest.license,licenseText:b.licenseText,licenseTextSha256:leaf.licenseTextSha256,attribution:b.attribution,lineage:b.lineage,toolchain:c.toolchain,resources:b.resources,preview,review:{kind:'scoped-graph-review',id:rev.id,reviewer:rev.actor,approvalDigest:r.approvalDigest},proof:'signed-bundle-and-trusted-graph-review',download:{requiresApproval:true},seed:{requiresSeparateApproval:true,eligible:r.visibility==='public'},executable:false}};
 }
 return Object.freeze({
  describe(input){exact(input,['releaseId','viewer']);return structuredClone(resolve(input.releaseId,input.viewer).descriptor)},
  download(input){exact(input,['releaseId','viewer','digest','approved','licenseReviewed']);ok(input.approved===true&&input.licenseReviewed===true&&id(input.digest),'explicit exact download and license consent required');
   const {bundle,descriptor}=resolve(input.releaseId,input.viewer);ok(descriptor.digest===input.digest,'release changed since review');
   return {releaseId:descriptor.releaseId,digest:descriptor.digest,size:descriptor.size,mediaType:'application/json',bytes:Buffer.from(bundle),retained:false,installed:false,executed:false};
  }
 });
}
