import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {deflateSync} from 'node:zlib';
import {createNativeLocalService} from './native-local-bridge.mjs';
import {createPortableLayout,remixPortableLayout} from '../app-framework/portable-layout.mjs';
import {createPortableBoard} from '../app-framework/portable-board.mjs';
import {makePackage} from '../app-framework/protocol.mjs';
import {canonical} from './core.mjs';
const passphrase='synthetic local test passphrase';
const ok=async(s,x)=>{const r=await s.perform(x);assert.equal(r.ok,true,r.text);return r};
const prepare=(s,action)=>ok(s,{command:'prepare',action});
const confirm=(s,r)=>ok(s,{command:'confirm',token:r.token,digest:r.digest,approved:true});
const action=async(s,a)=>confirm(s,await prepare(s,a));
async function fixture(t){const root=await realpath(await mkdtemp(join(tmpdir(),'community-v1-')));let s=await createNativeLocalService(root);t.after(async()=>{await s.close();await rm(root,{recursive:true,force:true})});await ok(s,{command:'unlock',passphrase,create:true,approved:true});const a=await action(s,{command:'register',type:'external-human'});return {root,actor:a.data.selected,get s(){return s},async reopen(){await s.close();s=await createNativeLocalService(root);await ok(s,{command:'unlock',passphrase,create:false,approved:true});await ok(s,{command:'select',actor:a.data.selected,approved:true});return s}}}
const pub=(p,kind='file',filename='file.txt',postType='publish',previous=null,version='1.0.0')=>({command:'creation-publish',path:p,title:'Synthetic creation',description:'Original local fixture',filename,kind,postType,previous,version,license:'CC0-1.0',rightsConfirmed:true});
function crc(b){let c=0xffffffff;for(const v of b){c^=v;for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1}return (c^0xffffffff)>>>0}
function chunk(type,payload){const body=Buffer.concat([Buffer.from(type),payload]),h=Buffer.alloc(4),t=Buffer.alloc(4);h.writeUInt32BE(payload.length);t.writeUInt32BE(crc(body));return Buffer.concat([h,body,t])}
function png(){const h=Buffer.alloc(13);h.writeUInt32BE(1);h.writeUInt32BE(1,4);h[8]=8;h[9]=6;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),chunk('IDAT',deflateSync(Buffer.from([0,9,8,7,255]))),chunk('IEND',Buffer.alloc(0))])}
test('real private vault: ordinary text, deliberate Publish, photo; portfolio, exact download and separate local seed survive reopen',async t=>{
 const f=await fixture(t),s=f.s,p=join(f.root,'chosen.txt');await writeFile(p,'original fixture',{mode:0o600});
 await action(s,{command:'post',text:'Hello'});
 const pending=await prepare(s,pub(p));let feed=(await ok(s,{command:'feed'})).data;assert.equal(feed.items.length,1);await writeFile(p,'changed fixture',{mode:0o600});assert.equal((await s.perform({command:'confirm',token:pending.token,digest:pending.digest,approved:true})).ok,false);
 await writeFile(p,'original fixture',{mode:0o600});const released=await action(s,pub(p));const creationId=released.data.creationId;
 const image=join(f.root,'chosen.png');await writeFile(image,png(),{mode:0o600});const photo=(await action(s,pub(image,'image','photo.png','photo'))).data.creationId;
 feed=(await ok(s,{command:'feed'})).data;assert.deepEqual(new Set(feed.items.map(x=>x.type)),new Set(['text','publish','photo']));
 const portfolio=(await ok(s,{command:'community-creator',actor:f.actor})).data;assert.equal(portfolio.portfolio.items.length,1);assert.equal(portfolio.portfolio.items[0].creation.id,creationId);
 const d=(await action(s,{command:'creation-download',creationId,licenseReviewed:true})).data;assert.equal(await readFile(d.exportPath,'utf8'),'original fixture');assert.equal(d.seeded,false);
 const seed=await action(s,{command:'creation-seed',creationId,rightsConfirmed:true,expiresAt:Date.now()+60000});assert.ok(seed.data.id);await action(s,{command:'profile-media-set',slot:'avatar',creationId:photo});
 const v=(await ok(s,{command:'community-image-preview',creationId:photo})).data;assert.equal(v.rgbaBase64,Buffer.from([9,8,7,255]).toString('base64'));
 const next=await f.reopen();assert.equal((await ok(next,{command:'feed'})).data.items.length,3);const profile=(await ok(next,{command:'community-profile-media',actor:f.actor})).data;assert.equal(profile.avatar.creationId,photo);assert.equal(profile.avatar.rgbaBase64,v.rgbaBase64);
 await action(next,{command:'creation-unseed',creationId});await action(next,{command:'profile-media-set',slot:'avatar',creationId:null});assert.equal((await ok(next,{command:'community-profile-media',actor:f.actor})).data.avatar,null);
});
test('portable layout is actual literal preview, download and reviewed use/remix; independent byte cap and rights gates',async t=>{
 const f=await fixture(t),s=f.s,p=join(f.root,'layout.json');const bytes=createPortableLayout({title:'Shared canvas',description:'Original fixture',author:'Synthetic creator',license:'CC0-1.0',rightsConfirmed:true,layout:{theme:'light',swapped:true,expanded:false},widget:makePackage({id:'fixture-widget',version:'1.0.0',title:'Widget',license:'CC0-1.0',blocks:[{type:'text',text:'A literal tool'}]})}).bytes;await writeFile(p,bytes,{mode:0o600});
 const r=await action(s,pub(p,'layout','layout.json'));const creationId=r.data.creationId;
 const view=(await ok(s,{command:'community-creation',creationId})).data;assert.equal(view.preview.text,'A literal tool');assert.equal(view.preview.provenance.author,'Synthetic creator');
 const use=(await action(s,{command:'creation-use',creationId,licenseReviewed:true})).data;assert.equal(use.installed,true);assert.equal(await readFile(use.exportPath,'utf8'),bytes);assert.equal((await ok(s,{command:'local-widgets'})).data.length,1);
 const pendingRemix=await prepare(s,{command:'creation-remix',creationId,licenseReviewed:true});
 assert.equal(pendingRemix.data.stagePrivateDraft,true);
 const handoffPath=join(f.root,'approved-remix.json');await assert.rejects(readFile(handoffPath),{code:'ENOENT'});
 await ok(s,{command:'cancel'});await assert.rejects(readFile(handoffPath),{code:'ENOENT'});
 const remix=(await action(s,{command:'creation-remix',creationId,licenseReviewed:true})).data;assert.equal(remix.parent,creationId);
 assert.equal(remix.installed,false);assert.equal(remix.executed,false);assert.equal(remix.seeded,false);assert.equal(remix.handoff.ready,true);
 const raw=await readFile(handoffPath,'utf8'),handoff=JSON.parse(raw);
 assert.equal(handoff.format,'paradise.canvas-remix-handoff.v1');assert.equal(handoff.parent,creationId);assert.equal(handoff.actor,f.actor);assert.equal(handoff.digest,view.descriptor.digest);assert.equal(handoff.path,remix.exportPath);assert.equal(handoff.expiresAt-handoff.issuedAt,120000);
 assert.equal((await stat(handoffPath)).mode&0o777,0o600);assert.equal((await stat(handoffPath)).nlink,1);
 const again=(await action(s,{command:'creation-remix',creationId,licenseReviewed:true})).data;assert.equal(again.handoff.ready,false);assert.equal(await readFile(handoffPath,'utf8'),raw);
 const expired={...handoff,issuedAt:Date.now()-240000,expiresAt:Date.now()-120000};await writeFile(handoffPath,canonical(expired)+'\n',{mode:0o600});const fresh=(await action(s,{command:'creation-remix',creationId,licenseReviewed:true})).data;assert.equal(fresh.handoff.ready,true);assert.notEqual(await readFile(handoffPath,'utf8'),raw);
 assert.equal((await ok(s,{command:'local-widgets'})).data.length,1);
 assert.equal((await s.perform({command:'prepare',action:pub(remix.exportPath,'layout','remix.json','publish',creationId,'2.0.0')})).ok,false);const edited=remixPortableLayout(bytes,{title:'Remixed canvas',description:'Changed arrangement',author:'Synthetic remixer',license:'CC0-1.0',rightsConfirmed:true,layout:{theme:'dark',swapped:false,expanded:true},widget:null});const editedPath=join(f.root,'edited.json');await writeFile(editedPath,edited.bytes,{mode:0o600});const newer=(await action(s,pub(editedPath,'layout','remix.json','publish',creationId,'2.0.0'))).data.creationId;assert.equal((await ok(s,{command:'community-creation',creationId:newer})).data.previous,creationId);
 assert.equal((await s.perform({command:'prepare',action:{...pub(p),rightsConfirmed:false}})).ok,false);
 const big=join(f.root,'big.dat');await writeFile(big,Buffer.alloc(40000,7),{mode:0o600});const b=(await action(s,pub(big,'file','big.dat'))).data.creationId;assert.equal((await ok(s,{command:'community-creation',creationId:b})).data.seedEligible,false);assert.equal((await s.perform({command:'prepare',action:{command:'creation-seed',creationId:b,rightsConfirmed:true,expiresAt:Date.now()+60000}})).ok,false);assert.equal((await action(s,{command:'creation-download',creationId:b,licenseReviewed:true})).data.seeded,false);
});
test('protocol negotiation and scope cannot read private roots or invoke mutation',async t=>{
 const f=await fixture(t),s=f.s;const p=await s.perform({kind:'protocol-hello',versions:[1]});assert.deepEqual(p.protocol.capabilities,['community.read']);
 const q=(id,method,params)=>s.perform({format:'paradise.local.v1',version:1,id,method,params});
 assert.equal((await q(1,'community.feed',{})).ok,true);assert.equal((await s.perform({kind:'protocol-hello',versions:[1]})).ok,false);assert.equal((await q(1,'community.feed',{})).error.code,'invalid-request');
 assert.equal((await q(2,'creation.confirm',{})).error.code,'scope-denied');assert.equal((await q(3,'community.feed',{actor:f.actor})).error.code,'scope-denied');
 await ok(s,{command:'lock'});assert.equal((await q(4,'community.feed',{})).ok,false);
});

