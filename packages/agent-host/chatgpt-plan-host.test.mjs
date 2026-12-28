import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {createChatGPTPlanHost,openKeychainPlanStore} from './chatgpt-plan-host.mjs';
import {CHATGPT_PLAN} from './chatgpt-plan.mjs';
const kp=generateKeyPairSync('rsa',{modulusLength:2048}),jwks={keys:[{...kp.publicKey.export({format:'jwk'}),kid:'fixture',use:'sig',alg:'RS256'}]};
const scope='openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const jwt=(nonce,client,now)=>{const a=Buffer.from(JSON.stringify({alg:'RS256',kid:'fixture'})).toString('base64url'),b=Buffer.from(JSON.stringify({iss:CHATGPT_PLAN.issuer,aud:client,nonce,sub:'synthetic-subject',iat:Math.floor(now/1000),exp:Math.floor(now/1000)+600})).toString('base64url');return a+'.'+b+'.'+sign('RSA-SHA256',Buffer.from(a+'.'+b),kp.privateKey).toString('base64url')};
const frame=x=>'data: '+JSON.stringify(x)+'\n\n';
async function wait(host,state){for(let i=0;i<100;i++){let v=await host.status();if(v.state===state)return v;await new Promise(r=>setTimeout(r,10))}throw Error('state not reached: '+state)}
test('actual disposable loopback callback, synthetic official exchange, protected-store boundary, model and rotated refresh, signout',async()=>{
 let stored=null,clock=1800000000000,nonce,client='oaiapp_fixture',q,calls=[],revocation=true;
 const store={async get(){return structuredClone(stored)},async set(v){stored=structuredClone(v)},async close(){}};
 const transport=async(url,opt)=>{calls.push({url,method:opt.method,headers:opt.headers,body:opt.body});assert.equal(opt.redirect,'error');
  if(url===CHATGPT_PLAN.jwks)return Response.json(jwks);
  if(url===CHATGPT_PLAN.token){const b=new URLSearchParams(opt.body);assert.equal(b.get('client_id'),client);assert.equal(b.get('resource'),CHATGPT_PLAN.resource);
   if(b.get('grant_type')==='authorization_code'){assert.equal(createHash('sha256').update(b.get('code_verifier')).digest('base64url'),q.get('code_challenge'));assert.equal(b.get('redirect_uri'),q.get('redirect_uri'));return Response.json({token_type:'Bearer',id_token:jwt(nonce,client,clock),access_token:'synthetic-access-one',refresh_token:'synthetic-refresh-one',expires_in:3600,scope})}
   assert.equal(b.get('grant_type'),'refresh_token');assert.equal(b.get('refresh_token'),'synthetic-refresh-one');return Response.json({token_type:'Bearer',access_token:'synthetic-access-two',refresh_token:'synthetic-refresh-two',expires_in:3600,scope})
  }
  if(url===CHATGPT_PLAN.models){assert.match(opt.headers.authorization,/Bearer synthetic-access-/);return Response.json({models:[{slug:'fixture',display_name:'Fixture',visibility:'list'},{slug:'hidden',display_name:'Hidden',visibility:'hidden'}]})}
  if(url===CHATGPT_PLAN.responses){assert.equal(opt.headers.authorization,'Bearer synthetic-access-two');assert.deepEqual(JSON.parse(opt.body),{model:'fixture',input:[{role:'user',content:'Hello'}],store:false,stream:true});return new Response(frame({type:'response.output_text.delta',delta:'Synthetic plan reply'})+frame({type:'response.completed',response:{status:'completed',output:[{type:'message'}]}}),{headers:{'content-type':'text/event-stream'}})}
  if(url==='https://auth.openai.com/api/accounts/oauth/revoke'){assert.equal(new URLSearchParams(opt.body).get('token'),'synthetic-refresh-two');return new Response('',{status:revocation?200:503})}
  throw Error('unexpected endpoint')
 };
 let host=createChatGPTPlanHost({store,transport,now:()=>clock});
 try{
  await assert.rejects(host.begin({approved:true}),/refused/);assert.equal(calls.length,0);
  const a=await host.begin({approved:true,eligibleLocal:true});q=new URL(a.authorizationUrl).searchParams;nonce=q.get('nonce');assert.equal(q.get('client_id'),'dynamic_agent_client');
  assert.equal(calls.length,0);assert.ok(stored.hostId.startsWith('urn:uuid:'));const cb=q.get('redirect_uri')+'?'+new URLSearchParams({code:'fixture-code',state:q.get('state'),client_id:client,iss:CHATGPT_PLAN.issuer});
  const browser=await fetch(cb);assert.equal(browser.status,200);assert.equal(await browser.text(),'Return to Paradise to see your sign-in status.');
  const v=await wait(host,'connected');assert.equal(v.accounts[0].connected,true);assert.ok(!JSON.stringify(v).includes('synthetic-access'));assert.equal(stored.accounts[0].credentials.accessToken,'synthetic-access-one');
  await host.close();host=createChatGPTPlanHost({store,transport,now:()=>clock});assert.equal((await host.status()).accounts.length,1);
  await host.select({accountId:client,approved:true});assert.deepEqual(await host.discover({approved:true}),[{slug:'fixture',label:'Fixture'}]);
  await assert.rejects(host.turn({model:'hidden',input:'Hello',approved:true}));await assert.rejects(host.turn({model:'fixture',input:'Hello'}));
  clock+=3600000;assert.equal(await host.turn({model:'fixture',input:'Hello',approved:true}),'Synthetic plan reply');assert.equal(stored.accounts[0].credentials.refreshToken,'synthetic-refresh-two');
  revocation=false;const signedOut=await host.signOut({accountId:client,approved:true});assert.equal(signedOut.remoteRevoked,false);assert.equal(stored.accounts[0].credentials,null);assert.equal(stored.accounts[0].clientId,client);
  await assert.rejects(host.turn({model:'fixture',input:'Hello',approved:true}));assert.equal(calls.filter(x=>x.url===CHATGPT_PLAN.responses).length,1);
 }finally{await host.close()}
});
test('wrong callback state consumes attempt with no token exchange; explicit cancel closes listener',async()=>{
 let stored=null,calls=0;const host=createChatGPTPlanHost({store:{get:async()=>stored,set:async x=>{stored=x}},transport:async()=>{calls++;throw Error('never')}});
 try{const a=await host.begin({approved:true,eligibleLocal:true}),q=new URL(a.authorizationUrl).searchParams;
  await fetch(q.get('redirect_uri')+'?code=fake&state=wrong&client_id=oaiapp_fixture');await wait(host,'sign-in-failed');assert.equal(calls,0);
  const b=await host.begin({approved:true,eligibleLocal:true});host.cancel();assert.equal((await host.status()).state,'sign-in-cancelled');await assert.rejects(fetch(new URL(b.authorizationUrl).searchParams.get('redirect_uri')+'?code=never'));
 }finally{await host.close()}
});

