import {generateKeyPairSync,randomBytes} from 'node:crypto';
import {createSocialGraph} from './graph.mjs';
import {actorId,signEnvelope,recordId} from './core.mjs';
import {canonical as widgetCanonical,makePackage,inspectPackage} from '../app-framework/protocol.mjs';
import {exportPublication} from '../community-index/publication.mjs';
import {AppStore} from '../app-framework/store.mjs';
import {createArtifactWorkflow} from './artifact-workflow.mjs';
import {join} from 'node:path';

export function createFixtureAccounts(){
 function account(label){const {privateKey,publicKey}=generateKeyPairSync('ed25519');const raw=publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex');return {label,privateKey,raw,id:actorId(raw)}}
 return [account('Alex'),account('Morgan')];
}
export async function createSocialFixture({journal=null,privateState=null,accounts=null,artifactRoot=null}={}){
 const graph=createSocialGraph({journal,privateState});
 const actors=accounts??createFixtureAccounts(),[alice,bob]=actors;
 if(actors.length!==2||alice.id===bob.id)throw Error('two distinct synthetic accounts required');
 const actor=id=>{const a=actors.find(x=>x.id===id);if(!a)throw Error('synthetic account only');return a};
 const write=(a,kind,payload,opts)=>graph.submit(signEnvelope(a.privateKey,kind,payload),opts);
 for(const a of actors){if(!graph.identity(a.id))await write(a,'identity.register',{type:'external-human'});if(!graph.profile(a.id,a.id)?.name)await write(a,'feed.profile',{name:a.label,bio:'Local synthetic identity'});}
 const repos=new Map(),workflows=new Map(),artifactReviews=new Map();
 if(artifactRoot)for(const a of actors){const store=new AppStore(join(artifactRoot,a.id));workflows.set(a.id,{store,flow:createArtifactWorkflow({getRelease:(id,v)=>graph.release(id,v),store,resolveSigner:v=>{const z=actor(v);return {author:z.raw,privateKey:z.privateKey}}})})}
 if(journal||privateState)for(const e of (journal?journal.read():privateState.read()?.social??[])){
   const p=e.payload,id=recordId(e);
   if(e.kind==='repo.create'){if(!actors.some(a=>a.id===e.actor))throw Error('unexpected synthetic owner');repos.set(id,{repo:id,owner:e.actor,title:p.name,description:p.description,draft:null,reviewer:null,share:false,review:null,release:null})}
   else if(e.kind==='repo.draft'){const r=repos.get(p.repo);if(!r)throw Error('missing synthetic repository');Object.assign(r,{draft:id,reviewer:p.reviewer,share:p.share,description:p.description,review:null,release:null})}
   else if(e.kind==='repo.review'){const r=repos.get(p.repo);if(!r)throw Error('missing synthetic repository');r.review=id}
   else if(e.kind==='publish.release'){const r=repos.get(p.repo);if(!r)throw Error('missing synthetic repository');r.release=id}
 }
 async function prepare(a,{title,text,share=true}){
  if(typeof title!=='string'||!title.trim()||title.length>60||typeof text!=='string'||!text.trim()||text.length>300)throw Error('title and description required');
  const created=await write(a,'repo.create',{name:title.trim(),description:text.trim()});
  const repo=created.id,reviewer=actors.find(x=>x!==a);
  const bytes=makePackage({id:'local-'+repo.slice(0,16),version:'1.0.0',title:title.trim(),license:'MIT',blocks:[{type:'text',text:text.trim()}],resources:[]});
  const p=inspectPackage(bytes),leaf=exportPublication(bytes,{privateKey:a.privateKey,author:a.raw,licenseText:'Synthetic MIT notice, local fixture only',attribution:a.label+' (synthetic)',approval:{digest:p.digest,resources:[]},licenseReviewed:true});
  const bundle=widgetCanonical({format:'paradise.community.bundle.v1',chain:[leaf]})+'\n';
  const draft=(await write(a,'repo.draft',{repo,bundle,description:text.trim(),reviewer:reviewer.id,visibility:'public',share:share===true})).id;
  const entry={repo,draft,owner:a.id,reviewer:reviewer.id,title:title.trim(),description:text.trim(),share:share===true,review:null,release:null};
  repos.set(repo,entry);return entry;
 }
 function view(id){
  const a=actor(id);
  return {actors:actors.map(({label,id})=>({label,id})),viewer:id,feed:graph.feed(id,{mode:'all',limit:50}),repos:[...repos.values()].filter(x=>x.owner===id||x.reviewer===id||x.release).map(x=>({...x})),rooms:graph.rooms(id),invitations:graph.invitations(id),recognition:{recap:graph.recapView(id),display:graph.recognitionDisplay(id),achievements:graph.achievementProfile(id,id),cosmetics:graph.cosmeticsProfile(id,id),catalog:graph.cosmeticsCatalog()},stats:graph.stats()};
 }
 async function action(a,input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('invalid action');
  switch(input.kind){
   case 'recap':await graph.recapAction(a.id,input.preference);break;
   case 'recognition-display':await graph.setRecognitionDisplay(a.id,input.enabled===true);break;
   case 'cosmetics-select':await graph.selectCosmetics(a.id,input.choices);break;
   case 'post':await write(a,'feed.post',{text:input.text});break;
   case 'like':await write(a,'feed.like',{target:input.target,enabled:input.enabled===true});break;
   case 'repost':await write(a,'feed.repost',{target:input.target});break;
   case 'reply':await write(a,'feed.reply',{target:input.target,text:input.text});break;
   case 'follow':await write(a,'feed.follow',{targetType:input.targetType,target:input.target,enabled:input.enabled===true});break;
   case 'mute':case 'block':await write(a,'feed.'+input.kind,{target:input.target,enabled:input.enabled===true});break;
   case 'prepare':await prepare(a,input);break;
   case 'review':{const p=repos.get(input.repo);if(!p||p.reviewer!==a.id||p.review||p.release)throw Error('reviewer required');const detail=graph.preparePublish(p.repo,p.draft,a.id);if(input.approved!==true||input.approvalDigest!==detail.approvalDigest)throw Error('exact review consent required');p.review=(await write(a,'repo.review',{repo:p.repo,draft:p.draft,approvalDigest:detail.approvalDigest,approve:true})).id;break}
   case 'publish':{const p=repos.get(input.repo);if(!p||p.owner!==a.id||!p.review||p.release)throw Error('approved owner release required');const detail=graph.preparePublish(p.repo,p.draft,a.id);if(input.approved!==true||input.approvalDigest!==detail.approvalDigest)throw Error('exact publication approval required');p.release=(await write(a,'publish.release',{repo:p.repo,draft:p.draft,review:p.review,approvalDigest:detail.approvalDigest,visibility:'public',share:p.share})).releaseId;break}
   case 'room-create':await write(a,'room.create',{mode:'group',title:input.title});break;
   case 'room-message':await write(a,'room.message',{room:input.room,text:input.text});break;
   case 'room-invite':await write(a,'room.invite',{room:input.room,target:input.target,expiresAt:Date.now()+60000});break;
   case 'room-revoke':await write(a,'room.revoke',{room:input.room,target:input.target});break;
   case 'room-leave':await write(a,'room.leave',{room:input.room});break;
   case 'room-close':await write(a,'room.close',{room:input.room});break;
   case 'room-accept':await write(a,'room.accept',{room:input.room,invitation:input.invitation});break;
   case 'seed':{const r=graph.release(input.release,a.id);if(!r||r.visibility!=='public'||input.approved!==true)throw Error('explicit public release consent required');await write(a,'seed.opt-in',{release:r.id,digest:r.digest,expiresAt:Date.now()+60000,rightsConfirmed:true},{bytes:Buffer.from(r.bundle,'utf8')});break}
   case 'unseed':{const r=graph.release(input.release,a.id);if(!r)throw Error('release unavailable');await write(a,'seed.stop',{release:r.id,digest:r.digest});break}
   default:throw Error('unknown synthetic action');
  }
  return view(a.id);
 }
 async function artifactAction(a,input){
  const w=workflows.get(a.id);if(!w)throw Error('trusted local fixture artifact store unavailable');
  const flow=w.flow,approval=()=>({ticket:input.ticket,releaseId:input.releaseId,viewer:a.id,digest:input.digest,resources:[],approved:input.approved===true,licenseReviewed:input.licenseReviewed===true});
  switch(input.kind){
   case 'inspect':{const review=flow.inspect({releaseId:input.releaseId,viewer:a.id});artifactReviews.set(a.id,{review});return {review,installed:w.store.list()}}
   case 'install':{const saved=artifactReviews.get(a.id);artifactReviews.delete(a.id);if(!saved||saved.review.ticket!==input.ticket)throw Error('fresh exact artifact review required');const digest=flow.install(approval()),id=saved.review.manifest.id;await graph.recordInstalled({actor:a.id,releaseId:input.releaseId,packageDigest:digest});return {digest,installed:w.store.list(),widget:w.store.render(id,new Map())}}
   case 'stage-fork':{
    const previous=artifactReviews.get(a.id);artifactReviews.delete(a.id);if(!previous||previous.review.ticket!==input.ticket||typeof input.title!=='string'||!input.title.trim()||input.title.length>60||typeof input.description!=='string'||!input.description.trim()||input.description.length>300)throw Error('exact parent review and fork details required');
    const id='fork-'+randomBytes(12).toString('hex');
    const review=flow.stageFork({...approval(),id,version:'1.0.0',title:input.title.trim(),edits:Array.isArray(input.edits)?input.edits:[]});
    artifactReviews.set(a.id,{review,description:input.description.trim(),share:input.share===true});return {review:{...review,draft:undefined},installed:w.store.list()}
   }
   case 'approve-fork':{
    const saved=artifactReviews.get(a.id);artifactReviews.delete(a.id);if(!saved||saved.review.ticket!==input.ticket||typeof saved.description!=='string')throw Error('fresh exact fork review required');
    const child=flow.approveFork(approval()),reviewer=actors.find(x=>x!==a);
    const repo=(await write(a,'repo.create',{name:child.manifest.title,description:saved.description})).id;
    const draft=(await write(a,'repo.draft',{repo,bundle:child.bundle,description:saved.description,reviewer:reviewer.id,visibility:'public',share:saved.share})).id;
    repos.set(repo,{repo,draft,owner:a.id,reviewer:reviewer.id,title:child.manifest.title,description:saved.description,share:saved.share,review:null,release:null});
    return {fork:repo,published:false,installed:w.store.list()}
   }
   default:throw Error('unknown artifact operation')
  }
 }
 let queue=Promise.resolve();
 const dispatch=(id,input)=>{const result=queue.then(()=>action(actor(id),input));queue=result.catch(()=>{});return result};
 await graph.refreshPrivate();
 return Object.freeze({view,refreshPrivate:()=>graph.refreshPrivate(),action:dispatch,artifact:(id,input)=>{const result=queue.then(()=>artifactAction(actor(id),input));queue=result.catch(()=>{});return result},flush:()=>queue,feed:(id,opts)=>graph.feed(actor(id).id,opts),relations:id=>graph.relations(actor(id).id),
 repository:(id,repo)=>{const a=actor(id),p=repos.get(repo);if(!p||!p.release&&p.owner!==id&&p.reviewer!==id)throw Error('repository unavailable');const detail=graph.repository(repo,a.id);const composer=p.draft&&(p.owner===id||p.reviewer===id)&&!p.release?graph.preparePublish(repo,p.draft,id):null;return {detail,composer,state:{...p},releaseEvidence:p.release?graph.release(p.release,id)?.evidence??null:null,availability:p.release?graph.availability(p.release,id):null}},
 first:alice.id,second:bob.id,graph});
}
