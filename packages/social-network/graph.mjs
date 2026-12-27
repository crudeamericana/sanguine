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
export function createSocialGraph({verifyPersonhood,now=Date.now}={}){
 if(typeof now!=='function')throw Error('trusted clock');
 // This is a bounded in-memory local fixture. No durable user records, public socket,
 // credential integration or peer replication. All public/private projections are scoped.
 let history=[],bytes=0;const seen=new Map();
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
 function submit(input,options){
  const e=verifyEnvelope(input),id=recordId(e),nonce=e.actor+':'+e.nonce,prev=seen.get(nonce);
  if(prev){if(prev.id!==id)throw Error('nonce conflict');return structuredClone(prev.result)}
  const length=Buffer.byteLength(canonical(e));
  if(seen.size>=MAX_EVENTS||bytes+length>MAX_BYTES)throw Error('local graph capacity');
  let result;
  if(e.kind.startsWith('room.')||e.kind.startsWith('seed.')){
   if(!state.identity.has(e.actor)||!state.identity.authorize(e.actor,scopeFor(e.kind)))throw Error('scope denied');
   result=collaboration.apply(e,options);
  }else{
   // Reconstruct a candidate graph, then dispatch exactly once. Publication and
   // its optional feed card are committed together or not at all.
   const candidate=build(history);
   result=candidate.dispatch(e);
   state=candidate;history.push(e);
  }
  // No raw envelopes, consent refs, room content or retained bytes in public views.
  const safeResult={id,kind:e.kind,accepted:true};
  if(e.kind==='publish.release')safeResult.releaseId=result.id;
  seen.set(nonce,{id,result:safeResult});bytes+=length;
  return structuredClone(safeResult);
 }
 function viewer(id){if(id!==null&&id!==undefined&&!state.identity.has(id))throw Error('unknown viewer');return id??null}
 return Object.freeze({submit,identity:id=>state.identity.view(id),
  feed:(id=null,opts)=>state.feed.feed(viewer(id),opts),post:(id,v=null)=>state.feed.post(id,viewer(v)),
  thread:(id,v=null,opts)=>state.feed.thread(id,viewer(v),opts),profile:(id,v=null)=>state.feed.profile(id,viewer(v)),
  repository:(id,v=null)=>state.publication.repository(id,viewer(v)),release:(id,v=null)=>state.publication.release(id,viewer(v)),
  preparePublish:(repo,draft,v)=>state.publication.preparePublish(repo,draft,viewer(v)),
  rooms:v=>collaboration.rooms(viewer(v)),room:(id,v)=>collaboration.room(id,viewer(v)),invitations:v=>collaboration.invitations(viewer(v)),
  availability:(id,v=null)=>collaboration.availability(id,viewer(v)),
  stats:()=>({accepted:seen.size,signedRecordBytes:bytes,localOnly:true,persistent:false})
 });
}
