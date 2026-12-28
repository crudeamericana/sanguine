// Trusted native ChatGPT plan host, independent implementation of published OSS/local protocol.
// No credential is returned to UI. No network starts until explicit owner action.
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {lstat,realpath,mkdir,rmdir} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {CHATGPT_PLAN,createChatGPTPlanAttempt,listChatGPTPlanModels,chatGPTPlanRequest,parseChatGPTPlanStream} from './chatgpt-plan.mjs';
const REVOKE='https://auth.openai.com/api/accounts/oauth/revoke',MAX=512*1024,TTL=10*60*1000;
const ck=(v,m='ChatGPT plan operation refused')=>{if(!v)throw Error(m)};
const printable=(v,n)=>typeof v==='string'&&v.length>0&&Buffer.byteLength(v)<=n&&/^[\x21-\x7e]+$/.test(v);
const cid=v=>printable(v,256)&&/^oaiapp_[A-Za-z0-9_-]+$/.test(v);
const KNOWN=new Set(['openid','profile','email','offline_access','resource.invoke','chatgpt.tokens.use.direct']);
const planScopes=s=>Array.isArray(s)&&s.length<=6&&s.every(v=>KNOWN.has(v))&&new Set(s).size===s.length&&s.includes('openid')&&s.includes('resource.invoke')&&s.includes('chatgpt.tokens.use.direct');
function validRecord(r){
 ck(r&&r.version===1&&typeof r.hostId==='string'&&/^urn:uuid:[a-f0-9-]{36}$/.test(r.hostId)&&Array.isArray(r.accounts)&&r.accounts.length<=8);
 const ids=new Set(),labels=new Set();
 for(const a of r.accounts){
  ck(cid(a.clientId)&&!ids.has(a.clientId)&&a.identity?.issuer===CHATGPT_PLAN.issuer&&printable(a.identity.subject,512)&&typeof a.label==='string'&&/^Account [1-8]$/.test(a.label));
  ck(!labels.has(a.label));ids.add(a.clientId);labels.add(a.label);ck(Number.isSafeInteger(a.expiresAt)&&a.expiresAt>=0);
  if(a.credentials===null){ck(a.sharing===false&&a.expiresAt===0&&Array.isArray(a.scopes)&&!a.scopes.length)}
  else{ck(a.sharing===true&&planScopes(a.scopes)&&printable(a.credentials.idToken,32768)&&printable(a.credentials.accessToken,32768)&&printable(a.credentials.refreshToken,32768))}
 }
 ck(Buffer.byteLength(JSON.stringify(r))<=MAX);
 return structuredClone(r)
}
async function boundedJSON(response,max=MAX){
 ck(response.ok&&response.body);
 const reader=response.body.getReader(),parts=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;ck(size<=max);parts.push(Buffer.from(value))}}finally{await reader.cancel().catch(()=>{})}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts)))
}
function form(fields){return new URLSearchParams(fields).toString()}
function bearer(token){return {authorization:'Bearer '+token,'content-type':'application/json'}}
export async function openKeychainPlanStore({root,helper}){
 ck(isAbsolute(root)&&isAbsolute(helper)&&await realpath(root)===root&&await realpath(helper)===helper);
 const uid=process.getuid?.(),d=await lstat(root,{bigint:true}),b=await lstat(helper,{bigint:true});
 const validDir=s=>s.isDirectory()&&!s.isSymbolicLink()&&s.uid===BigInt(uid)&&(s.mode&0o7777n)===0o700n;
 const validHelper=s=>s.isFile()&&!s.isSymbolicLink()&&s.nlink===1n&&(s.uid===0n||s.uid===BigInt(uid))&&(s.mode&0o6022n)===0n&&(s.mode&0o111n)!==0n;
 const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
 const stamp=(a,b)=>same(a,b)&&a.mode===b.mode&&a.uid===b.uid&&a.size===b.size&&a.ctimeNs===b.ctimeNs&&a.mtimeNs===b.mtimeNs;
 ck(validDir(d)&&validHelper(b));
 const lock=join(root,'chatgpt-plan-lease');await mkdir(lock,{mode:0o700});const lease=await lstat(lock,{bigint:true});let closed=false,busy=false;
 async function verifyLease(){const [r,l]=await Promise.all([lstat(root,{bigint:true}),lstat(lock,{bigint:true})]);ck(validDir(r)&&validDir(l)&&same(r,d)&&same(l,lease)&&await realpath(root)===root)}
 async function verifyHelper(){const h=await lstat(helper,{bigint:true});ck(validHelper(h)&&stamp(b,h)&&await realpath(helper)===helper)}
 async function call(request){
  ck(!closed&&!busy);busy=true;
  try{await verifyLease();await verifyHelper();return await new Promise((resolve,reject)=>{
   let done=false,size=0,parts=[];const child=spawn(helper,[],{stdio:['pipe','pipe','ignore'],env:{PATH:'/usr/bin:/bin'}});
   const end=(err,data)=>{if(done)return;done=true;clearTimeout(timer);if(err){child.kill();reject(Error('Protected credential storage unavailable'))}else resolve(data)};
   const timer=setTimeout(()=>end(true),15000);child.on('error',()=>end(true));child.stdin.on('error',()=>end(true));
   child.stdout.on('data',x=>{size+=x.length;if(size>MAX+4096)end(true);else parts.push(x)});
   child.on('close',code=>{if(done)return;try{ck(code===0);const v=JSON.parse(Buffer.concat(parts).toString('utf8'));ck(v.ok===true);end(false,v)}catch{end(true)}});
   const line=JSON.stringify(request);if(Buffer.byteLength(line)>MAX+4096){end(true);return}child.stdin.end(line+'\n');
  })}finally{busy=false}
 }
 return Object.freeze({async get(){const r=await call({command:'get'});return r.record===null?null:validRecord(r.record)},async set(r){await call({command:'set',record:validRecord(r)})},async close(){if(closed)return;ck(!busy);closed=true;await verifyLease();await rmdir(lock)}});
}
export function createChatGPTPlanHost({store,transport=fetch,now=Date.now}={}){
 ck(store&&typeof store.get==='function'&&typeof store.set==='function');
 let record=null,opened=false,closed=false,busy=false,pending=null,state='idle',selected=null,models=[],active=null,remoteRevoked=null,poisoned=false;
 async function open(){
  ck(!closed&&!poisoned);if(opened)return;
  const saved=await store.get();record=saved===null?{version:1,hostId:'urn:uuid:'+randomUUID(),accounts:[]}:validRecord(saved);
  opened=true
 }
 async function save(next){let r=validRecord(next);try{await store.set(r);record=r}catch{poisoned=true;record=null;selected=null;models=[];state='storage-error';throw Error('Credential storage update not confirmed')}}
 function account(id){const a=record?.accounts.find(x=>x.clientId===id);ck(a);return a}
 function publicState(){return {state,accounts:(record?.accounts??[]).map(a=>({id:a.clientId,label:a.label,connected:!!a.credentials})),selected,models:structuredClone(models),remoteRevoked,storageAvailable:!poisoned}}
 async function exclusive(fn){ck(!busy&&!closed&&!poisoned);busy=true;try{await open();return await fn()}finally{busy=false}}
 function endPending(p){if(!p)return;clearTimeout(p.timer);p.attempt?.cancel();p.server?.close();p.server?.closeAllConnections?.();p.controller?.abort();if(pending===p)pending=null}
 function stopPending(p,nextState){
  if(!p||p.committing)return false; // storage commit is the irreversible linearization point
  state=nextState;clearTimeout(p.timer);p.attempt?.cancel();p.server?.close();p.server?.closeAllConnections?.();p.controller.abort();
  // An exchange must fully settle before a new attempt can begin or use the store.
  if(!p.work)endPending(p);return true
 }
 async function request(url,{method='GET',headers={},body,signal,timeout=30000,raw=false}={}){
  ck(!signal?.aborted&&(Object.values(CHATGPT_PLAN).includes(url)||url===REVOKE));
  const r=await transport(url,{method,redirect:'error',headers,...(body===undefined?{}:{body}),signal:AbortSignal.any([AbortSignal.timeout(timeout),...(signal?[signal]:[])])});
  if(signal?.aborted){await r.body?.cancel().catch(()=>{});throw Error("ChatGPT plan operation refused")}
  if(raw)return r;
  return boundedJSON(r)
 }
 async function exchange(p,callback){
  const e=p.attempt.acceptCallback(callback,{now:now()});
  const tokens=await request(e.url,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:e.body,signal:p.controller.signal});
  const jwks=await request(CHATGPT_PLAN.jwks,{signal:p.controller.signal});
  const v=e.validateTokenResponse({tokenResponse:tokens,jwks,now:now()});
  ck(v.credentials.refreshToken&&planScopes(v.scopes)&&!p.controller.signal.aborted);
  const old=record.accounts.find(a=>a.clientId===v.clientId);
  ck(!old||old.identity.subject===v.identity.subject);
  if(p.accountId)ck(old&&v.clientId===p.accountId);else ck(!old&&record.accounts.length<8);
  const labels=new Set(record.accounts.map(a=>a.label)),label=old?.label??Array.from({length:8},(_,i)=>'Account '+(i+1)).find(l=>!labels.has(l));
  const next=structuredClone(record),a={...v,label};next.accounts=next.accounts.filter(x=>x.clientId!==v.clientId);next.accounts.push(a);
  ck(pending===p&&!p.controller.signal.aborted);p.committing=true;await save(next);
  selected=v.clientId;models=[];state='connected'
 }
 async function begin({accountId=null,approved=false,eligibleLocal=false}={}){
  ck(approved===true&&eligibleLocal===true);
  return exclusive(async()=>{
   ck(!pending&&state!=='authorizing'&&state!=='exchanging');if(accountId!==null)account(accountId);else ck(record.accounts.length<8);
   await save(record); // persist stable host identifier before first browser sign-in
   const p={accountId,controller:new AbortController(),server:null,attempt:null,timer:null,claimed:false,committing:false};pending=p;
   try{
    p.server=http.createServer({maxHeaderSize:8192,requestTimeout:5000,headersTimeout:5000},(req,res)=>{
     const port=p.server.address()?.port;
     const safe=(status,text)=>{res.writeHead(status,{'content-type':'text/plain; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer','content-security-policy':"default-src 'none'",connection:'close'});res.end(text)};
     if(p!==pending||!p.attempt||p.claimed||req.method!=='GET'||req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!=='127.0.0.1:'+port||typeof req.url!=='string'||req.url.length>8192||!req.url.startsWith('/auth/callback?')){safe(404,'Not available');return}
     p.claimed=true;state='exchanging';safe(200,'Return to Paradise to see your sign-in status.');p.server.close();
     p.work=exchange(p,'http://127.0.0.1:'+port+req.url).catch(()=>{if(!poisoned&&!p.controller.signal.aborted)state='sign-in-failed'}).finally(()=>endPending(p));
    });
    await new Promise((resolve,reject)=>{p.server.once('error',reject);p.server.listen(0,'127.0.0.1',resolve)});
    const port=p.server.address().port,old=accountId===null?null:account(accountId);
    p.attempt=createChatGPTPlanAttempt({hostId:record.hostId,redirectUri:'http://127.0.0.1:'+port+'/auth/callback',...(old?{issuedClientId:old.clientId,expectedSubject:old.identity.subject}:{}),approved:true,eligibleLocal:true,now:now()});
    p.timer=setTimeout(()=>{if(pending===p)stopPending(p,'sign-in-expired')},TTL);p.timer.unref?.();state='authorizing';
    return {authorizationUrl:p.attempt.authorizationUrl,expiresAt:now()+TTL}
   }catch{state='sign-in-failed';endPending(p);throw Error('Local sign-in listener unavailable')}
  })
 }
 async function refresh(a,signal){
  ck(a.credentials&&planScopes(a.scopes));
  if(a.expiresAt-now()>60000)return a;
  const r=await request(CHATGPT_PLAN.token,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:form({grant_type:'refresh_token',client_id:a.clientId,refresh_token:a.credentials.refreshToken,resource:CHATGPT_PLAN.resource}),signal});
  const scopes=typeof r.scope==='string'?r.scope.split(/ +/).filter(Boolean):[];
  ck(r.token_type==='Bearer'&&printable(r.access_token,32768)&&printable(r.refresh_token,32768)&&Number.isInteger(r.expires_in)&&r.expires_in>0&&r.expires_in<=3600&&planScopes(scopes)&&scopes.every(s=>a.scopes.includes(s)));
  const replacement={...a,scopes,expiresAt:now()+r.expires_in*1000,credentials:{idToken:a.credentials.idToken,accessToken:r.access_token,refreshToken:r.refresh_token}};
  const next=structuredClone(record);next.accounts=next.accounts.map(x=>x.clientId===a.clientId?replacement:x);await save(next);return account(a.clientId)
 }
 async function select({accountId,approved=false}={}){
  ck(approved===true);return exclusive(async()=>{ck(!pending);const a=account(accountId);ck(a.credentials&&planScopes(a.scopes));selected=accountId;models=[];state='connected';return publicState()})
 }
 async function discover({approved=false}={}){
  ck(approved===true);return exclusive(async()=>{ck(!pending&&selected);const a=await refresh(account(selected));const discovered=listChatGPTPlanModels(await request(CHATGPT_PLAN.models,{headers:bearer(a.credentials.accessToken)}));ck(!Object.values(a.credentials).some(token=>JSON.stringify(discovered).includes(token)));models=discovered;return structuredClone(models)})
 }
 async function turn({model,input,approved=false}={}){
  ck(approved===true);return exclusive(async()=>{
   ck(!pending&&selected&&models.some(x=>x.slug===model));const controller=new AbortController();active=controller;
   try{const a=await refresh(account(selected),controller.signal),p=chatGPTPlanRequest({model,input,approved:true});
    const r=await request(p.url,{method:'POST',headers:bearer(a.credentials.accessToken),body:JSON.stringify(p.body),signal:controller.signal,timeout:120000,raw:true});
    ck(r.ok&&r.body&&r.headers.get('content-type')?.includes('text/event-stream'));
    const out=await parseChatGPTPlanStream(r.body,{signal:controller.signal});ck(!Object.values(a.credentials).some(token=>out.text.includes(token)));return out.text
   }finally{active=null}
  })
 }
 async function signOut({accountId,approved=false}={}){
  ck(approved===true);return exclusive(async()=>{ck(!pending);const a=account(accountId);remoteRevoked=null;
   if(a.credentials){try{const r=await request(REVOKE,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:form({token:a.credentials.refreshToken,token_type_hint:'refresh_token',client_id:a.clientId}),raw:true});remoteRevoked=r.status===200;await r.body?.cancel()}catch{remoteRevoked=false}}
   const next=structuredClone(record);next.accounts=next.accounts.map(x=>x.clientId===accountId?{...x,sharing:false,scopes:[],expiresAt:0,credentials:null}:x);await save(next);
   if(selected===accountId){selected=null;models=[]}state='signed-out';return publicState()
  })
 }
 async function status(){return exclusive(async()=>publicState())}
 function cancel(){const stopped=pending?stopPending(pending,'sign-in-cancelled'):false;active?.abort();return stopped}
 async function close(){if(closed)return;const p=pending;cancel();await p?.work;for(let i=0;busy&&i<150;i++)await new Promise(r=>setTimeout(r,100));ck(!busy,'Active credential operation not confirmed stopped');closed=true;record=null;selected=null;models=[];await store.close?.()}
 return Object.freeze({begin,status,select,discover,turn,signOut,cancel,close});
}
