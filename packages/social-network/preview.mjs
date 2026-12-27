import http from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {mkdtemp,chmod,rm,realpath,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createSocialFixture} from './fixture.mjs';
const assets=new Map([['/', ['index.html','text/html; charset=utf-8']],['/style.css',['style.css','text/css; charset=utf-8']],['/app.mjs',['app.mjs','application/javascript; charset=utf-8']]]);
const get=(path)=>readFileSync(new URL('./preview/'+path,import.meta.url));
const headers={'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin'};
export async function startSocialPreview({journal=null,privateState=null,accounts=null,artifactRoot=null}={}){
 const temporary=!artifactRoot;let root=artifactRoot??await mkdtemp(join(tmpdir(),'paradise-local-artifacts-'));if(temporary){await chmod(root,0o700);root=await realpath(root)}const real=await realpath(root),stat=await lstat(root);if(real!==root||!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o777)!==0o700||stat.uid!==process.getuid?.()) {if(temporary)await rm(root,{recursive:true,force:true});throw Error('private canonical artifact root required')}
 let fixture;try{fixture=await createSocialFixture({journal,privateState,accounts,artifactRoot:root})}catch(e){if(temporary)await rm(root,{recursive:true,force:true});throw e}
 const token=randomBytes(32).toString('hex');
 let origin;
 function answer(res,status,data,type='application/json; charset=utf-8'){const b=type.startsWith('application/json')?Buffer.from(JSON.stringify(data)):data;if(b.length>512*1024){res.writeHead(413,headers);res.end();return}res.writeHead(status,{...headers,'Content-Type':type,'Content-Length':b.length});res.end(b)}
 const s=http.createServer({maxHeaderSize:8192,requestTimeout:5000,headersTimeout:5000},async(req,res)=>{
  try{
   if(req.headers.host!==new URL(origin).host||req.headers.origin&&req.headers.origin!==origin||req.headers['sec-fetch-site']==='cross-site'){answer(res,403,{ok:false,error:'Local origin required'});return}
   const u=new URL(req.url,origin);
   if(u.origin!==origin){answer(res,403,{ok:false,error:'Local origin required'});return}
   if(req.method==='GET'){
    if(u.pathname.startsWith('/api/'))await fixture.refreshPrivate();
    if(assets.has(u.pathname)){const [path,type]=assets.get(u.pathname);answer(res,200,get(path),type);return}
    if(u.pathname==='/api/session'){answer(res,200,{ok:true,actor:fixture.first,token,data:fixture.view(fixture.first)});return}
    const a=u.searchParams.get('actor');
    if(u.pathname==='/api/view'){answer(res,200,{ok:true,data:fixture.view(a)});return}
    if(u.pathname==='/api/feed'){const raw=u.searchParams.get('cursor'),limit=Number(u.searchParams.get('limit')??'25');if(raw&&raw.length>512||!Number.isSafeInteger(limit)||limit<1||limit>50)throw Error('page bounds');answer(res,200,{ok:true,data:fixture.feed(a,{mode:u.searchParams.get('mode')??'all',query:u.searchParams.get('query')??'',limit,cursor:raw?JSON.parse(raw):null})});return}
    if(u.pathname==='/api/social-relations'){answer(res,200,{ok:true,data:fixture.relations(a)});return}
    if(u.pathname==='/api/repository'){answer(res,200,{ok:true,data:fixture.repository(a,u.searchParams.get('repo'))});return}
    if(u.pathname==='/api/post'){fixture.view(a);answer(res,200,{ok:true,data:fixture.graph.post(u.searchParams.get('post'),a)});return}
    if(u.pathname==='/api/thread'){fixture.view(a);answer(res,200,{ok:true,data:fixture.graph.thread(u.searchParams.get('post'),a)});return}
   }
   if(req.method==='POST'&&['/api/action','/api/artifact'].includes(u.pathname)){
    const h=req.headers['x-paradise-local'];if(req.headers.origin!==origin||typeof h!=='string'||h.length!==token.length||!timingSafeEqual(Buffer.from(h),Buffer.from(token))||req.headers['content-type']!=='application/json'){answer(res,403,{ok:false,error:'Explicit local session required'});return}
    let chunks=[],length=0;for await(const chunk of req){length+=chunk.length;if(length>8192){answer(res,413,{ok:false,error:'Request too large'});return}chunks.push(chunk)}
    const j=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!j||Object.keys(j).length!==2||!Object.hasOwn(j,'actor')||!Object.hasOwn(j,'input'))throw Error('request fields');
    answer(res,200,{ok:true,data:await (u.pathname==='/api/artifact'?fixture.artifact(j.actor,j.input):fixture.action(j.actor,j.input))});return;
   }
   answer(res,404,{ok:false,error:'Not found'});
  }catch(e){answer(res,400,{ok:false,error:String(e?.message??'Invalid synthetic request').slice(0,180)})}
 });
 s.maxConnections=8;s.maxRequestsPerSocket=20;
 await new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve)});origin='http://127.0.0.1:'+s.address().port;
 return Object.freeze({origin,close:async()=>{await new Promise(r=>{s.close(r);s.closeAllConnections()});await fixture.flush();await fixture.graph.refreshPrivate();await fixture.graph.flush();if(temporary)await rm(root,{recursive:true,force:true})}});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const p=await startSocialPreview();console.log('Synthetic localhost preview: '+p.origin);for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{await p.close();process.exit(0)})}
