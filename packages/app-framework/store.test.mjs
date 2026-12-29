import test from 'node:test';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {makePackage,inspectPackage,canonical,sha256} from './protocol.mjs';
import {AppStore} from './store.mjs';
import {mountWidget} from './render-dom.mjs';
function fixture(overrides={}){
 return makePackage({id:'demo-app',version:'0.1.0',title:'Demo',license:'MIT',blocks:[{type:'text',text:'hello'},{type:'value',label:'Count',resource:'sample-count'}],resources:['sample-count'],...overrides});
}
function approve(bytes){const p=inspectPackage(bytes);return {digest:p.digest,resources:p.resources};}
function withStore(fn){const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'sanguine-app-test-'));try{return fn(new AppStore(tmp),tmp);}finally{fs.rmSync(tmp,{recursive:true,force:true});}}
function modify(bytes,change){const m=JSON.parse(bytes.manifest);change(m);return {...bytes,manifest:canonical(m)+'\n'};}
function replaceWidget(bytes,w){const artifact=canonical(w)+'\n';return {...modify(bytes,m=>m.artifact.sha256=sha256(Buffer.from(artifact))),artifact};}
test('strict source and artifact identity, canonical bytes, version gate',()=>{
 const p=fixture();assert.equal(inspectPackage(p).manifest.id,'demo-app');
 assert.throws(()=>inspectPackage({...p,source:p.source+'x'}),/digest/);
 assert.throws(()=>inspectPackage({...p,artifact:p.artifact.replace('hello','other')}),/digest/);
 assert.throws(()=>inspectPackage(modify(p,m=>m.toolchain='blood@99.0.0')),/toolchain/);
 assert.throws(()=>inspectPackage({...p,manifest:p.manifest.replace('"id":"demo-app"','"id":"other","id":"demo-app"')}),/canonical/);
 assert.throws(()=>inspectPackage(modify(p,m=>m.source.path='/etc/passwd')),/fields/);
});
test('no arbitrary code, path, network, or undeclared resource',()=>{
 const p=fixture();
 for(const block of [{type:'html',html:'<script>bad</script>'},{type:'script',code:'bad'},{type:'value',label:'secret',resource:'private-data'},{type:'text',text:'hello',url:'https://example.com'}])
  assert.throws(()=>inspectPackage(replaceWidget(p,{format:'sanguine.widget.v1',blocks:[block]})));
 assert.throws(()=>inspectPackage(modify(p,m=>m.capabilities=[{kind:'read',resource:'../secret'}])));
 assert.throws(()=>inspectPackage(modify(p,m=>m.capabilities=[{kind:'network',resource:'sample-count'}])));
 assert.throws(()=>inspectPackage(modify(p,m=>m.capabilities=[{kind:'read',resource:'sample-count'},{kind:'read',resource:'sample-count'}])));
});
test('explicit exact approval, scoped context, reopen and revoke',()=>withStore((s,dir)=>{
 const p=fixture(),a=approve(p);
 assert.throws(()=>s.install(p,{digest:a.digest,resources:[]}),/capabilities/);
 assert.throws(()=>s.install(p,{digest:'0'.repeat(64),resources:a.resources}),/manifest/);
 assert.equal(s.install(p,a),a.digest);
 assert.throws(()=>s.render('demo-app',new Map([['private-data','secret']])),/denied/);
 const view=new AppStore(dir).render('demo-app',new Map([['sample-count','42'],['private-data','secret']]));
 assert.deepEqual(view,{title:'Demo',blocks:[{type:'text',text:'hello'},{type:'value',label:'Count',text:'42'}]});
 s.disable('demo-app');assert.throws(()=>new AppStore(dir).render('demo-app',new Map()),/disabled/);
 s.uninstall('demo-app');assert.deepEqual(s.list(),[]);
}));
test('immutable updates, scoped rollback, disabled persistence',()=>withStore(s=>{
 const p=fixture(),a=approve(p);s.install(p,a);
 const q=fixture({version:'0.1.1',blocks:[{type:'text',text:'new'}],resources:[]}),b=approve(q);
 s.install(q,b);
 const sameVersion=fixture({version:'0.1.1',blocks:[{type:'text',text:'different'}],resources:[]});
 assert.throws(()=>s.install(sameVersion,approve(sameVersion)),/immutable version/);
 assert.throws(()=>s.rollback('demo-app','0.1.0',b),/manifest/);
 s.rollback('demo-app','0.1.0',a);
 assert.equal(s.list()[0].version,'0.1.0');assert.equal(s.list()[0].versions,2);
 assert.equal(s.render('demo-app',new Map([['sample-count','7']])).blocks[1].text,'7');
}));
test('corrupt store and mutation lock fail closed, private state persists',()=>withStore((s,dir)=>{
 const p=fixture();s.install(p,approve(p));
 fs.mkdirSync(path.join(dir,'locked'));assert.throws(()=>s.disable('demo-app'),/EEXIST/);fs.rmdirSync(path.join(dir,'locked'));
 assert.equal(fs.statSync(path.join(dir,'state.json')).mode&0o077,0);
 const state=JSON.parse(fs.readFileSync(path.join(dir,'state.json'),'utf8'));state.apps[0].versions[0].bytes.source+='tampered';
 fs.writeFileSync(path.join(dir,'state.json'),JSON.stringify(state));assert.throws(()=>s.render('demo-app',new Map()),/digest/);
}));
test('symlink store state refused and invalid app ID cannot escape scope',()=>withStore((s,dir)=>{
 assert.throws(()=>s.render('../x',new Map()),/invalid app id/);
 const p=fixture();s.install(p,approve(p));fs.renameSync(path.join(dir,'state.json'),path.join(dir,'other.json'));
 fs.symlinkSync(path.join(dir,'other.json'),path.join(dir,'state.json'));assert.throws(()=>s.list());
}));
test('bounded declarations and values',()=>withStore(s=>{
 assert.throws(()=>fixture({blocks:Array.from({length:33},()=>({type:'text',text:'x'})),resources:[]}),/widget/);
 const p=fixture();s.install(p,approve(p));assert.throws(()=>s.render('demo-app',new Map([['sample-count','x'.repeat(2049)]])),/text/);
}));
test('DOM renderer treats all supplied text as literal nodes',()=>{
 const node=()=>({children:[],textContent:'',append(...args){this.children.push(...args)},replaceChildren(...args){this.children=args}});
 const root=node(),doc={createElement(){const n=node();Object.defineProperty(n,'innerHTML',{set(){throw Error('HTML parser invoked')}});return n}};
 mountWidget(root,{title:'<img src=x>',blocks:[{type:'text',text:'<script>no</script>'}]},doc);
 assert.equal(root.children[0].children[0].textContent,'<img src=x>');
 assert.equal(root.children[0].children[1].children[0].textContent,'<script>no</script>');
});

