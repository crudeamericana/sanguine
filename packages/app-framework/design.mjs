// Paradise's trusted, dependency-free design contract. Theme preferences never grant authority.
// This module deliberately emits the existing data-only app protocol; no renderer or executable loader.
import { makePackage } from './protocol.mjs';

/** @typedef {'dark'|'light'} Appearance */
/** @typedef {'comfortable'|'compact'} Density */
/** @typedef {{appearance?:Appearance,accent?:string,density?:Density,reducedMotion?:boolean}} ThemePreferences */
export const DESIGN_VERSION = 1;
export const DEFAULT_ACCENT = '#8C1D2C';
const own = (object,key) => Object.hasOwn(object,key);
function check(condition, message) { if (!condition) throw new Error(message); }
function fields(object, allowed) {
  check(object !== null && typeof object === 'object' && !Array.isArray(object) &&
    [Object.prototype,null].includes(Object.getPrototypeOf(object)), 'plain preferences or values required');
  for (const key of Reflect.ownKeys(object)) {
    check(typeof key==='string' && allowed.includes(key), 'unknown field: '+String(key));
    const descriptor=Object.getOwnPropertyDescriptor(object,key);
    check(descriptor && Object.hasOwn(descriptor,'value'), 'accessors not supported');
  }
}
function hex(value) {
  check(typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value), 'expected six-digit RGB color');
  return value.toUpperCase();
}
// WCAG sRGB relative luminance and contrast ratio. Inputs are opaque hex colors.
function luminance(value) {
  const color=hex(value);
  const linear = channel => { const x = channel / 255; return x <= 0.04045 ? x/12.92 : ((x+0.055)/1.055)**2.4; };
  return [1,3,5].reduce((n,p,i)=>n+linear(Number.parseInt(color.slice(p,p+2),16))*[0.2126,0.7152,0.0722][i],0);
}
export function contrastRatio(a,b) {
  const x=luminance(a),y=luminance(b);
  return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);
}
const PALETTES = Object.freeze({
  dark:Object.freeze({background:'#151215',surface:'#211C21',text:'#FAF6F7',secondary:'#BFB4BD',border:'#907F89',focus:'#F0A6B3'}),
  light:Object.freeze({background:'#FFF8F8',surface:'#FFFFFF',text:'#21161A',secondary:'#6F5C62',border:'#987F83',focus:'#825864'})
});
/** @param {ThemePreferences} [preferences] */
export function resolveTheme(preferences={}) {
  fields(preferences,['appearance','accent','density','reducedMotion']);
  const appearance=own(preferences,'appearance')?preferences.appearance:'dark';
  const density=own(preferences,'density')?preferences.density:'comfortable';
  const reducedMotion=own(preferences,'reducedMotion')?preferences.reducedMotion:true;
  check(appearance==='dark'||appearance==='light','unsupported appearance');
  check(density==='comfortable'||density==='compact','unsupported density');
  check(typeof reducedMotion==='boolean','invalid motion preference');
  const accent=hex(own(preferences,'accent')?preferences.accent:DEFAULT_ACCENT);
  const p=PALETTES[appearance];
  const onAccent=contrastRatio(accent,'#FFFFFF')>=contrastRatio(accent,'#000000')?'#FFFFFF':'#000000';
  const readableAccent=[p.background,p.surface].every(c=>contrastRatio(accent,c)>=4.5) ? accent : p.text;
  return Object.freeze({
    version:DESIGN_VERSION, appearance, density, reducedMotion,
    colors:Object.freeze({...p,accent,onAccent,accentText:readableAccent}),
    spacing:Object.freeze(density==='comfortable'?{xs:4,sm:8,md:12,lg:16,xl:24}:{xs:4,sm:6,md:8,lg:12,xl:16}),
    type:Object.freeze({family:'system',body:14,label:14,title:20}),
    radius:12,
    minimumControlSize:44,
    motionMs:reducedMotion?0:140
  });
}

// Native shell chrome is a trusted projection of the same fixed default palette.
// User-authored profile and widget styling must never mutate these shell tokens.
// Preserve resolveTheme's existing v1 return shape and template byte semantics.
export const NATIVE_THEME_VERSION = 1;
const NATIVE_STATUS = Object.freeze({
  dark:Object.freeze({success:'#A0D6AE',warning:'#F2CE86',error:'#F9A7A1',info:'#9BC8EA'}),
  light:Object.freeze({success:'#23683A',warning:'#78520D',error:'#A72E2A',info:'#1E5D91'})
});
const NATIVE_TYPE = Object.freeze({family:'system',body:14,label:14,title:20,heading:28,metadata:12});
const NATIVE_MOTION = Object.freeze({crossfadeMs:150,overlayMs:200});
const NATIVE_NO_MOTION = Object.freeze({crossfadeMs:0,overlayMs:0});

