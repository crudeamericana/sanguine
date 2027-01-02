import {canonical,hash,verifyEnvelope,recordId} from './core.mjs';
import {createIdentityState} from './identity.mjs';
import {createFeedState} from './feed.mjs';
import {createPublicationState} from './publication.mjs';
import {createCollaborationState} from './collaboration.mjs';
import {createAchievementState} from './achievements.mjs';
import {createCosmetics} from './cosmetics.mjs';
import {createLivingProfiles} from './living-profile.mjs';
import {createRecapState} from './recap.mjs';
import {validateCreationDescriptor} from './creation-artifact.mjs';
import {inspectBoardProof,isBoardRemixSource,signedArrangementHistory} from './board-transfer.mjs';
import {admittedCapsule,capsuleNodes} from './creation-capsule.mjs';
const H=/^[0-9a-f]{64}$/;
const fields=(o,k)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));

const MAX_EVENTS=768, MAX_BYTES=4*1024*1024;
const scopeFor=kind=>{
 if(kind.startsWith('repo.')||(kind==='publish.release'||kind==='publish.creation'||kind==='creation.admit'||kind==='creation.board-admit'))return 'publish';
 if(kind.startsWith('room.'))return 'room';
 if(kind.startsWith('seed.'))return 'seed';
 return ({'feed.reply':'comment','feed.repost':'repost','feed.follow':'follow','feed.like':'like'})[kind]??'post';
};
export function createSocialGraph({verifyPersonhood,verifyFreshPersonhood,now=Date.now,journal=null,privateState=null}={}){
 if(typeof now!=='function')throw Error('trusted clock');
 // Bounded local fixture, optionally backed by a trusted synthetic signed-event journal.
 // No public socket, real credential integration or peer replication. Room/seed lifecycle remains ephemeral.
 let history=[],bytes=0;const seen=new Map(),receipts=[];
 if(privateState&&journal)throw Error('choose one private persistence adapter');
 if(privateState&&!['read','replace'].every(k=>typeof privateState[k]==='function'))throw Error('trusted private state required');
 const restored=privateState?privateState.read():null;let recognition=restored?.recognition??{evidence:[],display:[],cosmetics:null,recapLog:[]};
 function recognitionFor(data){const a=createAchievementState();for(const e of data.evidence)a.record(e);for(const id of data.display)a.setDisplay(id,true);const c=createCosmetics({getEntitlements:id=>a.earned(id)});if(data.cosmetics)c.restore(data.cosmetics);const recap=createRecapState();for(const x of data.recapLog??[]){if(x.kind==='prefs')recap.preferences(x.actor,x.prefs);else if(x.kind==='evidence')recap.record(x.evidence);else if(x.kind==='dismiss'){recap.recap(x.actor);recap.dismiss(x.actor,x.cursor)}else if(x.kind==='challenge')recap.selectChallenge(x.actor,x.challenge);else if(x.kind==='cancel')recap.cancelChallenge(x.actor);else throw Error('unknown recap record')}return {a,c,recap}}
 let awards=recognitionFor(recognition);
 function recapPrefs(d,actor){return [...(d.recapLog??[])].reverse().find(x=>x.kind==='prefs'&&x.actor===actor)?.prefs??{enabled:false,paused:false,calendar:false}}
 function recognize(data,evidence){const d=structuredClone(data);const a=recognitionFor(d).a;a.record(evidence);if(!d.evidence.some(e=>e.eventId===evidence.eventId)){d.evidence.push(evidence);const pref=recapPrefs(d,evidence.actor);d.recapLog??=[];if(pref.enabled&&!pref.paused&&d.recapLog.length<1024){const kind=({'first-publish':'publish','first-install':'independent-install','first-reviewed-fork':'reviewed-fork','first-retention':'voluntary-retention','first-collaboration':'collaboration'})[evidence.kind];d.recapLog.push({kind:'evidence',evidence:{...evidence,kind,day:new Date(now()).toISOString().slice(0,10)}})}}return d}
 const evidence=(kind,actor,independentActor,id)=>({kind,actor,independentActor,eventId:hash({domain:'paradise.local-qualifying-event.v1',kind,id}),scope:'local-synthetic',verified:true});
 if(journal&&(!['read','append'].every(k=>typeof journal[k]==='function')))throw Error('trusted journal required');
 let pending=Promise.resolve();
 function build(records){
  const identity=createIdentityState({verifyPersonhood});
  const publication=createPublicationState({hasIdentity:id=>identity.has(id)});
  const publicRelease=id=>{const r=publication.publicRelease(id);return r&&r.share===true?{id:r.id,author:r.actor,projectId:r.repo,title:r.title,description:r.description,version:r.version,visibility:'public',share:true}:null};
  const creations=new Map(),profileMedia=new Map(),admissions=new Map(),boardAdmissions=new Map();
  const publicCreation=id=>{const c=creations.get(id);if(!c||!identity.has(c.actor))return null;const {title,description,version,kind,digest,size,license,previous}=c.descriptor;return {id,actor:c.actor,title,description,version,kind,digest,size,license,previous,visibility:'public',postType:c.postType}};
  const feed=createFeedState({hasIdentity:id=>identity.has(id),publicRelease,publicProject:id=>publication.publicProject?.(id)??null,publicCreation});
  function admittedParent(id,actor,viewer=actor){
   if(creations.has(id))return null; // a known but hidden parent must never fall back
   const cap=admissions.get(actor+':'+id);
   if(!cap)return null;
   for(const n of capsuleNodes(cap)){const cid=recordId(n.proof);if(creations.has(cid)&&!creationView(cid,viewer))throw Error('known signed ancestor unavailable')}
   return cap;
  }
  function previewAdmission(actor,capsule){
   const cap=admittedCapsule(capsule);
   if(creations.has(cap.creationId))throw Error('known local parent; use its existing visible route');
   if(admissions.has(actor+':'+cap.creationId)||admissions.size>=32)throw Error('parent already admitted or admission quota');
   for(const n of capsuleNodes(cap)){const cid=recordId(n.proof);if(creations.has(cid)&&!creationView(cid,actor))throw Error('known signed ancestor unavailable')}
   return cap;
  }
  function boardSourceVisibility(cap,actor){
   for(const stage of signedArrangementHistory(cap))if(creations.has(stage.creationId)&&!creationView(stage.creationId,actor))throw Error('known signed arrangement unavailable');
   for(const root of cap.rootCapsules)for(const n of capsuleNodes(root)){const cid=recordId(n.proof);if(creations.has(cid)&&!creationView(cid,actor))throw Error('known signed creator unavailable')}
  }
  function previewBoardAdmission(actor,capsule){
   const cap=inspectBoardProof(Buffer.from(canonical(capsule)+'\n'));
   if(!isBoardRemixSource(cap))throw Error('bounded signed arrangement source required');
   boardSourceVisibility(cap,actor);
   if(boardAdmissions.has(actor+':'+cap.creationId)||boardAdmissions.size>=16)throw Error('signed board source already admitted or quota');
   return cap;
  }
  function admittedBoard(id,actor,viewer=actor){const cap=boardAdmissions.get(actor+':'+id);if(!cap)return null;boardSourceVisibility(cap,actor);if(viewer!==actor)boardSourceVisibility(cap,viewer);return cap}
  function creationInput(actor,p){
   if(!fields(p,['postType','descriptor'])||!['publish','photo','video'].includes(p.postType))throw Error('invalid creation');
   const d=validateCreationDescriptor(p.descriptor);if(d.kind==='board'&&(p.postType!=='publish'||[...creations.values()].some(c=>c.actor===actor&&c.descriptor.kind==='board'&&c.descriptor.digest===d.digest)))throw Error('board Publish required or exact arrangement already published');if(p.postType==='photo'&&d.kind!=='image'||p.postType==='video'&&d.kind!=='video')throw Error('media mismatch');
   if(d.kind==='board'&&d.previous!==null){const cap=admittedBoard(d.previous,actor);if(!cap||cap.digest!==d.preview.sourceDigest||cap.creationId!==d.preview.sourceCreationId||cap.descriptor.digest===d.digest)throw Error('explicit exact signed board source admission required')}
   else if(d.previous!==null){
    const parent=creations.get(d.previous);
    if(parent){if(parent.descriptor.kind==='board'||!feed.profile(parent.actor,actor)||parent.descriptor.license!==d.license||parent.actor===actor&&parent.descriptor.version===d.version)throw Error('prior creation unavailable or version unchanged')}
    else{
     const cap=admittedParent(d.previous,actor);
     if(!cap||p.postType!=='publish'||d.kind!=='layout'||d.preview.kind!=='layout'||d.preview.widgetTitle===null||cap.descriptor.license!==d.license||cap.publisher===actor&&cap.descriptor.version===d.version||cap.descriptor.digest===d.digest||cap.ancestry?.some(x=>x.artifactDigest===d.digest))throw Error('admitted parent missing or unsupported child');
    }
   }
   return {postType:p.postType,descriptor:d}
  }
  function creationView(id,viewer){const c=creations.get(id);return c&&feed.post(hash({domain:'paradise.feed.creation.v1',creationId:id}),viewer)?{...publicCreation(id),descriptor:structuredClone(c.descriptor)}:null}
  const living=createLivingProfiles({hasIdentity:id=>identity.has(id)});
  function profilePreview(actor,payload){if(payload.origin&&!living.view(actor,actor)?.origin&&!feed.profile(payload.origin.actor,actor))throw Error('remix source unavailable');return living.preview(actor,payload)}
  function dispatch(e){
   if(e.kind.startsWith('identity.'))return identity.apply(e);
   if(!identity.has(e.actor)||!identity.authorize(e.actor,scopeFor(e.kind)))throw Error('scope denied');
   if(e.kind==='creation.board-admit'){const p=e.payload;if(!fields(p,['capsule']))throw Error('invalid signed board source admission');const cap=previewBoardAdmission(e.actor,p.capsule);boardAdmissions.set(e.actor+':'+cap.creationId,cap);return recordId(e)}
   if(e.kind==='creation.admit'){const p=e.payload;if(!fields(p,['capsule']))throw Error('invalid ancestry admission');const cap=previewAdmission(e.actor,p.capsule);admissions.set(e.actor+':'+cap.creationId,cap);return recordId(e)}
   if(e.kind==='publish.creation'){const p=creationInput(e.actor,e.payload),id=recordId(e);if(creations.size>=128)throw Error('creation bound');creations.set(id,{...p,actor:e.actor});feed.addCreation(id);return id}
   if(e.kind==='profile.media'){const p=e.payload;if(!fields(p,['slot','creationId'])||!['avatar','banner','audio'].includes(p.slot)||p.creationId!==null&&(!H.test(p.creationId)||creations.get(p.creationId)?.actor!==e.actor||creations.get(p.creationId)?.descriptor.kind!==(p.slot==='audio'?'audio':'image')))throw Error('invalid profile media');const m=profileMedia.get(e.actor)??{};profileMedia.set(e.actor,{...m,[p.slot]:p.creationId});return recordId(e)}
   if(e.kind==='profile.living'){profilePreview(e.actor,e.payload);return living.apply(e)}
   if(e.kind.startsWith('feed.'))return feed.apply(e);
   if(e.kind.startsWith('repo.')||e.kind==='publish.release'){
    const r=publication.apply(e);
    if(e.kind==='publish.release'&&r.share===true)feed.addPublished(r.id);
    return r;
   }
   throw Error('unknown event');
  }
  for(const e of records)dispatch(e);
  return {identity,publication,feed,living,profilePreview,dispatch,publicCreation,creationView,creationInput,profileMedia,previewAdmission,admittedParent,previewBoardAdmission,admittedBoard};
 }
 let state=build(history);
 function retainedProfile(s,id){const e=s.living.publicRecord(id);if(!e||!s.feed.profile(e.actor,null))return null;const bytes=Buffer.from(canonical(e),'utf8');return {actor:e.actor,id,digest:hash(e),size:bytes.length,bytes};}
 const collabFor=(s,checkpoint)=>createCollaborationState({hasIdentity:id=>(privateState?s:state).identity.has(id),publicRelease:id=>{const current=privateState?s:state;return current.publication.publicRelease(id)??current.publicCreation(id)??retainedProfile(current,id)},now,...(checkpoint?{checkpoint}:{})});
 let collaboration=collabFor(state);
 function prepare(input,options){
  const e=verifyEnvelope(input),id=recordId(e),nonce=e.actor+':'+e.nonce,prev=seen.get(nonce);
  if(prev){if(prev.id!==id)throw Error('nonce conflict');return {duplicate:true,result:structuredClone(prev.result)}}
  if(e.kind==='identity.attest'&&verifyFreshPersonhood&&!verifyFreshPersonhood({actor:e.actor,proof:e.payload.proof}))throw Error('fresh synthetic personhood receipt required');
  const length=Buffer.byteLength(canonical(e));
  if(seen.size>=MAX_EVENTS||bytes+length>MAX_BYTES)throw Error('local graph capacity');
  let result,candidate,collabCandidate,persistable=true;
  if(e.kind.startsWith('room.')||e.kind.startsWith('seed.')){
   if(!state.identity.has(e.actor)||!state.identity.authorize(e.actor,scopeFor(e.kind)))throw Error('scope denied');
   if(e.kind==='seed.opt-in'){const creation=state.publicCreation(e.payload.release);if(creation&&!state.creationView(e.payload.release,e.actor))throw Error('creation unavailable');const profile=retainedProfile(state,e.payload.release);if(profile&&!state.feed.profile(profile.actor,e.actor))throw Error('profile unavailable')}
   // Room membership/retained bytes are intentionally ephemeral in durable mode until lifecycle replay is defined.
   collabCandidate=privateState?collabFor(state,collaboration.checkpoint()):collaboration;
   result=collabCandidate.apply(e,options);persistable=false;
  }else{
   candidate=build(history);result=candidate.dispatch(e);
   if(privateState)collabCandidate=collabFor(candidate,collaboration.checkpoint());
  }
  const safeResult={id,kind:e.kind,accepted:true};
  if(e.kind==='publish.release')safeResult.releaseId=result.id;
  const receipt={actor:e.actor,nonce:e.nonce,...safeResult};
  let nextRecognition=recognition;
  if(e.kind==='publish.release'){const details=candidate.publication.release(result.id,e.actor);const reviewer=details?.review?.actor;if(reviewer&&reviewer!==e.actor){nextRecognition=recognize(nextRecognition,evidence('first-publish',e.actor,reviewer,id));if(details.evidence?.parent)nextRecognition=recognize(nextRecognition,evidence('first-reviewed-fork',e.actor,reviewer,id))}}
  if(e.kind==='room.accept'){const room=collabCandidate.room(e.payload.room,e.actor);if(room?.owner&&room.owner!==e.actor)nextRecognition=recognize(nextRecognition,evidence('first-collaboration',e.actor,room.owner,id))}
  if(e.kind==='seed.opt-in'){const release=state.publication.publicRelease(e.payload.release);if(release?.actor&&release.actor!==e.actor)nextRecognition=recognize(nextRecognition,evidence('first-retention',e.actor,release.actor,id))}
  return {e,persistable,result:safeResult,snapshot:privateState?{version:1,social:candidate?[...history,e]:history,collaboration:collabCandidate.checkpoint(),receipts:[...receipts,receipt],recognition:nextRecognition}:null,commit(){
    if(candidate){state=candidate;history.push(e)}
    if(privateState)collaboration=collabCandidate;
    receipts.push(receipt);recognition=nextRecognition;awards=recognitionFor(recognition);
    seen.set(nonce,{id,result:safeResult});bytes+=length;
    return structuredClone(safeResult)
  }};
 }
 function syncSubmit(input,options){const p=prepare(input,options);return p.duplicate?p.result:p.commit()}
 if(restored){
  const social=restored.social;state=build(social);history=structuredClone(social);collaboration=collabFor(state,restored.collaboration);
  const all=[...social,...collaboration.checkpoint().events.map(x=>x.event??x.e??x.envelope)];const ids=new Map(all.map(e=>[recordId(e),e]));
  if(ids.size!==all.length||restored.receipts.length!==all.length)throw Error('private receipt history mismatch');
  for(const r of restored.receipts){const e=ids.get(r.id),key=r.actor+':'+r.nonce;if(!e||e.actor!==r.actor||e.nonce!==r.nonce||e.kind!==r.kind||r.accepted!==true||seen.has(key)||r.kind==='publish.release'&&r.releaseId!==r.id)throw Error('private receipt mismatch');const {actor,nonce,...result}=r;seen.set(key,{id:r.id,result});receipts.push(r);bytes+=Buffer.byteLength(canonical(e))}
  if(seen.size>MAX_EVENTS||bytes>MAX_BYTES)throw Error('restored graph capacity');
 }
 if(journal){for(const e of journal.read()){if(e.kind.startsWith('room.')||e.kind.startsWith('seed.'))throw Error('unsupported durable private lifecycle');syncSubmit(e)}}
 function submit(input,options){
  if(!journal&&!privateState)return syncSubmit(input,options);
  // Serialize candidate preparation through durability confirmation. Reject uncertain persistent writes;
  // journal itself fails closed. No visible publication until exact event is durably committed.
  const work=pending.then(async()=>{const p=prepare(input,options);if(p.duplicate)return p.result;if(privateState)await privateState.replace(p.snapshot);else if(p.persistable)await journal.append(p.e);return p.commit()});
  pending=work.catch(()=>{});return work;
 }
 function refreshPrivate(){if(!privateState)return Promise.resolve();const work=pending.then(async()=>{
  // Preserve store usability checks even for unchanged views. Production store
  // exposes only retention IDs; a trusted older adapter can supply a full copy.
  const prior=typeof privateState.retentionIds==='function'?privateState.retentionIds():(()=>{const s=privateState.read();return s?(s.collaboration?.retention??[]).map(r=>r.id+':'+r.digest).sort():null})();
  const live=collaboration.retentionIds();
  if(prior!==null&&prior.length===live.length&&prior.every((id,i)=>id===live[i]))return;
  // Revalidate replay and persist any expired/withdrawn bytes before committing
  // the new in-memory collaboration view. Fail closed on uncertain disk writes.
  const next=collabFor(state,collaboration.checkpoint()),checkpoint=next.checkpoint();
  await privateState.replace({version:1,social:history,collaboration:checkpoint,receipts,recognition});collaboration=next;
 });pending=work.catch(()=>{});return work}
 function updateRecognition(fn){const work=pending.then(async()=>{const d=fn(structuredClone(recognition));const view=recognitionFor(d);if(privateState)await privateState.replace({version:1,social:history,collaboration:collaboration.checkpoint(),receipts,recognition:d});recognition=d;awards=view});pending=work.catch(()=>{});return work}
 function recordInstalled({actor,releaseId,packageDigest}){const r=state.publication.publicRelease(releaseId),detail=state.publication.release(releaseId,actor);if(!state.identity.has(actor)||!r||r.actor===actor||r.id!==releaseId||detail?.evidence?.manifestDigest!==packageDigest)return Promise.resolve();return updateRecognition(d=>recognize(d,evidence('first-install',r.actor,actor,hash({releaseId,actor,packageDigest}))))}
 function setRecognitionDisplay(actor,enabled){if(!state.identity.has(actor)||typeof enabled!=='boolean')throw Error('active local identity required');return updateRecognition(d=>{const a=recognitionFor(d).a;a.setDisplay(actor,enabled);d.display=d.display.filter(x=>x!==actor);if(enabled)d.display.push(actor);return d})}
 function selectCosmetics(actor,choices){if(!state.identity.has(actor))throw Error('active local identity required');return updateRecognition(d=>{const c=recognitionFor(d).c;c.select(actor,choices);d.cosmetics=c.checkpoint();return d})}
 function recapAction(actor,action){if(!state.identity.has(actor))throw Error('active local identity required');return updateRecognition(d=>{d.recapLog??=[];if(d.recapLog.length>=1024)throw Error('local recap preference limit');const recap=recognitionFor(d).recap;if(action.kind==='prefs'){recap.preferences(actor,action.prefs);d.recapLog.push({kind:'prefs',actor,prefs:action.prefs})}else if(action.kind==='dismiss'){recap.recap(actor);recap.dismiss(actor,action.cursor);d.recapLog.push({kind:'dismiss',actor,cursor:action.cursor})}else if(action.kind==='challenge'){recap.selectChallenge(actor,action.challenge);d.recapLog.push({kind:'challenge',actor,challenge:action.challenge})}else if(action.kind==='cancel'){recap.cancelChallenge(actor);d.recapLog.push({kind:'cancel',actor})}else throw Error('unsupported recap preference');return d})}
 function recapView(actor){viewer(actor);const r=awards.recap;return {preferences:recapPrefs(recognition,actor),...r.recap(actor),calendar:r.calendar(actor),challenge:r.challenge(actor)}}
 function registrationEvidence(actor){if(!state.identity.has(actor))throw Error('active identity required');const registration=history.find(e=>e.actor===actor&&e.kind==='identity.register');if(!registration)throw Error('registration proof unavailable');return structuredClone(registration)}
 function reviewEvidence({repo,draft,owner,reviewer}){if(owner===reviewer||!state.identity.has(owner)||!state.identity.has(reviewer))throw Error('active distinct review keys required');const composer=state.publication.preparePublish(repo,draft,owner);if(!composer||composer.reviewer!==reviewer||!composer.eligible)throw Error('exact current draft unavailable');const repoCreate=history.find(e=>e.kind==='repo.create'&&e.actor===owner&&recordId(e)===repo),draftEnvelope=history.find(e=>e.kind==='repo.draft'&&e.actor===owner&&recordId(e)===draft);if(!repoCreate||!draftEnvelope||draftEnvelope.payload.reviewer!==reviewer)throw Error('exact review evidence unavailable');return structuredClone({ownerRegistration:registrationEvidence(owner),reviewerRegistration:registrationEvidence(reviewer),repoCreate,draft:draftEnvelope,approvalDigest:composer.approvalDigest})}
 function creationProof(id,v){v=viewer(v);const card=state.creationView(id,v);if(!card)throw Error('visible signed creation required');const proof=history.find(e=>e.kind==='publish.creation'&&e.actor===card.actor&&recordId(e)===id);if(!proof)throw Error('signed creation proof unavailable');return structuredClone(proof)}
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
 return Object.freeze({submit,refreshPrivate,registrationEvidence,reviewEvidence,publicDisclosure,creationProof,recordInstalled,setRecognitionDisplay,achievementProfile:(actor,v=null)=>awards.a.profile(actor,viewer(v)),earned:id=>awards.a.earned(viewer(id)),recognitionDisplay:id=>recognition.display.includes(viewer(id)),cosmeticsCatalog:()=>awards.c.catalog(),cosmeticsProfile:(id,v=null)=>awards.c.profile(id,viewer(v)),selectCosmetics,recapAction,recapView,identity:id=>state.identity.view(id),
  feed:(id=null,opts)=>state.feed.feed(viewer(id),opts),post:(id,v=null)=>state.feed.post(id,viewer(v)),
  previewBoardAdmission:(actor,capsule)=>{viewer(actor);if(!state.identity.authorize(actor,'publish'))throw Error('scope denied');return state.previewBoardAdmission(actor,capsule)},admittedBoard:(id,actor)=>{viewer(actor);return state.admittedBoard(id,actor)},admittedBoardForCreation:(child,v)=>{v=viewer(v);const card=state.creationView(child,v);return card?state.admittedBoard(card.descriptor.previous,card.actor,v):null},
  previewAdmission:(actor,capsule)=>{viewer(actor);if(!state.identity.authorize(actor,'publish'))throw Error('scope denied');return state.previewAdmission(actor,capsule)},admittedParent:(id,actor)=>{viewer(actor);return state.admittedParent(id,actor)},admittedParentForCreation:(child,v)=>{v=viewer(v);const card=state.creationView(child,v);if(!card)return null;return state.admittedParent(card.descriptor.previous,card.actor,v)},
  thread:(id,v=null,opts)=>state.feed.thread(id,viewer(v),opts),portfolio:(id,v=null,opts)=>({profile:state.feed.profile(id,viewer(v)),portfolio:state.feed.portfolio(id,viewer(v),opts)}),creation:(id,v=null)=>state.creationView(id,viewer(v)),creationRetention:(id,v,stop=false)=>{v=viewer(v);const c=state.creationView(id,v);if(c)return {id,digest:c.digest,size:c.size};if(stop&&collaboration.readRetained(id,v)){const m=state.publicCreation(id);return m?{id,digest:m.digest,size:m.size}:null}return null},previewCreation:(id,p)=>{viewer(id);if(!state.identity.authorize(id,'publish'))throw Error('scope denied');return state.creationInput(id,p)},profileMedia:(id,v=null)=>state.feed.profile(id,viewer(v))?structuredClone(state.profileMedia.get(id)??{}):null,relations:id=>state.feed.relations(viewer(id)),profile:(id,v=null)=>state.feed.profile(id,viewer(v)),
  livingProfile:(id,v=null)=>{v=viewer(v);if(!state.feed.profile(id,v))return null;const p=state.living.view(id,v);return p?{...p,availability:p.visibility==='public'?collaboration.availability(p.id,v):null,cosmetics:awards.c.profile(id,v),achievements:awards.a.profile(id,v)}:null},
  previewLivingProfile:(id,payload)=>{viewer(id);if(!state.identity.authorize(id,'post'))throw Error('scope denied');return state.profilePreview(id,payload)},
  profileRetention:(id,owner,v,stop=false)=>{v=viewer(v);const p=retainedProfile(state,id);return p&&p.actor===owner&&(state.feed.profile(owner,v)||stop===true&&collaboration.readRetained(id,v))?p:null},
  repository:(id,v=null)=>state.publication.repository(id,viewer(v)),release:(id,v=null)=>state.publication.release(id,viewer(v)),
  preparePublish:(repo,draft,v)=>state.publication.preparePublish(repo,draft,viewer(v)),
  rooms:v=>collaboration.rooms(viewer(v)),room:(id,v)=>collaboration.room(id,viewer(v)),invitations:v=>collaboration.invitations(viewer(v)),
  availability:(id,v=null)=>collaboration.availability(id,viewer(v)),
  creationRetainedUntil:(id,v)=>{v=viewer(v);return state.creationView(id,v)?collaboration.retainedUntil(id,v):null},
  flush:()=>pending,stats:()=>({accepted:seen.size,signedRecordBytes:bytes,localOnly:true,persistent:Boolean(journal||privateState),privateLifecycle:Boolean(privateState)})
 });
}
