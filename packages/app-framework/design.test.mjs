import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_ACCENT,DESIGN_VERSION,contrastRatio,resolveTheme,listTemplates,createTemplatePackage} from './design.mjs';
import {inspectPackage,approvedPackage,renderWidget} from './protocol.mjs';

test('default design is Sanguine, immutable and accessible in both appearances',()=>{
  assert.equal(DESIGN_VERSION,1);
  assert.equal(DEFAULT_ACCENT,'#8C1D2C');
  for(const appearance of ['light','dark']){
    const theme=resolveTheme({appearance});
    const c=theme.colors;
    assert.equal(c.accent,DEFAULT_ACCENT);
    assert.equal(theme.minimumControlSize,44);
    assert.equal(theme.motionMs,0);
    for(const background of [c.background,c.surface]){
      assert.ok(contrastRatio(c.text,background)>=4.5);
      assert.ok(contrastRatio(c.secondary,background)>=4.5);
      assert.ok(contrastRatio(c.accentText,background)>=4.5);
      assert.ok(contrastRatio(c.focus,background)>=3);
      assert.ok(contrastRatio(c.border,background)>=3);
    }
    assert.ok(contrastRatio(c.onAccent,c.accent)>=4.5);
    assert.throws(()=>{theme.colors.accent='#000000'},TypeError);
  }
});

test('custom accents choose readable foreground, preserve focus and reduce motion',()=>{
  for(const accent of ['#000000','#ffffff','#808080','#FF0000','#00ff00','#0000ff','#8c1d2c']) {
    for(const appearance of ['dark','light']){
      const t=resolveTheme({appearance,accent,density:'compact',reducedMotion:false});
      assert.equal(t.colors.accent,accent.toUpperCase());
      assert.ok(contrastRatio(t.colors.onAccent,t.colors.accent)>=4.5);
      assert.ok(contrastRatio(t.colors.accentText,t.colors.surface)>=4.5);
      assert.equal(t.minimumControlSize,44);
      assert.equal(t.motionMs,140);
    }
  }
  assert.equal(resolveTheme().density,'comfortable');
  assert.ok(resolveTheme({density:'compact'}).spacing.lg<resolveTheme().spacing.lg);
});

test('strict preferences reject unknown keys, malformed colors and accessors',()=>{
  for(const p of [null,[],{accent:'#fff'},{accent:'url(file:///tmp/x)'},{accent:' #8C1D2C'},{appearance:'auto'},
      {density:'tiny'},{reducedMotion:0},{permissions:['network']},Object.create({appearance:'light'}),
      {get accent(){ throw new Error('should not read');}}]){
    assert.throws(()=>resolveTheme(p),/preferences|values|unsupported|color|motion|unknown|accessors/);
  }
});

test('five reusable templates are data-only canonical valid protocol packages',()=>{
  const catalog=listTemplates();
  assert.deepEqual(catalog.map(x=>x.id),['daily-planner','project-board','agent-brief','media-plan','reading-list']);
  assert.ok(Object.isFrozen(catalog));
  for(const t of catalog){
    const options={id:t.id,version:'1.0.0',license:'MIT'};
    const bytes=createTemplatePackage(t.id,options);
    const p=inspectPackage(bytes);
    assert.equal(p.manifest.title,t.title);
    assert.equal(p.manifest.toolchain,'data-v1');
    assert.deepEqual(p.resources,[]);
    assert.deepEqual(p.manifest.capabilities,[]);
    assert.equal(p.widget.blocks.length,6);
    assert.equal(p.bytes.source,p.bytes.artifact);
    assert.ok(Buffer.byteLength(p.bytes.artifact)<2048);
    assert.equal(inspectPackage(createTemplatePackage(t.id,options)).digest,p.digest);
    assert.deepEqual(renderWidget(approvedPackage(p,{digest:p.digest,resources:[]}),new Map()).blocks,p.widget.blocks);
    assert.throws(()=>approvedPackage(p,{digest:'0'.repeat(64),resources:[]}),/approval/);
    assert.throws(()=>approvedPackage(p,{digest:p.digest,resources:['files']}),/capabilities/);
  }
});

test('custom content remains literal and changes exact package digest',()=>{
  const defaults={id:'my-daily-planner',version:'1.0.0',title:'My dashboard',license:'MIT'};
  const before=inspectPackage(createTemplatePackage('daily-planner',defaults));
  const literal='<script>alert("literal")</script> https://example.invalid/';
  const after=inspectPackage(createTemplatePackage('daily-planner',{...defaults,version:'1.0.1',values:{notes:literal}}));
  assert.notEqual(after.digest,before.digest);
  assert.throws(()=>approvedPackage(after,{digest:before.digest,resources:[]}),/approval/);
  const rendered=renderWidget(approvedPackage(after,{digest:after.digest,resources:[]}),new Map());
  assert.equal(rendered.blocks.at(-1).text,literal);
  assert.deepEqual(after.resources,[]);
});

test('templates fail closed on resource, rendering or malformed injection',()=>{
  const options={id:'safe-template',version:'1.0.0',license:'MIT'};
  for(const [id,patch] of [
    ['constructor',{}],['__proto__',{}],['daily-planner',{values:{notASection:'x'}}],
    ['daily-planner',{values:{notes:{type:'value',resource:'secrets'}}}],
    ['daily-planner',{values:{notes:'x'.repeat(901)}}],
    ['daily-planner',{values:{notes:''}}],['daily-planner',{values:{notes:'bad\u0000'}}],
    ['daily-planner',{resources:['secret']}],['daily-planner',{values:JSON.parse('{"__proto__":"bad"}')}],
    ['daily-planner',{values:{get notes(){ throw new Error('should not execute');}}}],
    ['daily-planner',{version:'wrong'}],['daily-planner',{id:'../secret'}]
  ]) assert.throws(()=>createTemplatePackage(id,{...options,...patch}),/unknown|invalid|unsupported|bounded|accessors/);
  assert.throws(()=>createTemplatePackage('daily-planner',{id:'safe-template'}),/missing/);
});

test('editable templates fit the exact native projection and remain private unless explicitly shared',()=>{
  const p=inspectPackage(createTemplatePackage('agent-brief',{id:'private-brief',version:'1.0.0',license:'UNLICENSED',values:{goal:'My task',context:'Local notes',constraints:'Ask first'}}));
  assert.equal(p.manifest.license,'UNLICENSED');assert.deepEqual(p.resources,[]);
  assert.ok(Buffer.byteLength(p.manifest.title+'\n'+p.widget.blocks.map(b=>b.text).join('\n'))<=1024);
  assert.throws(()=>createTemplatePackage('agent-brief',{id:'large-brief',version:'1.0.0',license:'UNLICENSED',values:{goal:'x'.repeat(400),context:'x'.repeat(400),constraints:'x'.repeat(400)}}),/bounded/);
});
