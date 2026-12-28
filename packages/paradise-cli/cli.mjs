// Dependency-free CLI. Trusted launcher supplies the existing workspace host and
// terminal I/O. Never opens a path, spawns a shell, signs, accepts credentials,
// executes agents, or writes projection files itself.
const ID=/^[a-z][a-z0-9-]{1,63}$/,HEX=/^[a-f0-9]{64}$/,VERSION=/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const MAX_ARG=4096,MAX_ARGS=32,MAX_OUTPUT=16384;
const HELP=`Paradise — written in blood.

Usage
  paradise status
  paradise session status
  paradise list
  paradise preview APP
  paradise project APP --digest SHA256
  paradise templates
  paradise template preview TEMPLATE --id APP --license LICENSE [options]
  paradise template install TEMPLATE --id APP --license LICENSE --digest SHA256 [options]

Template options: --title TITLE  --version X.Y.Z  --value KEY=TEXT (repeat)
Review a preview before installation or projection. An exact digest and an
interactive confirmation are required for every change. No shell or agent execution.`;
const check=(v,m)=>{if(!v)throw Error(m)};
function appId(x){check(typeof x==='string'&&ID.test(x),'Invalid app or template ID.');return x}
function digest(x){check(typeof x==='string'&&HEX.test(x),'Expected exact lowercase SHA-256 digest.');return x}
function text(x,max){check(typeof x==='string'&&x.trim()&&Buffer.byteLength(x)<=max&&!/[\x00-\x1f\x7f-\x9f]/u.test(x),'Invalid literal argument.');return x}
function sanitize(x){
 // Preserve readable line breaks, never emit OSC/CSI/bidi controls or throw
 // raw provider errors into a terminal. Trusted host text is still untrusted display data.
 const s=String(x??'').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
 check(Buffer.byteLength(s)<=MAX_OUTPUT,'Host response exceeds terminal display bound.');
 return s;
}
function parseTemplate(args,install){
 check(args.length>=1,'Template ID required.');const templateId=appId(args[0]);
 const opts={},values=Object.create(null);
 for(let i=1;i<args.length;i+=2){
  const key=args[i],v=args[i+1];check(typeof v==='string'&&!v.startsWith('--'),'Option requires a value.');
  switch(key){
   case '--id':case '--license':case '--title':case '--version':case '--digest':
    check(!Object.hasOwn(opts,key),'Duplicate option.');opts[key]=v;break;
   case '--value':{const eq=v.indexOf('=');check(eq>0,'Value must be KEY=TEXT.');const k=v.slice(0,eq),val=v.slice(eq+1);
    check(/^[a-z][a-z0-9_-]{0,31}$/.test(k)&&!['constructor','prototype','__proto__'].includes(k)&&!Object.hasOwn(values,k),'Invalid or duplicate template section.');
    values[k]=text(val,1024);break}
   default:throw Error('Unknown template option.');
  }
 }
 const id=appId(opts['--id']),license=text(opts['--license'],128),version=opts['--version']??'1.0.0';
 check(VERSION.test(version),'Invalid version.');
 if(install)digest(opts['--digest']);else check(!Object.hasOwn(opts,'--digest'),'Preview does not accept a digest.');
 return {draft:{kind:'template-draft',templateId,id,license,version,...(opts['--title']===undefined?{}:{title:text(opts['--title'],128)}),...(Object.keys(values).length?{values:{...values}}:{})},expected:opts['--digest']};
}
export function parseCLI(argv){
 check(Array.isArray(argv)&&argv.length<=MAX_ARGS&&argv.every(x=>typeof x==='string'&&Buffer.byteLength(x)<=MAX_ARG&&!/[\x00-\x1f\x7f-\x9f]/u.test(x)),'Invalid command arguments.');
 if(!argv.length||argv.length===1&&['help','--help','-h'].includes(argv[0]))return {kind:'help'};
 const [cmd,...a]=argv;
 if(cmd==='session'){check(a.length===1&&a[0]==='status','Usage: paradise session status');return {kind:'session-status'}}
 if(['status','list','templates'].includes(cmd)){check(!a.length,'Unexpected arguments.');return {kind:cmd}}
 if(cmd==='preview'){check(a.length===1,'Usage: paradise preview APP');return {kind:'preview',id:appId(a[0])}}
 if(cmd==='project'){check(a.length===3&&a[1]==='--digest','Usage: paradise project APP --digest SHA256');return {kind:'project',id:appId(a[0]),expected:digest(a[2])}}
 if(cmd==='template'){
  check(['preview','install'].includes(a[0]),'Expected template preview or install.');
  return {kind:'template-'+a[0],...parseTemplate(a.slice(1),a[0]==='install')};
 }
 throw Error('Unknown command. Run paradise help.');
}
function exactReview(r,expected){
 check(r&&r.ok===true&&typeof r.text==='string'&&HEX.test(r.reviewDigest),'Fresh host review required.');
 check(r.reviewDigest===expected,'Digest changed. Preview again before approving.');
 return r;
}
export async function runCLI(argv,{host,stdout=process.stdout,stderr=process.stderr,confirm=null}={}){
 const write=(sink,value)=>typeof sink==='function'?sink(value):sink.write(value);
 const error=value=>write(stderr,value);
 let command;
 try{command=parseCLI(argv)}catch(e){error(sanitize(e.message)+'\n');return 2}
 const print=s=>write(stdout,sanitize(s)+'\n');
 if(command.kind==='help'){print(HELP);return 0}
 if(!host||typeof host.perform!=='function'){error('Local workspace host unavailable.\n');return 1}
 const call=async m=>{const r=await host.perform({...m,approved:true});check(r?.ok===true,'Local workspace request was rejected.');return r};
 async function consent(expected){
  check(typeof confirm==='function','Interactive terminal confirmation is required.');
  const typed=await confirm('Type the full reviewed SHA-256 digest to confirm this local change: '+expected);
  return typeof typed==='string'&&typed===expected;
 }
 try{
  switch(command.kind){
   case 'status':{
    const r=await call({kind:'workspace-status'});
    check(Array.isArray(r.items)&&r.items.length<=16&&typeof r.projectionSelected==='boolean'&&['dark','light',null].includes(r.appearance),'Invalid workspace status.');
    print('PARADISE · local workspace');print('Appearance: '+(r.appearance??'unavailable'));print('Installed declarations: '+r.items.length);print('Canvas projection: '+(r.projectionSelected?'selected':'none'));return 0;
   }
   case 'session-status':{
    const r=await call({kind:'workspace-status'});check(r.agentSession==='not-attached'&&r.roomSession==='not-attached','Unexpected session attachment.');
    print('This CLI is not attached to an AI agent or network room. Existing GUI sessions are independent.');return 0;
   }
   case 'list':{
    const r=await call({kind:'publication-list'});
    check(Array.isArray(r.items)&&r.items.length<=16,'Invalid local app list.');
    print(r.items.length?r.items.map(x=>appId(x.id)+'  '+text(x.version,32)).join('\n'):'No installed declarations.');return 0;
   }
   case 'templates':{
    const r=await call({kind:'template-list'});check(Array.isArray(r.templates)&&r.templates.length<=32,'Invalid template list.');
    print(r.templates.map(t=>appId(t.id)+' — '+t.title+'\n  '+t.description+'\n  Sections: '+(t.sections??[]).map(s=>s.key).join(', ')).join('\n\n')||'No local templates.');return 0;
   }
   case 'preview':{
    const r=await call({kind:'publication-preview',id:command.id});
    check(r.selectedId===command.id&&HEX.test(r.selectedDigest)&&typeof r.text==='string','Invalid installed declaration preview.');
    print(r.text+'\nExact digest: '+r.selectedDigest);return 0;
   }
   case 'project':{
    const r=await call({kind:'publication-preview',id:command.id});
    check(r.selectedId===command.id&&r.selectedDigest===command.expected,'Digest changed. Preview again.');
    print(r.text+'\nExact digest: '+r.selectedDigest);
    if(!await consent(command.expected)){print('Canceled. No change made.');return 3}
    const done=await call({kind:'publication-project-reviewed',id:command.id,expectedDigest:command.expected});
    check(done.selectedId===command.id&&done.selectedDigest===command.expected,'Projection result differs from review.');
    print(done.text);return 0;
   }
   case 'template-preview':{
    const r=await call(command.draft);check(HEX.test(r.reviewDigest)&&typeof r.text==='string','Invalid template review.');
    print(r.text+'\nExact digest: '+r.reviewDigest);return 0;
   }
   case 'template-install':{
    const r=exactReview(await call(command.draft),command.expected);
    check(typeof r.reviewTicket==='string'&&/^[a-f0-9]{32}$/.test(r.reviewTicket),'Fresh host ticket required.');
    print(r.text+'\nExact digest: '+r.reviewDigest);
    if(!await consent(command.expected)){print('Canceled. No change made.');return 3}
    const done=await call({kind:'template-install',reviewTicket:r.reviewTicket,reviewDigest:command.expected,licenseReviewed:true});
    check(done.installedId===command.draft.id,'Installed declaration differs from review.');
    print(done.text);return 0;
   }
  }
 }catch(e){
  // Never echo potentially sensitive raw host/agent/path errors. The only
  // diagnostic is this fixed local action message.
  error('Local command failed or was held. Check the current preview and consent.\n');return 1;
 }
 return 2;
}