test('profile audio is exact owner-provided PCM silence and only exported after visitor review',async t=>{
 const f=await fixture(t),s=f.s,p=join(f.root,'sound.wav');const n=2205,b=Buffer.alloc(44+n*2);
 b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVE',8);b.write('fmt ',12);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(22050,24);b.writeUInt32LE(44100,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40);await writeFile(p,b,{mode:0o600});
 const r=(await action(s,pub(p,'audio','sound.wav'))).data.creationId;await action(s,{command:'profile-media-set',slot:'audio',creationId:r});
 const profile=(await ok(s,{command:'community-profile-media',actor:f.actor})).data;assert.equal(profile.audio.creationId,r);assert.deepEqual(Object.keys(profile.audio).sort(),['creationId','title']);
 const prep=await prepare(s,{command:'profile-audio-play',actor:f.actor});assert.equal(prep.data.noAutoplay,true);const played=(await confirm(s,prep)).data;assert.equal(played.size,b.length);assert.deepEqual(await readFile(played.exportPath),b);assert.equal((await s.perform({command:'confirm',token:prep.token,digest:prep.digest,approved:true})).ok,false);
 await action(s,{command:'profile-media-set',slot:'audio',creationId:null});assert.equal((await s.perform({command:'prepare',action:{command:'profile-audio-play',actor:f.actor}})).ok,false);
});