test('exact-byte cache accelerates unchanged reads without surviving external updates or corruption',()=>withStore((store,dir)=>{
 const a=fixture({blocks:[{type:'text',text:'first'}],resources:[]}),b=fixture({version:'0.1.1',blocks:[{type:'text',text:'second'}],resources:[]});
 store.install(a,approve(a));assert.equal(store.projection('demo-app').text,'Demo\nfirst');
 assert.equal(store.list()[0].version,'0.1.0');const external=new AppStore(dir);
 external.install(b,approve(b));assert.equal(store.projection('demo-app').text,'Demo\nsecond');
 const returned=store.render('demo-app',new Map());returned.blocks[0].text='untrusted';assert.equal(store.projection('demo-app').text,'Demo\nsecond');
 external.disable('demo-app');assert.throws(()=>store.projection('demo-app'),/approved/);
 external.rollback('demo-app','0.1.0',approve(a));assert.equal(store.projection('demo-app').text,'Demo\nfirst');
 const file=path.join(dir,'state.json'),before=fs.readFileSync(file),stat=fs.statSync(file),bad=Buffer.from(before);
 const offset=bad.indexOf(Buffer.from('first'));assert.ok(offset>=0);bad[offset]=102===bad[offset]?103:102;
 fs.writeFileSync(file,bad);fs.utimesSync(file,stat.atime,stat.mtime);
 assert.throws(()=>store.list());assert.throws(()=>store.projection('demo-app'));
 fs.writeFileSync(file,before);assert.equal(store.projection('demo-app').text,'Demo\nfirst');
}));

