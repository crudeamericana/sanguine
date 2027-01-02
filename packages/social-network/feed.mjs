import { createHash } from 'node:crypto';
import { verifyEnvelope, recordId, hash } from './core.mjs';

const ID = /^[0-9a-f]{64}$/;
const LIMIT = Object.freeze({ events: 16384, posts: 2048, profiles: 2048, follows: 2048, reactions: 4096, relations: 2048, perActorEvents: 256, text: 768, title: 80, bio: 256, limit: 100, depth: 16 });
const pairs = (a, b) => a + ':' + b;
const fail = (reason) => { throw new Error(reason); };
function id(value) { if (typeof value !== 'string' || !ID.test(value)) fail('invalid id'); return value; }
function exact(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value,key))) fail('invalid feed payload');
}
function literal(value, max, min = 1) {
  if (typeof value !== 'string' || value.length > max || value.trim().length < min || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) fail('invalid text');
  return value;
}
function toggle(value) { if (typeof value !== 'boolean') fail('invalid toggle'); return value; }
function setToggle(map, key, value, cap) {
  if (!value) { map.delete(key); return; }
  if (!map.has(key) && map.size >= cap) fail('feed relation limit');
  map.set(key, true);
}

export function createFeedState({ hasIdentity, publicRelease, publicProject, publicCreation = () => null, isActive = hasIdentity } = {}) {
  if (typeof hasIdentity !== 'function' || typeof isActive !== 'function' || typeof publicRelease !== 'function' || typeof publicProject !== 'function' || typeof publicCreation !== 'function') fail('trusted feed resolvers required');
  const posts = new Map(), profiles = new Map(), follows = new Map(), likes = new Map(), blocks = new Map(), mutes = new Map(), suppressed = new Set(), events = new Map(), actorEvents = new Map(), publications = new Map(), creations = new Map();
  let sequence = 0, generation = 0;
  function viewerId(viewer) { if (viewer === null || viewer === undefined) return null; id(viewer); if (!hasIdentity(viewer)) fail('unknown viewer'); return viewer; }
  function identity(value) { id(value); if (!hasIdentity(value)) fail('unknown actor'); return value; }
  function active(actor) { return Boolean(hasIdentity(actor) && isActive(actor)); }
  function hidden(a,b) { return a !== null && (blocks.has(pairs(a,b)) || blocks.has(pairs(b,a)) || mutes.has(pairs(a,b))); }
  function blocked(a,b) { return blocks.has(pairs(a,b)) || blocks.has(pairs(b,a)); }
  function releaseReference(releaseId) {
    const release = publicRelease(releaseId);
    if (!release || release.id !== releaseId || release.visibility !== 'public' || release.share !== true) return null;
    try {
      return { id:id(release.id), author:identity(release.author), projectId:id(release.projectId), title:literal(release.title, LIMIT.title), description:literal(release.description, LIMIT.text), version:literal(release.version, 80) };
    } catch { return null; }
  }
  function creationReference(creationId) {
    const row = publicCreation(creationId);
    if (!row || row.id !== creationId || row.visibility !== 'public') return null;
    try {
      exact(row,['id','actor','title','description','version','visibility','kind','digest','size','license','previous','postType']);
      if (!['publish','photo','video'].includes(row.postType)||!['layout','file','image','video','audio','board'].includes(row.kind)
        ||row.kind==='board'&&(row.postType!=='publish'||row.previous!==null)||row.postType==='photo'&&row.kind!=='image'||row.postType==='video'&&row.kind!=='video'
        ||!Number.isSafeInteger(row.size)||row.size<1||row.size>4194304
        ||!(/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/).test(row.version)||row.license!=='CC0-1.0'
        ||typeof row.title!=='string'||Buffer.byteLength(row.title)>128||typeof row.description!=='string'||Buffer.byteLength(row.description)>1024
        ||row.previous!==null&&(id(row.previous)===creationId)) return null;
      return {id:id(row.id),actor:identity(row.actor),title:literal(row.title,128),description:literal(row.description,1024),version:literal(row.version,80),visibility:'public',kind:row.kind,digest:id(row.digest),size:row.size,license:literal(row.license,128),previous:row.previous,postType:row.postType};
    } catch { return null; }
  }
  function visible(row, viewer, depth = 0, seen = new Set()) {
    if (!row || depth > LIMIT.depth || seen.has(row.id) || suppressed.has(row.id) || !active(row.author) || hidden(viewer,row.author)) return false;
    if (row.creationId) {
      const creation=creationReference(row.creationId);
      if (!creation || creation.actor!==row.author || creation.postType!==row.type || hash(creation)!==row.creationHash) return false;
    } else if (row.type === 'publish') {
      const release = releaseReference(row.releaseId);
      if (!release || release.author !== row.author || release.projectId !== row.projectId || hash(release) !== row.releaseHash) return false;
    }
    if (row.projectId && !publicProject(row.projectId)) return false;
    if (row.target) {
      seen.add(row.id);
      const parent = posts.get(row.target);
      if (!parent || blocked(row.author,parent.author) || !visible(parent,viewer,depth+1,seen)) return false;
    }
    return true;
  }
  function target(actor, targetId) {
    id(targetId);
    const row = posts.get(targetId);
    if (!visible(row,actor) || blocked(actor,row.author)) fail('target unavailable');
    return row;
  }
  function insert(row) {
    if (posts.size >= LIMIT.posts) fail('feed post limit');
    posts.set(row.id, Object.freeze({ ...row, sequence: ++sequence }));
  }
  function addPublished(releaseId) {
    id(releaseId);
    const release = releaseReference(releaseId);
    if (!release || !active(release.author) || !publicProject(release.projectId)) fail('publication unavailable');
    const postId = hash({ domain: 'paradise.feed.publish.v1', releaseId });
    const existing = publications.get(releaseId);
    if (existing) {
      if (posts.get(existing)?.releaseHash !== hash(release)) fail('changed immutable release');
      return existing;
    }
    if (posts.has(postId)) fail('post collision');
    insert({ id: postId, type: 'publish', author: release.author, projectId: release.projectId, releaseId, releaseHash: hash(release) });
    publications.set(releaseId, postId);
    generation++;
    return postId;
  }
  function addCreation(creationId) {
    id(creationId);
    const creation=creationReference(creationId);
    if (!creation||!active(creation.actor)) fail('creation unavailable');
    const postId=hash({domain:'paradise.feed.creation.v1',creationId});
    const existing=creations.get(creationId);
    if (existing) {
      if (posts.get(existing)?.creationHash!==hash(creation)) fail('changed immutable creation');
      return existing;
    }
    if (posts.has(postId)) fail('post collision');
    insert({id:postId,type:creation.postType,author:creation.actor,creationId,creationHash:hash(creation)});
    creations.set(creationId,postId);generation++;
    return postId;
  }
  function apply(envelope) {
    const e = verifyEnvelope(envelope), actor = e.actor, p = e.payload, eventId = recordId(e), nonce = pairs(actor,e.nonce);
    identity(actor);
    if (!active(actor)) fail('inactive actor');
    if (events.has(nonce)) {
      if (events.get(nonce) === eventId) return eventId;
      fail('feed nonce conflict');
    }
    if (events.size >= LIMIT.events || (actorEvents.get(actor) ?? 0) >= LIMIT.perActorEvents) fail('feed event limit');
    switch (e.kind) {
      case 'feed.profile':
        exact(p,['name','bio']);
        if (!profiles.has(actor) && profiles.size >= LIMIT.profiles) fail('profile limit');
        profiles.set(actor,Object.freeze({ actor, name:literal(p.name,LIMIT.title), bio:literal(p.bio,LIMIT.bio,0) }));
        break;
      case 'feed.post': {
        exact(p,['text']);
        insert({ id:eventId, type:'text', author:actor, text:literal(p.text,LIMIT.text) });
        break;
      }
      case 'feed.reply': case 'feed.repost': {
        exact(p, e.kind==='feed.reply' ? ['target','text'] : ['target']);
        const parent = target(actor,p.target);
        if (e.kind==='feed.repost' && parent.type==='repost') fail('repost original instead');
        const row = { id:eventId, type:e.kind==='feed.reply'?'comment':'repost', author:actor, target:parent.id };
        if (row.type==='comment') row.text=literal(p.text,LIMIT.text);
        let depth=0, cur=parent; while(cur?.target) { if(++depth >= LIMIT.depth) fail('thread depth limit'); cur=posts.get(cur.target); }
        if (row.type==='repost' && [...posts.values()].some(r=>r.type==='repost'&&r.author===actor&&r.target===parent.id&&!suppressed.has(r.id))) fail('already reposted');
        insert(row);
        break;
      }
      case 'feed.follow':
        exact(p,['targetType','target','enabled']); toggle(p.enabled); id(p.target);
        if (p.targetType === 'actor') {
          if (p.target === actor || !hasIdentity(p.target) || p.enabled && (!active(p.target)||blocked(actor,p.target))) fail('invalid actor follow');
        } else if (p.targetType === 'project') {
          if (p.enabled && !publicProject(p.target)) fail('project unavailable');
        } else fail('invalid follow type');
        setToggle(follows,pairs(actor,p.targetType+':'+p.target),p.enabled,LIMIT.follows); break;
      case 'feed.like':
        exact(p,['target','enabled']); toggle(p.enabled); id(p.target);
        if (p.enabled) { const parent=target(actor,p.target); if (parent.author===actor) fail('self likes excluded'); }
        setToggle(likes,pairs(actor,p.target),p.enabled,LIMIT.reactions); break;
      case 'feed.block': case 'feed.mute':
        exact(p,['target','enabled']); toggle(p.enabled); identity(p.target);
        if (actor===p.target) fail('self relation');
        setToggle(e.kind==='feed.block'?blocks:mutes,pairs(actor,p.target),p.enabled,LIMIT.relations);
        break;
      default: fail('unsupported feed event');
    }
    events.set(nonce,eventId);
    actorEvents.set(actor,(actorEvents.get(actor)??0)+1);
    generation++;
    return eventId;
  }
  function countLikes(row, viewer) {
    let count=0;
    for(const k of likes.keys()) { const [actor,targetId]=k.split(':'); if(targetId===row.id&&active(actor)&&!hidden(viewer,actor)&&!blocked(actor,row.author)) count++; }
    return count;
  }
  function likeCounts(viewer) {
    const result=new Map();
    for(const key of likes.keys()) { const [actor,targetId]=key.split(':'); const row=posts.get(targetId);
      if(row&&active(actor)&&!hidden(viewer,actor)&&!blocked(actor,row.author)) result.set(targetId,(result.get(targetId)??0)+1);
    }
    return result;
  }
  function profile(actor,viewer=null) {
    viewer=viewerId(viewer); id(actor);
    if (!active(actor)||hidden(viewer,actor)) return null;
    return profiles.get(actor) ? { ...profiles.get(actor) } : { actor, name: null, bio: '' };
  }
  function card(row,viewer,counts) {
    if (!visible(row,viewer)) return null;
    const out={id:row.id,type:row.type,author:row.author,sequence:row.sequence,likes:counts ? counts.get(row.id)??0 : countLikes(row,viewer),liked:viewer!==null&&likes.has(pairs(viewer,row.id)),profile:profile(row.author,viewer)};
    if(row.text!==undefined) out.text=row.text;
    if(row.target) out.target=row.target;
    if(row.creationId) out.creation=creationReference(row.creationId);
    else if(row.type==='publish') { out.release=releaseReference(row.releaseId); out.projectId=row.projectId; }
    return out;
  }
  function post(postId,viewer=null) { return card(posts.get(id(postId)),viewerId(viewer)); }
  function paginate(rows,viewer,opts,viewKind,counts=likeCounts(viewer)) {
    const limit=opts.limit ?? 25;
    if (!Number.isInteger(limit)||limit<1||limit>LIMIT.limit) fail('invalid page limit');
    const query=opts.query ?? ''; literal(query,128,0);
    const mode=opts.mode ?? 'all';
    const tag=hash({domain:'paradise.feed.cursor.v1',viewer,query,mode,viewKind});
    let offset=0;
    // Fixed-width record IDs and decimal counts delimited before hashing; bounded independently of signed-record size.
    const digest=createHash('sha256').update(String(generation)+':');
    for(const row of rows) digest.update(row.id+':'+(counts.get(row.id)??0)+';');
    const snapshot=digest.digest('hex');
    if(opts.cursor!==undefined&&opts.cursor!==null) {
      exact(opts.cursor,['tag','snapshot','offset']);
      if(opts.cursor.tag!==tag||opts.cursor.snapshot!==snapshot||!Number.isSafeInteger(opts.cursor.offset)||opts.cursor.offset<0||opts.cursor.offset>rows.length) fail('stale or invalid cursor');
      offset=opts.cursor.offset;
    }
    const items=rows.slice(offset,offset+limit).map(r=>card(r,viewer,counts)).filter(Boolean);
    return {items,nextCursor:offset+limit<rows.length?{tag,snapshot,offset:offset+limit}:null};
  }
  function feed(viewer=null, opts={}) {
    viewer=viewerId(viewer);
    const mode=opts.mode??'all'; if(!['all','following','discover','creations'].includes(mode)) fail('invalid feed mode');
    const query=literal(opts.query??'',128,0).toLowerCase();
    const rows=[...posts.values()].filter(r=>{
      if(r.type==='comment'||!visible(r,viewer)||mode==='creations'&&!r.creationId) return false;
      if(mode==='following'&&(viewer===null||r.author!==viewer&&!follows.has(pairs(viewer,'actor:'+r.author))&&(!r.projectId||!follows.has(pairs(viewer,'project:'+r.projectId))))) return false;
      const release=r.creationId?creationReference(r.creationId):r.type==='publish'?releaseReference(r.releaseId):null;
      const label=profiles.get(r.author);
      return !query || [r.text,release?.title,release?.description,label?.name].some(s=>typeof s==='string'&&s.toLowerCase().includes(query));
    });
    const counts=likeCounts(viewer);
    rows.sort((a,b)=>(mode==='discover'?(counts.get(b.id)??0)-(counts.get(a.id)??0):0)||b.sequence-a.sequence||a.id.localeCompare(b.id));
    return paginate(rows,viewer,opts,'feed',counts);
  }
  function portfolio(actor,viewer=null,opts={}) {
    viewer=viewerId(viewer);id(actor);
    const query=literal(opts.query??'',128,0).toLowerCase();
    const rows=[...posts.values()].filter(r=> {
      if(r.author!==actor||r.type!=='publish'||!visible(r,viewer)) return false;
      const release=r.creationId?creationReference(r.creationId):releaseReference(r.releaseId);
      return !query||[release?.title,release?.description].some(s=>typeof s==='string'&&s.toLowerCase().includes(query));
    })
      .sort((a,b)=>b.sequence-a.sequence||a.id.localeCompare(b.id));
    return paginate(rows,viewer,opts,'portfolio:'+actor);
  }
  function thread(postId,viewer=null,opts={}) {
    viewer=viewerId(viewer); const parent=posts.get(id(postId));
    if(!visible(parent,viewer)) return {items:[],nextCursor:null};
    const rows=[...posts.values()].filter(r=>r.type==='comment'&&r.target===parent.id&&visible(r,viewer)).sort((a,b)=>a.sequence-b.sequence||a.id.localeCompare(b.id));
    return paginate(rows,viewer,opts,'thread:'+postId);
  }
  function suppress(postId) { const row=posts.get(id(postId)); if(!row) fail('unknown post'); if(!suppressed.has(postId)){suppressed.add(postId);generation++;} }
  function restore(postId) { id(postId); if(suppressed.delete(postId)) generation++; }
  function relations(viewer) {
    viewer=viewerId(viewer); if(viewer===null) fail('identity required');
    const prefix=viewer+':', values=map=>[...map.keys()].filter(k=>k.startsWith(prefix)).map(k=>k.slice(prefix.length)).sort();
    const fs=values(follows);
    return {followingActors:fs.filter(k=>k.startsWith('actor:')).map(k=>k.slice(6)).filter(active),followingProjects:fs.filter(k=>k.startsWith('project:')).map(k=>k.slice(8)).filter(x=>publicProject(x)),muted:values(mutes),blocked:values(blocks)};
  }
  return Object.freeze({apply,addPublished,addCreation,feed,portfolio,post,thread,profile,suppress,restore,relations});
}