test('board publication supplies bounded literal widget details and exact reviewed remix only',async t=>{
 const f=await fixture(t),s=f.s,p=join(f.root,'board.json');
 const widgets=['first','second'].map((title,i)=>{const widget=makePackage({id:'sample-'+title,version:'1.0.0',title,license:'CC0-1.0',blocks:[{type:'text',text:'Literal '+title}]});return {id:String(i+1).repeat(32),size:i?'expanded':'compact',digest:'',widget}});
 // Package digest is the verified canonical aggregate, not a manifest field.
 const {inspectPackage}=await import('../app-framework/protocol.mjs');for(const w of widgets)w.digest=inspectPackage(w.widget).digest;
 const board=createPortableBoard({format:'paradise.layout.v2',title:'Board',description:'Local fixture',author:'Synthetic creator',license:'CC0-1.0',rightsConfirmed:true,widgets});await writeFile(p,board.bytes,{mode:0o600});
 const creationId=(await action(s,pub(p,'layout','board.json'))).data.creationId;
 const view=(await ok(s,{command:'community-creation',creationId})).data;assert.equal(view.preview.widgetCount,2);assert.deepEqual(view.preview.widgets.map(w=>w.text),['Literal first','Literal second']);assert.deepEqual(Object.keys(view.descriptor.preview).sort(),['kind','widgetCount']);
 const preview=await prepare(s,{command:'creation-use',creationId,licenseReviewed:true});assert.equal(preview.data.installWidget,false);await ok(s,{command:'cancel'});
 const remix=(await action(s,{command:'creation-remix',creationId,licenseReviewed:true})).data;assert.equal(remix.installed,false);assert.equal(remix.handoff.ready,true);assert.equal(await readFile(remix.exportPath,'utf8'),board.bytes);assert.equal((await ok(s,{command:'local-widgets'})).data.length,0);
});
