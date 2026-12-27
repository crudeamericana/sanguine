const $ = id => document.getElementById(id);
const state = {actor:null,repo:null,data:null,token:null,busy:false,mode:'all',query:'',feed:{items:[],nextCursor:null},relations:{followingActors:[],followingProjects:[],muted:[],blocked:[]},thread:null,threadTrail:[]};
const el=(tag,text,attrs={})=>{const v=document.createElement(tag);if(text!==null&&text!==undefined)v.textContent=String(text);for(const [k,x] of Object.entries(attrs))v.setAttribute(k,x);return v};
function button(text,fn,disabled=false){const b=el('button',text,{type:'button'});b.disabled=disabled;b.addEventListener('click',()=>execute(fn));return b}
const status=s=>{$('status').textContent=s};
async function api(path,body){const response=await fetch(path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json','X-Paradise-Local':state.token}:{},body:body?JSON.stringify(body):undefined,cache:'no-store'});const j=await response.json();if(!response.ok||j.ok===false)throw Error(j.error||'Request failed');return j}
function route(path,params={}){return path+'?'+new URLSearchParams({actor:state.actor,...params})}
async function execute(fn){if(state.busy)return;state.busy=true;status('Working…');try{await fn();status('Ready')}catch(e){status(e.message)}finally{state.busy=false}}
function tab(id){for(const x of ['feed','repos','rooms','recognition'])$(x).hidden=x!==id;for(const b of document.querySelectorAll('[data-tab]'))b.setAttribute('aria-pressed',String(b.dataset.tab===id))}
for(const b of document.querySelectorAll('[data-tab]'))b.addEventListener('click',()=>tab(b.dataset.tab));
function closeThread(){state.thread=null;state.threadTrail=[];$('thread-detail').replaceChildren();$('thread-detail').hidden=true}
async function loadFeed(append=false){
  const params={mode:state.mode,query:state.query};if(append){if(!state.feed.nextCursor)return;params.cursor=JSON.stringify(state.feed.nextCursor)}
  const result=(await api(route('/api/feed',params))).data;
  const items=append?[...state.feed.items,...result.items]:result.items;
  state.feed={items,nextCursor:result.nextCursor??null};
}
async function refreshSocial(){await Promise.all([loadFeed(),api(route('/api/social-relations')).then(r=>{state.relations=r.data})])}
async function refresh(){state.data=(await api(route('/api/view'))).data;await refreshSocial();render();if(state.thread)await renderThread()}
async function action(input){
  state.data=(await api('/api/action',{actor:state.actor,input})).data;
  if(input.kind==='block'||input.kind==='mute'){$('timeline').replaceChildren();$('thread-detail').hidden=true;$('thread-detail').replaceChildren();}
  await refreshSocial();render();
  if(state.repo)await detail(state.repo);
  if(state.thread)await renderThread();
}
function relation(kind,id){return state.relations[kind]?.includes(id)??false}
function personLabel(id){return state.data?.actors?.find(x=>x.id===id)?.label??(typeof id==='string'?id.slice(0,8):'Unknown')}
function actorFollow(id){const following=relation('followingActors',id);return button((following?'Unfollow ':'Follow ')+personLabel(id),()=>action({kind:'follow',targetType:'actor',target:id,enabled:!following}),relation('blocked',id)&&!following)}
function followProject(id){const following=relation('followingProjects',id);return button(following?'Unfollow project':'Follow project',()=>action({kind:'follow',targetType:'project',target:id,enabled:!following}))}
function personRelations(id){
  const muted=relation('muted',id),blocked=relation('blocked',id),controls=el('div',null,{class:'actions'});
  const mute=button(muted?'Unmute':'Mute',()=>action({kind:'mute',target:id,enabled:!muted}));
  const block=button(blocked?'Unblock':'Block',()=>action({kind:'block',target:id,enabled:!blocked}));
  mute.setAttribute('aria-pressed',String(muted));mute.setAttribute('aria-label',(muted?'Unmute ':'Mute ')+personLabel(id));
  block.setAttribute('aria-pressed',String(blocked));block.setAttribute('aria-label',(blocked?'Unblock ':'Block ')+personLabel(id));
  controls.append(actorFollow(id),mute,block);return controls;
}
function renderRelations(){
  const peers=state.data.actors.filter(a=>a.id!==state.actor);
  $('people-list').replaceChildren(...peers.map(a=>{const card=el('div',null,{class:'relation-card'});card.append(el('strong',a.label),el('small',relation('blocked',a.id)?'Blocked':relation('muted',a.id)?'Muted':relation('followingActors',a.id)?'Following':'Synthetic identity'),personRelations(a.id));return card}));
  const titles=new Map(state.feed.items.filter(p=>p.release).map(p=>[p.release.projectId,p.release.title]));
  $('project-follows').replaceChildren(...state.relations.followingProjects.map(id=>{const card=el('div',null,{class:'relation-card'}),controls=el('div',null,{class:'actions'});card.append(el('small',titles.get(id)??'Project '+id.slice(0,12)+'…'));controls.append(followProject(id));card.append(controls);return card}));
  if(!state.relations.followingProjects.length)$('project-follows').append(el('small','Follow a published project from its release card.'));
}
function postCard(p,inThread=false){
  const a=el('article',null,{'data-post-id':p.id}),heading=el('div',null,{class:'card-heading'});
  heading.append(el('strong',p.profile?.name??personLabel(p.author)),el('p',p.type==='publish'?'Publication':p.type==='repost'?'Repost':p.type==='comment'?'Reply':'Post',{class:'pill'}));
  a.append(heading);if(inThread)a.classList.add('thread-message');
  if(p.text)a.append(el('p',p.text,{class:'card-body'}));
  if(p.release){
    const release=el('div',null,{class:'release-card'}),actions=el('div',null,{class:'actions'});
    release.append(el('h2',p.release.title),el('p',p.release.description),el('small','Version '+p.release.version));
    actions.append(button('View repository',async()=>{tab('repos');await detail(p.release.projectId)}),followProject(p.release.projectId));release.append(actions);a.append(release);
  }
  if(p.target)a.append(el('small','Reference '+p.target.slice(0,12)+'…'));
  const controls=el('div',null,{class:'actions'});
  const like=button((p.liked?'Unlike':'Like')+' · '+p.likes,()=>action({kind:'like',target:p.id,enabled:!p.liked}),p.author===state.actor);
  like.setAttribute('aria-pressed',String(p.liked));
  controls.append(like,button('Repost',()=>action({kind:'repost',target:p.id}),p.type==='repost'));
  controls.append(button(inThread?'Open reply thread':'View replies',()=>openThread(p.id,inThread)));
  if(p.author!==state.actor&&!inThread)controls.append(actorFollow(p.author));
  a.append(controls);
  if(!inThread){
    const reply=el('form',null),text=el('input',null,{placeholder:'Write a reply',maxlength:'512','aria-label':'Reply',required:''}),send=el('button','Reply');
    reply.append(text,send);reply.addEventListener('submit',e=>{e.preventDefault();execute(async()=>{await action({kind:'reply',target:p.id,text:text.value});text.value=''})});a.append(reply);
  }
  return a;
}
function renderFeed(){
  $('timeline').replaceChildren(...state.feed.items.map(p=>postCard(p)));
  if(!state.feed.items.length)$('timeline').append(el('p',state.query?'No matching posts. Try another search.':state.mode==='following'?'Nothing from your follows yet. Follow a person or project to fill this timeline.':'Nothing shared yet.',{class:'empty-state'}));
  $('more-feed').hidden=!state.feed.nextCursor;
  $('clear-search').hidden=!state.query;
  for(const b of document.querySelectorAll('[data-feed-mode]'))b.setAttribute('aria-pressed',String(b.dataset.feedMode===state.mode));
  renderRelations();
}
async function openThread(id,fromThread=false){
  if(fromThread&&state.thread&&state.thread!==id)state.threadTrail.push(state.thread);else state.threadTrail=[];
  state.thread=id;await renderThread(true);
}
async function renderThread(focus=false){
  const id=state.thread;if(!id)return;
  const targetSection=$('thread-detail');targetSection.hidden=true;targetSection.replaceChildren();
  const [post,thread]=await Promise.all([api(route('/api/post',{post:id})),api(route('/api/thread',{post:id}))]);
  if(!post.data){closeThread();return}
  const section=$('thread-detail'),head=el('header'),title=el('h2','Conversation',{tabindex:'-1'}),controls=el('div',null,{class:'actions'});
  if(state.threadTrail.length)controls.append(button('Back to parent',async()=>{state.thread=state.threadTrail.pop();await renderThread(true)}));
  controls.append(button('Close thread',async()=>{closeThread();[...$('timeline').children].find(node=>node.dataset.postId===id)?.querySelector('button')?.focus()}));
  head.append(title,controls);
  const root=el('article');root.append(el('strong',post.data.profile?.name??personLabel(post.data.author)),el('p',post.data.text??post.data.release?.title??'Shared reference'));
  const replies=el('div');
  if(!thread.data.items.length)replies.append(el('p','No replies yet.',{class:'empty-state'}));
  else replies.replaceChildren(...thread.data.items.map(c=>postCard(c,true)));
  const compose=el('form'),input=el('textarea',null,{maxlength:'512',required:'','aria-label':'Reply in thread',placeholder:'Add to this conversation'});compose.append(el('label','Reply in thread'),input,el('button','Send reply'));
  compose.addEventListener('submit',e=>{e.preventDefault();execute(()=>action({kind:'reply',target:id,text:input.value}))});
  section.replaceChildren(head,root,replies,compose);section.hidden=false;
  if(focus){title.focus({preventScroll:true});section.scrollIntoView({block:'start'})}
}
function renderRecognition(){
 const r=state.data?.recognition;if(!r)return;const panel=$('recognition-panel'),p=r.cosmetics;panel.replaceChildren();
 const card=el('article');card.append(el('h2','Your achievements'));
 if(!r.achievements.length)card.append(el('p','Make something useful when you feel like it. No milestones required.'));else for(const a of r.achievements)card.append(el('p',a.kind.replaceAll('-',' ')+' · local synthetic evidence'+(a.corrected?' · corrected':''),{class:'pill'}));
 const display=el('label',null,{class:'check'}),toggle=el('input',null,{type:'checkbox'});toggle.checked=r.display;toggle.disabled=!r.achievements.length;display.append(toggle,document.createTextNode(' Display achievement badges'));toggle.addEventListener('change',()=>execute(()=>action({kind:'recognition-display',enabled:toggle.checked})));card.append(display);panel.append(card);
 const form=el('form');form.append(el('h2','Customize your companion'));
 const pet=el('div',null,{class:'companion-preview','aria-label':'Decorative local companion preview'});if(!p.petHidden){const colors={'#8C1D2C':'sanguine','#C75B79':'rose','#365F86':'ink','#398054':'leaf'},color=colors[p.assets.petColor?.fill]??'sanguine';const face=el('div','• •',{class:'pet-face','data-color':color});face.append(el('small',p.hidden||p.assets.accessory?.shape==='none'?'':p.assets.accessory?.shape??''));pet.append(face)}else pet.append(el('p','Companion hidden'));form.append(pet);if(!p.hidden){form.append(el('p','Banner: '+(p.assets.banner?.pattern??'solid')+' · Badge: '+(p.assets.badge?.shape??'none')))}
 const selects={},checks={};for(const [key,items] of Object.entries(r.catalog.catalog)){const label=el('label',key),select=el('select',null,{'aria-label':'Companion '+key});for(const item of items){const o=el('option',item.label??item.id,{value:item.id});o.disabled=!p.available[key].includes(item.id);select.append(o)}select.value=p.available[key].includes(p.selected[key])?p.selected[key]:p.available[key][0];label.append(select);form.append(label);selects[key]=select}
 for(const key of ['reducedMotion','hidePet','hideCosmetics','publicProfile']){const label=el('label',null,{class:'check'}),input=el('input',null,{type:'checkbox'});input.checked=p.selected[key];label.append(input,document.createTextNode(' '+key));form.append(label);checks[key]=input}
 form.append(el('button','Save cosmetic choices'));form.addEventListener('submit',e=>{e.preventDefault();const choices=Object.fromEntries(Object.entries(selects).map(([k,v])=>[k,v.value]));for(const [k,v] of Object.entries(checks))choices[k]=v.checked;execute(()=>action({kind:'cosmetics-select',choices}))});panel.append(form);
 const rec=r.recap,recap=el('article');recap.append(el('h2','Optional activity recap'),el('p','Only meaningful contributions while enabled. Nothing is lost if you take a break.'));
 const prefs=el('form'),boxes={};for(const name of ['enabled','paused','calendar']){const row=el('label',null,{class:'check'}),box=el('input',null,{type:'checkbox'});box.checked=rec.preferences[name];row.append(box,document.createTextNode(' '+name));prefs.append(row);boxes[name]=box}prefs.append(el('button','Save recap preferences'));prefs.addEventListener('submit',e=>{e.preventDefault();const enabled=boxes.enabled.checked;execute(()=>action({kind:'recap',preference:{kind:'prefs',prefs:{enabled,paused:enabled&&boxes.paused.checked,calendar:enabled&&boxes.calendar.checked}}}))});recap.append(prefs);
 for(const item of rec.items)recap.append(el('p',item.kind+' · '+item.day));if(rec.cursor)recap.append(button('Dismiss shown recap',()=>action({kind:'recap',preference:{kind:'dismiss',cursor:rec.cursor}})));
 if(rec.calendar.length)recap.append(el('p','Contribution days: '+rec.calendar.join(', ')));
 if(rec.preferences.enabled&&!rec.preferences.paused){if(rec.challenge)recap.append(el('p',rec.challenge.kind+' · '+rec.challenge.status),button('Cancel selected challenge',()=>action({kind:'recap',preference:{kind:'cancel'}})));else{const challenge=el('select',null,{'aria-label':'Choose optional contribution'});for(const kind of ['publish','independent-install','reviewed-fork','voluntary-retention','collaboration','independent-review'])challenge.append(el('option',kind,{value:kind}));recap.append(challenge,button('Choose optional contribution',()=>action({kind:'recap',preference:{kind:'challenge',challenge:challenge.value}})))}}
 panel.append(recap)
}
function render(){
  const d=state.data;renderFeed();renderRecognition();
  $('repository-list').replaceChildren(...d.repos.map(p=>{const a=el('article');a.append(el('h2',p.title),el('p',p.release?'Published':'Draft — not in the feed'),button('Open repository',()=>detail(p.repo)));return a}));
  $('room-list').replaceChildren(...(d.invitations??[]).map(i=>{const a=el('article');a.append(el('h2','Invitation: '+i.title),button('Accept',()=>action({kind:'room-accept',room:i.room,invitation:i.invitation})));return a}),...(Array.isArray(d.rooms)?d.rooms:[]).map(r=>{const a=el('article');a.append(el('h2',r.title??'Local room'),el('p','Private fixture room'));for(const m of r.messages??[])a.append(el('p',(d.actors.find(x=>x.id===m.author)?.label??'Member')+': '+(m.redacted?'Removed':m.text)));const form=el('form'),input=el('input',null,{placeholder:'Room message','aria-label':'Room message',maxlength:'512'});form.append(input,el('button','Send'));form.addEventListener('submit',e=>{e.preventDefault();execute(()=>action({kind:'room-message',room:r.id,text:input.value}))});a.append(form);const other=d.actors.find(x=>x.id!==state.actor);if(other&&r.owner===state.actor&&!r.members.includes(other.id))a.append(button('Invite '+other.label,()=>action({kind:'room-invite',room:r.id,target:other.id})));return a}));
}
function sectionTitle(title){return el('h3',title,{class:'repo-section-title'})}
function factList(entries){const dl=el('dl',null,{class:'facts'});for(const [label,value] of entries)if(value!==null&&value!==undefined&&value!==''){dl.append(el('dt',label),el('dd',typeof value==='string'?value:JSON.stringify(value)))}return dl}
function renderEvidence(evidence,reviewDigest){
  const out=el('div');
  if(!evidence)return out;
  if(Array.isArray(evidence.preview)){
    out.append(sectionTitle('Preview'));
    const box=el('div',null,{class:'release-card'});
    for(const b of evidence.preview)box.append(el('p',b?.type==='text'&&typeof b.text==='string'?b.text:'Unsupported preview block — never executed'));
    out.append(box);
  }
  out.append(sectionTitle('Credits & permissions'),factList([
    ['Creator',personLabel(evidence.actor)],['Attribution',evidence.attribution],['License',evidence.license],
    ['Visibility',evidence.visibility],['Announce release',evidence.share?'Yes':'No'],
    ['Resource requests',Array.isArray(evidence.resources)&&!evidence.resources.length?'None':evidence.resources],
  ]));
  const provenance=el('details',null,{class:'repo-evidence'}),summary=el('summary','Exact reviewed hashes and lineage');
  provenance.append(summary,factList([
    ['Review approval digest',reviewDigest??evidence.approvalDigest],['Publication',evidence.publication],
    ['Bundle digest',evidence.bundleDigest],['Source SHA-256',evidence.source],['Artifact SHA-256',evidence.artifact],
    ['Manifest',evidence.manifestDigest],['License notice SHA-256',evidence.licenseTextSha256],
    ['Parent',evidence.parent],['Root',evidence.root],['Toolchain',evidence.toolchain]
  ]));
  if(Array.isArray(evidence.lineage)&&evidence.lineage.length){
    provenance.append(el('h4','Ancestry'));
    for(const [index,item] of evidence.lineage.entries())provenance.append(factList([
      ['Revision',String(index+1)],['Publication',item.publication],['Manifest',item.manifest],['Author key',item.author],['License text hash',item.licenseTextSha256],
    ]));
  }
  out.append(provenance);return out;
}
async function artifactCall(input){return (await api('/api/artifact',{actor:state.actor,input})).data}
function approvalCheck(label){const row=el('label',null,{class:'check'}),box=el('input',null,{type:'checkbox'});row.append(box,document.createTextNode(' '+label));return {row,box}}
function artifactReview(area,release,review,installed=[]){
  area.replaceChildren(sectionTitle('Inspect exact artifact'),factList([['Package digest',review.packageDigest??review.digest],['Bundle digest',review.bundleDigest],['Attribution',review.attribution],['Permissions',review.resources?.length?review.resources:'None']]));
  area.append(el('p',review.licenseText??'License unavailable'));if(installed.some(x=>x.id===review.manifest.id&&x.enabled))area.append(el('p','Already installed locally.'));
  const preview=el('div',null,{class:'release-card'});for(const b of review.preview??[])preview.append(el('p',b?.type==='text'?b.text:'Unsupported preview — never executed'));area.append(preview);
  const consent=approvalCheck('I reviewed this exact artifact, license and permissions.');area.append(consent.row);
  const approve=(kind,extra={})=>({kind,releaseId:release,ticket:review.ticket,digest:review.digest,approved:true,licenseReviewed:true,...extra});
  const install=button('Approve and install',async()=>{const r=await artifactCall(approve('install'));area.replaceChildren(sectionTitle('Installed locally'),el('p','Exact declaration installed; no code executed.'));for(const b of r.widget?.blocks??[])area.append(el('p',b.text??'Unsupported block'));},true);area.append(install);
  if(review.canFork){
    const form=el('form'),title=el('input',null,{maxlength:'60',required:'','aria-label':'Fork title',placeholder:'Name your fork'}),desc=el('textarea',null,{maxlength:'300',required:'','aria-label':'Fork description',placeholder:'Describe your fork'}),edit=el('textarea',null,{maxlength:'512','aria-label':'Optional replacement first block',placeholder:'Optional literal first text block replacement'}),share=approvalCheck('Share after independent release approval'),stage=el('button','Prepare fork draft');stage.disabled=true;
    form.append(el('label','Fork title'),title,el('label','Fork description'),desc,el('label','Optional literal first block'),edit,share.row,stage);
    consent.box.addEventListener('change',()=>{stage.disabled=!consent.box.checked});
    form.addEventListener('submit',e=>{e.preventDefault();execute(async()=>{const r=await artifactCall(approve('stage-fork',{title:title.value,description:desc.value,edits:edit.value?[{index:0,text:edit.value}]:[],share:share.box.checked}));const c=r.review;area.replaceChildren(sectionTitle('Review your exact fork'),factList([['Child digest',c.digest],['Parent',c.parent],['Attribution',c.attribution]]),el('p',c.licenseText));for(const block of c.preview??[])area.append(el('p',block.text??'Unsupported block'));const childConsent=approvalCheck('I reviewed the child and inherited license.');const sign=button('Approve and create fork draft',async()=>{const x=await artifactCall({kind:'approve-fork',releaseId:release,ticket:c.ticket,digest:c.digest,approved:true,licenseReviewed:true});state.repo=x.fork;await refresh();await detail(x.fork);},true);childConsent.box.addEventListener('change',()=>sign.disabled=!childConsent.box.checked);area.append(childConsent.row,sign)})});
    area.append(form);
  }
  consent.box.addEventListener('change',()=>install.disabled=!consent.box.checked||!review.canInstall);
}
async function detail(id){
  state.repo=id;const r=(await api(route('/api/repository',{repo:id}))).data,a=$('repo-detail'),s=r.state;
  const evidence=r.composer??r.releaseEvidence??r.detail?.drafts?.find(d=>d.draft===s.draft)??null;
  a.hidden=false;a.replaceChildren(el('h2',s.title),el('p',s.description),el('small',s.release?'Published release':'Working draft — not in feed'));
  a.append(sectionTitle('Overview'),factList([['Owner',personLabel(s.owner)],['Reviewer',personLabel(s.reviewer)],['Repository',id],['Exact approval digest',r.composer?.approvalDigest??r.releaseApprovalDigest]]));
  a.append(sectionTitle('Versions & releases'));
  const versions=r.detail?.releases??[];
  if(!versions.length)a.append(el('p',evidence?.version?'Version '+evidence.version+' · Draft awaiting an explicit release':'No published versions yet.'));
  else for(const release of versions){const card=el('div',null,{class:'release-card'});card.append(el('strong','Version '+release.version),el('p',release.description),factList([['Release',release.id],['Artifact',release.artifact],['Digest',release.digest],['Size',release.size+' bytes'],['Shared to feed',release.share?'Yes':'No']]));a.append(card)}
  if(evidence)a.append(renderEvidence(evidence,r.composer?.approvalDigest??r.releaseApprovalDigest));
  if(r.composer){
    const review=el('div',null,{class:'actions'});a.append(sectionTitle('Release review & Publish'),el('p','Review the exact version, preview, rights and digest above. A release is immutable. Only deliberately shared releases appear in the feed.'));
    if(s.reviewer===state.actor&&!s.review)review.append(button('Approve exact release',()=>action({kind:'review',repo:id,approvalDigest:r.composer.approvalDigest,approved:true})));
    if(s.owner===state.actor&&s.review&&!s.release)review.append(button('Publish',()=>action({kind:'publish',repo:id,approvalDigest:r.composer.approvalDigest,approved:true})));
    if(!review.children.length)a.append(el('p',s.review?'Approved by the independent reviewer.':'Awaiting the designated independent reviewer.'));
    a.append(review);
  }
  if(s.release){const area=el('div');a.append(sectionTitle('Tools'),button('Inspect application',async()=>{const x=await artifactCall({kind:'inspect',releaseId:s.release});artifactReview(area,s.release,x.review,x.installed)}),area)}
  if(r.availability){a.append(sectionTitle('Availability'),el('p',r.availability.localRetentions+' fresh local retention(s). Not a peer availability guarantee.'));a.append(button(r.availability.retainedByViewer?'Stop retaining':'Retain this exact synthetic release for 60 seconds',()=>action({kind:r.availability.retainedByViewer?'unseed':'seed',release:s.release,approved:true})))}
  a.append(button('Close',async()=>{a.hidden=true;state.repo=null}));
}
$('post-form').addEventListener('submit',e=>{e.preventDefault();execute(async()=>{await action({kind:'post',text:$('post-text').value});$('post-text').value=''})});
$('draft-form').addEventListener('submit',e=>{e.preventDefault();const f=new FormData(e.target);execute(async()=>{await action({kind:'prepare',title:f.get('title'),text:f.get('text'),share:f.has('share')});e.target.reset()})});
$('room-form').addEventListener('submit',e=>{e.preventDefault();const f=new FormData(e.target);execute(async()=>{await action({kind:'room-create',title:f.get('title')});e.target.reset()})});

for(const b of document.querySelectorAll('[data-feed-mode]'))b.addEventListener('click',()=>execute(async()=>{state.mode=b.dataset.feedMode;closeThread();await loadFeed();renderFeed()}));
$('search-form').addEventListener('submit',e=>{e.preventDefault();execute(async()=>{state.query=$('feed-query').value.trim();closeThread();await loadFeed();renderFeed()})});
$('clear-search').addEventListener('click',()=>execute(async()=>{state.query='';$('feed-query').value='';closeThread();await loadFeed();renderFeed();$('feed-query').focus()}));
$('more-feed').addEventListener('click',()=>execute(async()=>{try{await loadFeed(true);renderFeed()}catch(e){if(!/cursor/i.test(e.message))throw e;await loadFeed();renderFeed();throw Error('Timeline changed; refreshed from the beginning.')}}));
$('actor').addEventListener('change',()=>{if(state.busy){$('actor').value=state.actor;return}execute(async()=>{
  state.actor=$('actor').value;state.repo=null;state.mode='all';state.query='';state.data=null;
  state.feed={items:[],nextCursor:null};state.relations={followingActors:[],followingProjects:[],muted:[],blocked:[]};
  $('feed-query').value='';closeThread();$('repo-detail').hidden=true;
  for(const id of ['timeline','repository-list','repo-detail','room-list','people-list','project-follows','recognition-panel'])$(id).replaceChildren();
  $('more-feed').hidden=true;await refresh()
})});
execute(async()=>{const r=await api('/api/session');state.actor=r.actor;state.token=r.token;state.data=r.data;for(const a of r.data.actors)$('actor').append(el('option',a.label,{value:a.id}));$('actor').value=state.actor;await refreshSocial();render();tab('feed')});
