import {canonical,hash,verifyEnvelope,recordId} from './core.mjs';
import {createIdentityState} from './identity.mjs';
import {createFeedState} from './feed.mjs';
import {createPublicationState} from './publication.mjs';
import {createCollaborationState} from './collaboration.mjs';

const MAX_EVENTS=768, MAX_BYTES=4*1024*1024;
const scopeFor=kind=>{
 if(kind.startsWith('repo.')||kind==='publish.release')return 'publish';
 if(kind.startsWith('room.'))return 'room';
 if(kind.startsWith('seed.'))return 'seed';
 return ({'feed.reply':'comment','feed.repost':'repost','feed.follow':'follow','feed.like':'like'})[kind]??'post';
};
export function createSocialGraph({verifyPersonhood,now=Date.now,journal=null}={}){
 if(typeof now!=='function')throw Error('trusted clock');
 // Bounded local fixture, optionally backed by a trusted synthetic signed-event journal.
 // No public socket, real credential integration or peer replication. Room/seed lifecycle remains ephemeral.
 let history=[],bytes=0;const seen=new Map();
 if(journal&&(!['read','append'].every(k=>typeof journal[k]==='function')))throw Error('trusted journal required');
 let pending=Promise.resolve();
 function build(records){
  const identity=createIdentityState({verifyPersonhood});
  const publication=createPublicationState({hasIdentity:id=>identity.has(id)});
  const publicRelease=id=>{const r=publication.publicRelease(id);return r&&r.share===true?{id:r.id,author:r.actor,projectId:r.repo,title:r.title,description:r.description,version:r.version,visibility:'public',share:true}:null};
  const feed=createFeedState({hasIdentity:id=>identity.has(id),publicRelease,publicProject:id=>publication.publicProject?.(id)??null});
  function dispatch(e){
   if(e.kind.startsWith('identity.'))return identity.apply(e);
   if(!identity.has(e.actor)||!identity.authorize(e.actor,scopeFor(e.kind)))throw Error('scope denied');
   if(e.kind.startsWith('feed.'))return feed.apply(e);
   if(e.kind.startsWith('repo.')||e.kind==='publish.release'){
    const r=publication.apply(e);
    if(e.kind==='publish.release'&&r.share===true)feed.addPublished(r.id);
    return r;
   }
   throw Error('unknown event');
  }
  for(const e of records)dispatch(e);
  return {identity,publication,feed,dispatch};
 }
 let state=build(history);
 const collaboration=createCollaborationState({hasIdentity:id=>state.identity.has(id),publicRelease:id=>state.publication.publicRelease(id),now});
 function prepare(input,options){
  const e=verifyEnvelope(input),id=recordId(e),nonce=e.actor+':'+e.nonce,prev=seen.get(nonce);
  if(prev){if(prev.id!==id)throw Error('nonce conflict');return {duplicate:true,result:structuredClone(prev.result)}}
  const length=Buffer.byteLength(canonical(e));
  if(seen.size>=MAX_EVENTS||bytes+length>MAX_BYTES)throw Error('local graph capacity');
  let result,candidate,persistable=true;
  if(e.kind.startsWith('room.')||e.kind.startsWith('seed.')){
   if(!state.identity.has(e.actor)||!state.identity.authorize(e.actor,scopeFor(e.kind)))throw Error('scope denied');
   // Room membership/retained bytes are intentionally ephemeral in durable mode until lifecycle replay is defined.
   result=collaboration.apply(e,options);persistable=false;
  }else{
   candidate=build(history);result=candidate.dispatch(e);
  }
  const safeResult={id,kind:e.kind,accepted:true};
  if(e.kind==='publish.release')safeResult.releaseId=result.id;
  return {e,persistable,result:safeResult,commit(){
    if(candidate){state=candidate;history.push(e)}
    seen.set(nonce,{id,result:safeResult});bytes+=length;
    return structuredClone(safeResult)
  }};
 }
 function syncSubmit(input,options){const p=prepare(input,options);return p.duplicate?p.result:p.commit()}
 if(journal){for(const e of journal.read()){if(e.kind.startsWith('room.')||e.kind.startsWith('seed.'))throw Error('unsupported durable private lifecycle');syncSubmit(e)}}
 function submit(input,options){
  if(!journal)return syncSubmit(input,options);
  // Serialize candidate preparation through durability confirmation. Reject uncertain persistent writes;
  // journal itself fails closed. No visible publication until exact event is durably committed.
  const work=pending.then(async()=>{const p=prepare(input,options);if(p.duplicate)return p.result;if(p.persistable)await journal.append(p.e);return p.commit()});
  pending=work.catch(()=>{});return work;
 }
 function publicDisclosure({owner,releaseId,postIds,approved}){
  if(approved!==true||!state.identity.has(owner)||!Array.isArray(postIds)||postIds.length>8||new Set(postIds).size!==postIds.length)throw Error('explicit bounded public disclosure required');
  const card=state.publication.publicRelease(releaseId),detail=state.publication.release(releaseId,null);
  if(!card||!detail||card.actor!==owner||card.share!==true||card.visibility!=='public')throw Error('public shared own release required');
  const proof=history.find(e=>e.kind==='publish.release'&&e.actor===owner&&recordId(e)===releaseId);
  if(!proof||proof.payload.visibility!=='public'||proof.payload.share!==true)throw Error('signed public release proof unavailable');
  const posts=postIds.map(id=>{const e=history.find(e=>e.kind==='feed.post'&&e.actor===owner&&recordId(e)===id),visible=state.feed.post(id,null);if(!e||!visible||visible.author!==owner||visible.type!=='text')throw Error('selected own public post unavailable');return e});
  return structuredClone({card,composer:detail.evidence,bundle:detail.bundle,proof,posts});
 }
 function viewer(id){if(id!==null&&id!==undefined&&!state.identity.has(id))throw Error('unknown viewer');return id??null}
 return Object.freeze({submit,publicDisclosure,identity:id=>state.identity.view(id),
  feed:(id=null,opts)=>state.feed.feed(viewer(id),opts),post:(id,v=null)=>state.feed.post(id,viewer(v)),
  thread:(id,v=null,opts)=>state.feed.thread(id,viewer(v),opts),relations:id=>state.feed.relations(viewer(id)),profile:(id,v=null)=>state.feed.profile(id,viewer(v)),
  repository:(id,v=null)=>state.publication.repository(id,viewer(v)),release:(id,v=null)=>state.publication.release(id,viewer(v)),
  preparePublish:(repo,draft,v)=>state.publication.preparePublish(repo,draft,viewer(v)),
  rooms:v=>collaboration.rooms(viewer(v)),room:(id,v)=>collaboration.room(id,viewer(v)),invitations:v=>collaboration.invitations(viewer(v)),
  availability:(id,v=null)=>collaboration.availability(id,viewer(v)),
  flush:()=>pending,stats:()=>({accepted:seen.size,signedRecordBytes:bytes,localOnly:true,persistent:Boolean(journal)})
 });
}