/** Shell-only fixed colors, geometry and motion defaults. No content or authority input. */
export function resolveNativeTheme(preferences={}) {
  fields(preferences,['appearance','reducedMotion']);
  const appearance=own(preferences,'appearance')?preferences.appearance:'dark';
  const reducedMotion=own(preferences,'reducedMotion')?preferences.reducedMotion:true;
  const base=resolveTheme({appearance,reducedMotion});
  const heading=appearance==='dark'?base.colors.focus:base.colors.accent;
  return Object.freeze({
    version:NATIVE_THEME_VERSION, appearance, reducedMotion,
    colors:Object.freeze({...base.colors,accentText:heading,heading,...NATIVE_STATUS[appearance]}),
    spacing:Object.freeze({...base.spacing,xxl:32}),
    type:NATIVE_TYPE, radius:base.radius, minimumControlSize:base.minimumControlSize,
    motion:reducedMotion?NATIVE_NO_MOTION:NATIVE_MOTION
  });
}

// Starter content is original, literal data. It is not a permission request or executable app.
// Keys and labels are fixed by the trusted template catalog; supplied values are plain text.
const TEMPLATES=Object.freeze({
  'daily-planner':Object.freeze({
    title:'Daily planner',description:'A small dashboard for priorities and next actions.',
    sections:Object.freeze([
      Object.freeze({key:'priorities',label:'Priorities',example:'Choose three important tasks.'}),
      Object.freeze({key:'next',label:'Next action',example:'Write one thing you can do now.'}),
      Object.freeze({key:'notes',label:'Notes',example:'Add reminders or ideas.'})])
  }),
  'project-board':Object.freeze({
    title:'Project board',description:'Track progress, decisions and the next milestone.',
    sections:Object.freeze([
      Object.freeze({key:'goal',label:'Goal',example:'Describe the outcome.'}),
      Object.freeze({key:'progress',label:'Progress',example:'Record what is finished.'}),
      Object.freeze({key:'next',label:'Next milestone',example:'Describe the next decision or task.'})])
  }),
  'agent-brief':Object.freeze({
    title:'Agent brief',description:'Organize an AI task before choosing to send it.',
    sections:Object.freeze([
      Object.freeze({key:'goal',label:'Outcome',example:'Describe what you want to achieve.'}),
      Object.freeze({key:'context',label:'Context',example:'Add only information you choose to share.'}),
      Object.freeze({key:'constraints',label:'Boundaries',example:'List limits and approval requirements.'})])
  }),
  'media-plan':Object.freeze({
    title:'Media plan',description:'Plan a creative project using your own material.',
    sections:Object.freeze([
      Object.freeze({key:'concept',label:'Concept',example:'Describe your idea.'}),
      Object.freeze({key:'assets',label:'Owned assets',example:'List material you own or have permission to use.'}),
      Object.freeze({key:'next',label:'Next action',example:'Write the next creative step.'})])
  }),
  'reading-list':Object.freeze({
    title:'Reading list',description:'Keep a list of things to explore, with no fetching.',
    sections:Object.freeze([
      Object.freeze({key:'current',label:'Reading now',example:'Add a title.'}),
      Object.freeze({key:'later',label:'Read later',example:'Collect titles to revisit.'}),
      Object.freeze({key:'notes',label:'Notes',example:'Record a thought in your own words.'})])
  })
});
export function listTemplates() {
  return Object.freeze(Object.entries(TEMPLATES).map(([key, template])=>Object.freeze({id:key,...template})));
}
function literal(value) {
  check(typeof value==='string' && value.trim().length>0 && Buffer.byteLength(value)<=900 &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value),'template value must be bounded plain text');
  return value;
}
/**
 * Creates ordinary canonical, inspectable bytes only. This does NOT install, sign or approve.
 * Reuse an app ID only with a new exact version; the existing AppStore owns immutable versions.
 */
export function createTemplatePackage(templateId,options) {
  check(typeof templateId==='string'&&own(TEMPLATES,templateId),'unknown template');
  fields(options,['id','version','title','license','values']);
  for(const key of ['id','version','license']) check(own(options,key),'missing '+key);
  const template=TEMPLATES[templateId];
  const values=own(options,'values')?options.values:{};
  fields(values,template.sections.map(s=>s.key));
  const blocks=template.sections.flatMap(s=>[
    {type:'text',text:s.label}, {type:'text',text:literal(own(values,s.key)?values[s.key]:s.example)}
  ]);
  const title=own(options,'title')?options.title:template.title;
  check(typeof title==='string'&&Buffer.byteLength(title+'\n'+blocks.map(b=>b.text).join('\n'))<=1024,'template projection must be bounded to 1024 UTF-8 bytes');
  return makePackage({id:options.id,version:options.version,title,
    license:options.license,blocks,resources:[]});
}
