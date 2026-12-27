import {generateKeyPairSync} from 'node:crypto';
import {createSocialGraph} from './graph.mjs';
import {actorId,signEnvelope} from './core.mjs';
import {canonical as widgetCanonical,makePackage,inspectPackage} from '../app-framework/protocol.mjs';
import {exportPublication} from '../community-index/publication.mjs';

export function createSocialFixture(){
 const graph=createSocialGraph();
 function account(label){const {privateKey,publicKey}=generateKeyPairSync('ed25519');const raw=publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex');return {label,privateKey,raw,id:actorId(raw)}}
 const alice=account('Alex'),bob=account('Morgan'),actors=[alice,bob];
 const actor=id=>{const a=actors.find(x=>x.id===id);if(!a)throw Error('synthetic account only');return a};
 const write=(a,kind,payload,opts)=>graph.submit(signEnvelope(a.privateKey,kind,payload),opts);
 for(const a of actors){write(a,'identity.register',{type:'external-human'});write(a,'feed.profile',{name:a.label,bio:'Local synthetic identity'});}
 const repos=new Map();
 function prepare(a,{title,text,share=true}){
  if(typeof title!=='string'||!title.trim()||title.length>60||typeof text!=='string'||!text.trim()||text.length>300)throw Error('title and description required');
  const created=write(a,'repo.create',{name:title.trim(),description:text.trim()});
  const repo=created.id,reviewer=actors.find(x=>x!==a);
  const bytes=makePackage({id:'local-'+repo.slice(0,16),version:'1.0.0',title:title.trim(),license:'MIT',blocks:[{type:'text',text:text.trim()}],resources:[]});
  const p=inspectPackage(bytes),leaf=exportPublication(bytes,{privateKey:a.privateKey,author:a.raw,licenseText:'Synthetic MIT notice, local fixture only',attribution:a.label+' (synthetic)',approval:{digest:p.digest,resources:[]},licenseReviewed:true});
  const bundle=widgetCanonical({format:'paradise.community.bundle.v1',chain:[leaf]})+'\n';
  const draft=write(a,'repo.draft',{repo,bundle,description:text.trim(),reviewer:reviewer.id,visibility:'public',share:share===true}).id;
  const entry={repo,draft,owner:a.id,reviewer:reviewer.id,title:title.trim(),description:text.trim(),share:share===true,review:null,release:null};
  repos.set(repo,entry);return entry;
 }
 function view(id){
  const a=actor(id);
  return {actors:actors.map(({label,id})=>({label,id})),viewer:id,feed:graph.feed(id,{mode:'all',limit:50}),repos:[...repos.values()].filter(x=>x.owner===id||x.reviewer===id||x.release).map(x=>({...x})),rooms:graph.rooms(id),invitations:graph.invitations(id),stats:graph.stats()};
 }
 function action(a,input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('invalid action');
  switch(input.kind){
   case 'post':write(a,'feed.post',{text:input.text});break;
   case 'like':write(a,'feed.like',{target:input.target,enabled:input.enabled===true});break;
   case 'repost':write(a,'feed.repost',{target:input.target});break;
   case 'reply':write(a,'feed.reply',{target:input.target,text:input.text});break;
   case 'prepare':prepare(a,input);break;
   case 'review':{const p=repos.get(input.repo);if(!p||p.reviewer!==a.id||p.review||p.release)throw Error('reviewer required');const detail=graph.preparePublish(p.repo,p.draft,a.id);if(input.approved!==true||input.approvalDigest!==detail.approvalDigest)throw Error('exact review consent required');p.review=write(a,'repo.review',{repo:p.repo,draft:p.draft,approvalDigest:detail.approvalDigest,approve:true}).id;break}
   case 'publish':{const p=repos.get(input.repo);if(!p||p.owner!==a.id||!p.review||p.release)throw Error('approved owner release required');const detail=graph.preparePublish(p.repo,p.draft,a.id);if(input.approved!==true||input.approvalDigest!==detail.approvalDigest)throw Error('exact publication approval required');p.release=write(a,'publish.release',{repo:p.repo,draft:p.draft,review:p.review,approvalDigest:detail.approvalDigest,visibility:'public',share:p.share}).releaseId;break}
   case 'room-create':write(a,'room.create',{mode:'group',title:input.title});break;
   case 'room-message':write(a,'room.message',{room:input.room,text:input.text});break;
   case 'room-invite':write(a,'room.invite',{room:input.room,target:input.target,expiresAt:Date.now()+60000});break;
   case 'room-accept':write(a,'room.accept',{room:input.room,invitation:input.invitation});break;
   case 'seed':{const r=graph.release(input.release,a.id);if(!r||r.visibility!=='public'||input.approved!==true)throw Error('explicit public release consent required');write(a,'seed.opt-in',{release:r.id,digest:r.digest,expiresAt:Date.now()+60000,rightsConfirmed:true},{bytes:Buffer.from(r.bundle,'utf8')});break}
   case 'unseed':{const r=graph.release(input.release,a.id);if(!r)throw Error('release unavailable');write(a,'seed.stop',{release:r.id,digest:r.digest});break}
   default:throw Error('unknown synthetic action');
  }
  return view(a.id);
 }
 return Object.freeze({view,action:(id,input)=>action(actor(id),input),
 repository:(id,repo)=>{const a=actor(id),p=repos.get(repo);if(!p||!p.release&&p.owner!==id&&p.reviewer!==id)throw Error('repository unavailable');const detail=graph.repository(repo,a.id);const composer=(p.owner===id||p.reviewer===id)&&!p.release?graph.preparePublish(repo,p.draft,id):null;return {detail,composer,state:{...p},availability:p.release?graph.availability(p.release,id):null}},
 first:alice.id,second:bob.id,graph});
}
