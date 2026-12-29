import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {actorId,signEnvelope} from './core.mjs';
import {createLivingProfiles} from './living-profile.mjs';
function fixture(){
 const keys=Array.from({length:3},()=>generateKeyPairSync('ed25519'));
 const actors=keys.map(k=>actorId(k.publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex')));
 const active=new Set(actors),state=createLivingProfiles({hasIdentity:a=>active.has(a)});
 const sign=(i,p,nonce)=>signEnvelope(keys[i].privateKey,'profile.living',p,nonce);
 const d={title:'My space',accent:'#8C1D2C',background:'#171317',signature:'-- hello --',layout:'studio',strokes:[{color:'#FFFFFF',width:3,points:[{x:0,y:1000},{x:1000,y:0}]}],reducedMotion:true};
 const payload=(overrides={})=>({previous:null,visibility:'private',license:'private',origin:null,design:structuredClone(d),...overrides});
 return {state,actors,active,sign,payload,d};
}
test('pure preview, exact signed current revision, privacy default and public envelope visibility',()=>{
 const {state,actors:[a,b],sign,payload}=fixture(),p=payload();
 assert.deepEqual(state.preview(a,p),p);assert.equal(state.view(a,a),null);
 const e=sign(0,p),first=state.apply(e);assert.equal(state.apply(e),first);
 assert.equal(state.view(a),null);assert.equal(state.view(a,b),null);
 assert.equal(state.publicRecord(first),null);assert.equal(state.view(a,a).id,first);
 const next=payload({previous:first,visibility:'public',license:'CC-BY-4.0'});
 const publicEnvelope=sign(0,next),second=state.apply(publicEnvelope);
 assert.equal(state.view(a,b).license,'CC-BY-4.0');assert.equal(state.publicRecord(first),null);
 assert.deepEqual(state.publicRecord(second),publicEnvelope);
 const out=state.view(a,b);out.design.title='mutated';assert.equal(state.view(a,b).design.title,'My space');
 const changed=payload({previous:second,visibility:'private',license:'CC-BY-4.0'});
 state.apply(sign(0,changed));assert.equal(state.view(a,b),null);assert.equal(state.publicRecord(second),null);
});
test('stale updates, replay conflict, malformed signature and revoked identities fail closed',()=>{
 const {state,actors:[a,b],active,sign,payload}=fixture(),p=payload(),nonce='a'.repeat(32);
 const id=state.apply(sign(0,p,nonce));
 assert.throws(()=>state.preview(a,p),/stale/);
 assert.throws(()=>state.apply(sign(0,payload({previous:id}),nonce)),/conflict/);
 const e=sign(1,p);assert.throws(()=>state.apply({...e,payload:{...p,visibility:'public'}}),/signature/);
 active.delete(a);assert.equal(state.view(a,a),null);assert.equal(state.publicRecord(id),null);
 assert.throws(()=>state.preview(a,payload({previous:id})),/active/);
 assert.equal(state.view(b,b),null);
});
test('remix requires current public exact source, inherited license and immutable attribution',()=>{
 const {state,actors:[a,b,c],sign,payload}=fixture();
 const source=state.apply(sign(0,payload({visibility:'public',license:'CC-BY-4.0'})));
 const remix=payload({visibility:'public',license:'CC-BY-4.0',origin:{actor:a,id:source}});
 assert.throws(()=>state.preview(b,{...remix,license:'CC0-1.0'}),/preserve/);
 const child=state.apply(sign(1,remix));
 assert.deepEqual(state.view(b).origin,{actor:a,id:source});
 assert.throws(()=>state.preview(b,{...remix,previous:child,origin:null}),/immutable/);
 assert.throws(()=>state.preview(b,{...remix,previous:child,license:'private',visibility:'private'}),/license/);
 state.apply(sign(0,payload({previous:source,visibility:'private',license:'CC-BY-4.0'})));
 assert.throws(()=>state.preview(c,remix),/unavailable/);
 assert.equal(state.publicRecord(source),null);
 // Existing attribution survives source visibility withdrawal; no private source bytes.
 assert.deepEqual(state.view(b).origin,{actor:a,id:source});
});
test('closed literal design bounds reject executable fields, Unicode spoof, malformed geometry',()=>{
 const {state,actors:[a],payload,d}=fixture();
 const bad=[
 {...d,url:'https://example.invalid'},{...d,font:'remote font'},{...d,widget:{script:'x'}},
 {...d,title:'unicode \u202E spoof'},{...d,signature:'tab\tvalue'},{...d,title:'x'.repeat(81)},
 {...d,accent:'#fff'},{...d,background:'url(x)'},{...d,layout:'arbitrary'},{...d,reducedMotion:'true'},
 {...d,strokes:[{color:'#FFFFFF',width:25,points:[{x:0,y:0}]}]},
 {...d,strokes:[{color:'#FFFFFF',width:2,points:[{x:1001,y:0}]}]},
 {...d,strokes:[{color:'#FFFFFF',width:2,points:[{x:0.5,y:0}]}]},
 {...d,strokes:Array.from({length:5},()=>({color:'#FFFFFF',width:2,points:Array.from({length:64},()=>({x:0,y:0}))}))}
 ];
 for(const design of bad)assert.throws(()=>state.preview(a,payload({design})));
 assert.throws(()=>state.preview(a,payload({visibility:'public'})),/license/);
 assert.throws(()=>state.preview(a,{...payload(),authority:'admin'}),/payload/);
 const accessor=payload();Object.defineProperty(accessor,'origin',{enumerable:true,get(){throw Error('must not invoke')}});
 assert.throws(()=>state.preview(a,accessor),/key|JSON|accessor/);
 assert.equal(state.view(a,a),null);
 // Literal punctuation stays literal; renderer must never interpret it.
 assert.equal(state.preview(a,payload({design:{...d,title:'<script>literal</script>'}})).design.title,'<script>literal</script>');
});

test('animation recipes are optional, signed exactly, bounded and inert across remix',()=>{
 const {state,actors:[a,b],sign,payload,d}=fixture();
 const legacy=payload();assert.deepEqual(state.preview(a,legacy),legacy);
 for(const kind of ['draw','wipe','still'])for(const durationMs of [400,800,1600]){
  const design={...d,animation:{kind,durationMs}};assert.deepEqual(state.preview(a,payload({design})).design,design);
 }
 for(const animation of [{kind:'script',durationMs:400},{kind:'draw',durationMs:401},{kind:'draw',durationMs:1600,repeats:100},{kind:'wipe',durationMs:true},null,[]])assert.throws(()=>state.preview(a,payload({design:{...d,animation}})),/animation/);
 const design={...d,animation:{kind:'wipe',durationMs:800}};
 const source=state.apply(sign(0,payload({visibility:'public',license:'CC-BY-4.0',design})));
 assert.deepEqual(state.view(a,b).design,design);
 const remix=payload({visibility:'private',license:'CC-BY-4.0',origin:{actor:a,id:source},design:{...design,animation:{kind:'still',durationMs:400}}});
 assert.deepEqual(state.preview(b,remix),remix);
});