test('store rejects hardlinks, noncanonical records and root replacement without mutating files',()=>withStore((store,dir)=>{
 const pkg=fixture();store.install(pkg,approve(pkg));const file=path.join(dir,'state.json'),copy=path.join(dir,'alias');const original=fs.readFileSync(file);
 fs.linkSync(file,copy);assert.throws(()=>store.list(),/invalid local store file/);fs.unlinkSync(copy);assert.equal(store.list().length,1);
 const state=JSON.parse(original);state.extra='unknown';fs.writeFileSync(file,canonical(state)+'\n');assert.throws(()=>store.list(),/invalid store/);
 fs.writeFileSync(file,JSON.stringify(JSON.parse(original)));assert.throws(()=>store.list(),/noncanonical/);
 fs.writeFileSync(file,original);const old=dir+'-original';fs.renameSync(dir,old);fs.mkdirSync(dir,{mode:0o700});
 try{assert.throws(()=>store.list(),/root changed/);assert.throws(()=>store.install(pkg,approve(pkg)),/root changed/);assert.deepEqual(fs.readdirSync(dir),[])}finally{fs.rmdirSync(dir);fs.renameSync(old,dir)}
}));
test('store refuses a FIFO without blocking a trusted process',()=>withStore((store,dir)=>{
 const file=path.join(dir,'state.json');const p=spawnSync('mkfifo',[file]);assert.equal(p.status,0);fs.chmodSync(file,0o600);
 const child=spawnSync(process.execPath,['--input-type=module','-e','import {AppStore} from '+JSON.stringify(new URL('./store.mjs',import.meta.url).href)+';try{new AppStore(process.argv[1]).list();process.exit(2)}catch{process.exit(0)}',dir],{timeout:3000});assert.equal(child.status,0,child.error?.message);
}));

test('durable transaction cache does not reuse stale bytes or a failed transaction',()=>withStore((s,dir)=>{
 const a=fixture(),b=fixture({version:'0.1.1',blocks:[{type:'text',text:'new'}],resources:[]});
 s.install(a,approve(a));s.install(b,approve(b));s.rollback('demo-app','0.1.0',approve(a));
 const file=path.join(dir,'state.json'),before=fs.readFileSync(file);
 assert.throws(()=>s.installBatch([{bytes:b,approval:approve(b)},{bytes:fixture({version:'0.1.1',blocks:[{type:'text',text:'conflict'}],resources:[]}),approval:approve(fixture({version:'0.1.1',blocks:[{type:'text',text:'conflict'}],resources:[]}))}]),/immutable version/);
 assert.deepEqual(fs.readFileSync(file),before);assert.equal(s.list()[0].version,'0.1.0');
 const external=new AppStore(dir);external.disable('demo-app');assert.equal(s.list()[0].enabled,false);
 const stat=fs.statSync(file),bad=Buffer.from(fs.readFileSync(file));bad[bad.indexOf(Buffer.from('hello'))]=120;
 fs.writeFileSync(file,bad);fs.utimesSync(file,stat.atime,stat.mtime);
 assert.throws(()=>s.disable('demo-app'));assert.deepEqual(fs.readFileSync(file),bad);
}));