test('private helper pipe and exclusive per-owner credential lease using a synthetic disposable helper',async()=>{
 const {mkdtemp,writeFile,chmod,realpath,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const d=await realpath(await mkdtemp(join(tmpdir(),'paradise-plan-helper-'))),helper=join(d,'helper'),f=join(d,'synthetic.json');let store;
 try{
  const mock='#!'+process.execPath+'\nconst fs=require("node:fs");let s="";process.stdin.on("data",x=>s+=x);process.stdin.on("end",()=>{const q=JSON.parse(s);if(q.command==="get")process.stdout.write(JSON.stringify({ok:true,record:fs.existsSync('+JSON.stringify(f)+')?JSON.parse(fs.readFileSync('+JSON.stringify(f)+',"utf8")):null})+"\\n");else if(q.command==="set"){fs.writeFileSync('+JSON.stringify(f)+',JSON.stringify(q.record),{mode:0o600});process.stdout.write(JSON.stringify({ok:true})+"\\n")}else process.exitCode=1});';
  await writeFile(helper,mock,{mode:0o700});store=await openKeychainPlanStore({root:d,helper});assert.equal(await store.get(),null);
  const record={version:1,hostId:'urn:uuid:123e4567-e89b-42d3-a456-426614174000',accounts:[]};await store.set(record);assert.deepEqual(await store.get(),record);
  await assert.rejects(openKeychainPlanStore({root:d,helper}));await store.close();store=await openKeychainPlanStore({root:d,helper});assert.deepEqual(await store.get(),record);
 }finally{await store?.close();await rm(d,{recursive:true,force:true})}
});
test('cancelled exchange remains exclusive until it settles, never writes credentials or replaces newer state',async()=>{
 let stored=null,entered,release;const began=new Promise(r=>entered=r),blocked=new Promise(r=>release=r);
 const host=createChatGPTPlanHost({store:{get:async()=>stored,set:async x=>{stored=structuredClone(x)}},transport:async()=>{entered();await blocked;throw Error('cancelled fixture')}});
 try{const start=await host.begin({approved:true,eligibleLocal:true}),q=new URL(start.authorizationUrl).searchParams;
  await fetch(q.get('redirect_uri')+'?'+new URLSearchParams({state:q.get('state'),code:'fixture-code',client_id:'oaiapp_fixture'}));await began;
  assert.equal(host.cancel(),true);assert.equal((await host.status()).state,'sign-in-cancelled');await assert.rejects(host.begin({approved:true,eligibleLocal:true}),/refused/);
  release();await new Promise(r=>setTimeout(r,20));assert.equal((await host.status()).state,'sign-in-cancelled');assert.deepEqual(stored.accounts,[]);
  await host.begin({approved:true,eligibleLocal:true});host.cancel();
 }finally{release();await host.close()}
});
test('credential commit cannot falsely report cancellation, and model discovery returns no mutable authority',async()=>{
 let stored=null,q,started,release,writeCount=0;const entered=new Promise(r=>started=r),blocked=new Promise(r=>release=r),clock=1800000000000,client='oaiapp_fixture';
 const host=createChatGPTPlanHost({now:()=>clock,store:{get:async()=>stored,set:async x=>{if(++writeCount===2){started();await blocked}stored=structuredClone(x)}},transport:async(url)=>{
 if(url===CHATGPT_PLAN.token)return Response.json({token_type:'Bearer',id_token:jwt(q.get('nonce'),client,clock),access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_in:3600,scope});if(url===CHATGPT_PLAN.jwks)return Response.json(jwks);
 if(url===CHATGPT_PLAN.models)return Response.json({models:[{slug:'fixture',display_name:'Fixture',visibility:'list'}]});throw Error('unexpected')
 }});
 try{const start=await host.begin({approved:true,eligibleLocal:true});q=new URL(start.authorizationUrl).searchParams;await fetch(q.get('redirect_uri')+'?'+new URLSearchParams({state:q.get('state'),code:'fixture-code',client_id:client}));await entered;
  assert.equal(host.cancel(),false);assert.equal((await host.status()).state,'exchanging');release();await wait(host,'connected');const models=await host.discover({approved:true});models[0].slug='unreviewed';assert.equal((await host.status()).models[0].slug,'fixture');await assert.rejects(host.turn({model:'unreviewed',input:'no',approved:true}),/refused/)
 }finally{release();await host.close()}
});
