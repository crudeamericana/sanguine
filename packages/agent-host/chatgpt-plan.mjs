// Independent, pure protocol helpers for the documented Sign in with ChatGPT OSS/local flow.
// No SDK code, browser launch, network calls, credential discovery, storage or live auth.
import {randomBytes,createHash,createPublicKey,verify,timingSafeEqual} from 'node:crypto';
export const CHATGPT_PLAN=Object.freeze({issuer:'https://auth.openai.com',jwks:'https://auth.openai.com/.well-known/jwks.json',authorize:'https://auth.openai.com/api/accounts/authorize',token:'https://auth.openai.com/api/accounts/oauth/token',resource:'https://api.openai.com/v1',models:'https://api.openai.com/v1/models',responses:'https://api.openai.com/v1/responses'});
const scopes=['openid','profile','email','offline_access','resource.invoke','chatgpt.tokens.use.direct'];
const MAX_STREAM=262144,MAX_TEXT=8192,ATTEMPT_TTL=10*60*1000;
const ck=(x,m)=>{if(!x)throw Error(m)};
const limit=(x,n)=>typeof x==='string'&&x.length>0&&Buffer.byteLength(x)<=n;
const stamp=x=>Number.isSafeInteger(x)&&x>=0;
const clean=(x,n)=>limit(x,n)&&/^[\x21-\x7e]+$/.test(x);
const client=x=>clean(x,256)&&/^oaiapp_[a-zA-Z0-9_-]+$/.test(x);
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const token=()=>randomBytes(32).toString('base64url');
function host(x){return typeof x==='string'&&(/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x)||/^urn:ietf:params:oauth:jwk-thumbprint:sha-256:[A-Za-z0-9_-]{43}$/.test(x)||/^did:key:z[A-Za-z0-9]{10,120}$/.test(x))}
function loopback(value){
 ck(typeof value==='string'&&/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/auth\/callback$/.test(value),'exact loopback callback required');
 const url=new URL(value);ck(Number(url.port)>=1024&&Number(url.port)<=65535&&url.href===value,'exact loopback callback required');return url;
}
function jwtPart(s,max){
 ck(clean(s,max)&&/^[A-Za-z0-9_-]+$/.test(s),'invalid token encoding');
 const raw=Buffer.from(s,'base64url');ck(raw.toString('base64url')===s,'invalid token encoding');
 const x=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));ck(x&&typeof x==='object'&&!Array.isArray(x),'invalid token JSON');return x;
}
function idClaims(raw,{jwks,clientId,nonce,expectedSubject,now}){
 ck(clean(raw,32768)&&client(clientId)&&clean(nonce,128)&&stamp(now),'ID token context unavailable');
 const parts=raw.split('.');ck(parts.length===3,'invalid ID token');
 const [h,p,s]=parts,header=jwtPart(h,2048),body=jwtPart(p,16384);
 ck(header.alg==='RS256'&&clean(header.kid,256)&&!header.crit&&!header.jku&&!header.jwk&&!header.x5u,'unsupported ID token signature');
 ck(jwks&&Array.isArray(jwks.keys)&&jwks.keys.length>0&&jwks.keys.length<=32,'trusted JWKS required');
 const keys=jwks.keys.filter(k=>k&&k.kid===header.kid);ck(keys.length===1,'ID token key not pinned');
 const k=keys[0];ck(k.kty==='RSA'&&(!k.use||k.use==='sig')&&(!k.alg||k.alg==='RS256')&&clean(k.n,2048)&&clean(k.e,16),'unsupported ID token key');
 const pub=createPublicKey({key:{kty:'RSA',n:k.n,e:k.e},format:'jwk'}),bits=pub.asymmetricKeyDetails?.modulusLength;
 ck(bits>=2048&&bits<=4096&&/^[A-Za-z0-9_-]+$/.test(s)&&Buffer.from(s,'base64url').toString('base64url')===s,'unsupported ID token key or signature');
 ck(verify('RSA-SHA256',Buffer.from(h+'.'+p),pub,Buffer.from(s,'base64url')),'ID token signature rejected');
 const seconds=Math.floor(now/1000);
 ck(body.iss===CHATGPT_PLAN.issuer&&(body.aud===clientId||(Array.isArray(body.aud)&&body.aud.length===1&&body.aud[0]===clientId))&&(!body.azp||body.azp===clientId)&&equal(body.nonce,nonce),'ID token identity binding rejected');
 ck(stamp(body.exp)&&body.exp>seconds&&stamp(body.iat)&&body.iat<=seconds+60&&body.iat<body.exp&&(!Object.hasOwn(body,'nbf')||stamp(body.nbf)&&body.nbf<=seconds),'ID token expired or time rejected');
 ck(clean(body.sub,512)&&(!expectedSubject||body.sub===expectedSubject),'ID token subject mismatch');return {issuer:body.iss,subject:body.sub};
}
export function createChatGPTPlanAttempt({hostId,redirectUri,issuedClientId,expectedSubject,approved=false,eligibleLocal=false,now=Date.now()}={}){
 ck(approved===true&&eligibleLocal===true,'explicit eligible local sign-in required');
 ck(host(hostId)&&stamp(now)&&now<=Number.MAX_SAFE_INTEGER-ATTEMPT_TTL,'stable host ID required');
 ck((issuedClientId===undefined&&expectedSubject===undefined)||(client(issuedClientId)&&clean(expectedSubject,512)),'existing account binding required');
 const redirect=loopback(redirectUri),state=token(),nonce=token();let verifier=token(),used=false;
 const auth=new URL(CHATGPT_PLAN.authorize);
 const params={client_id:issuedClientId??'dynamic_agent_client',ext_agent_host_id:hostId,response_type:'code',redirect_uri:redirect.href,scope:scopes.join(' '),resource:CHATGPT_PLAN.resource,state,nonce,code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')};
 if(issuedClientId===undefined)params.agent_name_hint='Paradise';
 for(const [k,v] of Object.entries(params))auth.searchParams.set(k,v);
 function cancel(){used=true;verifier=null}
 function acceptCallback(callback,{now:received=Date.now()}={}){
  ck(!used&&stamp(received)&&received>=now&&received-now<=ATTEMPT_TTL,'expired or consumed sign-in attempt');used=true;
  const challengeVerifier=verifier;verifier=null;
  ck(limit(callback,8192),'invalid callback');const u=new URL(callback);
  ck(u.protocol===redirect.protocol&&u.host===redirect.host&&u.pathname===redirect.pathname&&!u.username&&!u.password&&!u.hash,'callback URI mismatch');
  const q=u.searchParams;for(const k of new Set(q.keys()))ck(q.getAll(k).length===1&&['code','state','client_id','scope','error','error_description','iss'].includes(k),'ambiguous callback parameters');
  ck(equal(q.get('state'),state),'callback state mismatch');ck(!q.has('iss')||q.get('iss')===CHATGPT_PLAN.issuer,'callback issuer mismatch');ck(!q.has('error'),'authorization declined');
  const code=q.get('code'),provided=q.get('client_id');ck(clean(code,2048),'authorization code missing');
  const id=issuedClientId??provided;ck(client(id)&&(!issuedClientId||provided===null||provided===issuedClientId),'callback client ID mismatch');
  let consumed=false;
  function validateTokenResponse({tokenResponse:r,jwks,now:finished=Date.now()}={}){
   ck(!consumed&&stamp(finished)&&finished>=received&&finished-now<=ATTEMPT_TTL,'expired or consumed exchange');consumed=true;
   try{
    ck(r&&r.token_type==='Bearer'&&clean(r.id_token,32768)&&clean(r.access_token,32768)&&Number.isInteger(r.expires_in)&&r.expires_in>0&&r.expires_in<=3600&&limit(r.scope,1024),'invalid token response');
    const granted=r.scope.split(/ +/).filter(Boolean),g=new Set(granted);
    ck(granted.length<=16&&g.size===granted.length&&g.has('openid')&&g.has('resource.invoke')&&g.has('chatgpt.tokens.use.direct'),'ChatGPT plan permission not granted');
    ck(!g.has('offline_access')||clean(r.refresh_token,32768),'refresh credential missing');
    const identity=idClaims(r.id_token,{jwks,clientId:id,nonce,expectedSubject,now:finished});
    return Object.freeze({identity:Object.freeze(identity),clientId:id,hostId,scopes:Object.freeze([...g]),expiresAt:finished+r.expires_in*1000,sharing:true,credentials:Object.freeze({idToken:r.id_token,accessToken:r.access_token,refreshToken:g.has('offline_access')?r.refresh_token:null})});
   }catch{throw Error('ChatGPT plan token verification rejected')}
  }
  // Returned only to trusted host. Do not bridge authorization code/verifier or credentials to UI.
  return Object.freeze({url:CHATGPT_PLAN.token,method:'POST',body:new URLSearchParams({grant_type:'authorization_code',client_id:id,code,code_verifier:challengeVerifier,redirect_uri:redirect.href,resource:CHATGPT_PLAN.resource}).toString(),clientId:id,validateTokenResponse});
 }
 return Object.freeze({authorizationUrl:auth.href,acceptCallback,cancel});
}
export function listChatGPTPlanModels(value){
 ck(value&&Array.isArray(value.models)&&value.models.length<=512,'invalid model discovery response');
 const rows=value.models.filter(x=>x?.visibility==='list');const seen=new Set();
 return rows.map(x=>{ck(typeof x.slug==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(x.slug)&&limit(x.display_name,256)&&!seen.has(x.slug),'invalid or duplicate model');seen.add(x.slug);return {slug:x.slug,label:x.display_name}});
}
export function chatGPTPlanRequest({model,input,approved=false}={}){
 ck(approved===true&&typeof model==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(model)&&limit(input,MAX_TEXT)&&input.trim(),'approved text request required');
 // Preview forbids max_output_tokens. Host bounds time/bytes but cannot promise server token ceiling.
 return {url:CHATGPT_PLAN.responses,method:'POST',body:{model,input:[{role:'user',content:input}],store:false,stream:true}};
}
const benign=new Set(['response.created','response.in_progress','response.output_item.added','response.output_item.done','response.content_part.added','response.content_part.done','response.output_text.done','response.reasoning_summary_part.added','response.reasoning_summary_part.done','response.reasoning_summary_text.delta','response.reasoning_summary_text.done']);
const safeItem=x=>x&&['message','reasoning'].includes(x.type);
export async function parseChatGPTPlanStream(chunks,{signal}={}){
 let buf='',out='',bytes=0,completed=false;const decoder=new TextDecoder('utf-8',{fatal:true});
 function frame(block){
  let type;const data=[];
  for(const line of block.split(/\r?\n/)){if(!line||line.startsWith(':'))continue;if(line.startsWith('event:')){ck(type===undefined,'duplicate stream event');type=line.slice(6).trim()}else if(line.startsWith('data:'))data.push(line.slice(5).replace(/^ /,''));}
  if(!data.length)return;ck(!completed,'events after response completion');
  const e=JSON.parse(data.join('\n'));ck(e&&typeof e.type==='string'&&(!type||type===e.type),'stream event mismatch');
  if(e.type==='response.output_text.delta'){ck(typeof e.delta==='string','invalid text delta');out+=e.delta;ck(Buffer.byteLength(out)<=MAX_TEXT,'response text exceeds limit');return}
  if(e.type==='response.completed'){ck(e.response?.status==='completed'&&(!e.response.output||Array.isArray(e.response.output)&&e.response.output.every(safeItem)),'invalid terminal response');completed=true;return}
  ck(benign.has(e.type),'response failed or unsupported event');
  if(e.type.startsWith('response.output_item.'))ck(safeItem(e.item),'tool output denied');
  if(e.type.startsWith('response.content_part.'))ck(e.part?.type==='output_text','nontext response denied');
 }
 function drain(){for(;;){const m=/\r?\n\r?\n/.exec(buf);if(!m)break;frame(buf.slice(0,m.index));buf=buf.slice(m.index+m[0].length)}}
 try{
  for await(const chunk of chunks){ck(!signal?.aborted&&chunk instanceof Uint8Array,'response cancelled or invalid bytes');bytes+=chunk.byteLength;ck(bytes<=MAX_STREAM,'response stream exceeds limit');buf+=decoder.decode(chunk,{stream:true});drain()}
  buf+=decoder.decode();drain();ck(!buf.trim()&&completed&&!signal?.aborted&&out.trim(),'response did not complete');return {text:out};
 }catch{throw Error('ChatGPT plan response incomplete or rejected')}
}
