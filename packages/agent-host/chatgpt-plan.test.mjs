import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {createChatGPTPlanAttempt,chatGPTPlanRequest,parseChatGPTPlanStream,listChatGPTPlanModels,CHATGPT_PLAN} from './chatgpt-plan.mjs';
const now=1800000000000,hostId='urn:uuid:123e4567-e89b-42d3-a456-426614174000',redirectUri='http://127.0.0.1:1455/auth/callback';
const keypair=generateKeyPairSync('rsa',{modulusLength:2048}),jwk={...keypair.publicKey.export({format:'jwk'}),kid:'fixture-key',alg:'RS256',use:'sig'},jwks={keys:[jwk]};
const build=(patch={})=>createChatGPTPlanAttempt({hostId,redirectUri,approved:true,eligibleLocal:true,now,...patch});
const callback=(attempt,patch={})=>{const q=new URL(attempt.authorizationUrl).searchParams;return redirectUri+'?'+new URLSearchParams({state:q.get('state'),code:'fixture-code',client_id:'oaiapp_fixture',...patch})};
const token=(nonce,patch={},key=keypair.privateKey)=>{
 const body={iss:CHATGPT_PLAN.issuer,aud:'oaiapp_fixture',nonce,sub:'fixture-sub',iat:Math.floor(now/1000),exp:Math.floor(now/1000)+600,...patch};
 const a=Buffer.from(JSON.stringify({alg:'RS256',kid:'fixture-key'})).toString('base64url'),b=Buffer.from(JSON.stringify(body)).toString('base64url');return a+'.'+b+'.'+sign('RSA-SHA256',Buffer.from(a+'.'+b),key).toString('base64url');
};
const response=(attempt,patch={},claims={},key=keypair.privateKey)=>({token_type:'Bearer',id_token:token(new URL(attempt.authorizationUrl).searchParams.get('nonce'),claims,key),access_token:'synthetic-token',refresh_token:'synthetic-refresh',expires_in:3600,scope:'openid email profile offline_access resource.invoke chatgpt.tokens.use.direct',...patch});
test('explicit local eligibility, exact loopback, unique PKCE state and one-use callback',()=>{
 assert.throws(()=>build({approved:false}),/eligible/);assert.throws(()=>build({eligibleLocal:false}),/eligible/);assert.throws(()=>build({redirectUri:'http://localhost:1455/auth/callback'}),/loopback/);
 const a=build(),b=build(),q=new URL(a.authorizationUrl).searchParams,qq=new URL(b.authorizationUrl).searchParams;assert.notEqual(q.get('state'),qq.get('state'));assert.notEqual(q.get('nonce'),qq.get('nonce'));
 assert.equal(q.get('client_id'),'dynamic_agent_client');assert.equal(q.get('agent_name_hint'),'Paradise');assert.equal(q.get('ext_agent_host_id'),hostId);
 const e=a.acceptCallback(callback(a),{now:now+1}),body=new URLSearchParams(e.body);assert.equal(e.url,CHATGPT_PLAN.token);assert.equal(body.get('client_id'),'oaiapp_fixture');assert.equal(body.get('redirect_uri'),redirectUri);assert.ok(!body.has('client_secret'));assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),q.get('code_challenge'));assert.throws(()=>a.acceptCallback(callback(a),{now:now+2}),/consumed/);
});
test('wrong state, duplicate callback parameters, changed URI, expiry and reconnect client mismatch fail closed',()=>{
 let a=build();assert.throws(()=>a.acceptCallback(callback(a,{state:'wrong'}),{now}),/state/);assert.throws(()=>a.acceptCallback(callback(a),{now}),/consumed/);
 a=build();assert.throws(()=>a.acceptCallback(callback(a)+'&code=again',{now}),/ambiguous/);a=build();assert.throws(()=>a.acceptCallback(callback(a).replace('1455','1456'),{now}),/URI/);
 a=build();assert.throws(()=>a.acceptCallback(callback(a),{now:now+600001}),/expired/);
 a=build({issuedClientId:'oaiapp_registered',expectedSubject:'fixture-sub'});assert.throws(()=>a.acceptCallback(callback(a),{now}),/client ID/);
});
test('actual RSA signature verifies issuer, client, nonce, subject, granted scopes; token validation one-use',()=>{
 const a=build(),e=a.acceptCallback(callback(a),{now}),r=e.validateTokenResponse({tokenResponse:response(a),jwks,now});
 assert.equal(r.identity.subject,'fixture-sub');assert.equal(r.clientId,'oaiapp_fixture');assert.equal(r.sharing,true);assert.equal(r.expiresAt,now+3600000);assert.throws(()=>e.validateTokenResponse({tokenResponse:response(a),jwks,now}),/consumed/);
 for(const claims of [{nonce:'wrong'},{aud:'oaiapp_other'},{iss:'https://evil.invalid'},{exp:Math.floor(now/1000)-1},{sub:''},{nbf:Math.floor(now/1000)+1}]){
  const x=build(),exchange=x.acceptCallback(callback(x),{now});assert.throws(()=>exchange.validateTokenResponse({tokenResponse:response(x,{},claims),jwks,now}),/verification rejected/)
 }
 const x=build(),exchange=x.acceptCallback(callback(x),{now});assert.throws(()=>exchange.validateTokenResponse({tokenResponse:response(x,{scope:'openid profile email'}),jwks,now}),/verification rejected/);
 const wrongKey=generateKeyPairSync('rsa',{modulusLength:2048}).privateKey,k=build(),ke=k.acceptCallback(callback(k),{now});assert.throws(()=>ke.validateTokenResponse({tokenResponse:response(k,{}, {},wrongKey),jwks,now}),/verification rejected/);
 const dup=build(),de=dup.acceptCallback(callback(dup),{now});assert.throws(()=>de.validateTokenResponse({tokenResponse:response(dup),jwks:{keys:[jwk,jwk]},now}),/verification rejected/);
 const y=build(),ey=y.acceptCallback(callback(y),{now});assert.throws(()=>ey.validateTokenResponse({tokenResponse:response(y),jwks:{keys:[]},now}),/verification rejected/);
 const z=build({issuedClientId:'oaiapp_fixture',expectedSubject:'other-user'}),ez=z.acceptCallback(callback(z),{now});assert.throws(()=>ez.validateTokenResponse({tokenResponse:response(z),jwks,now}),/verification rejected/);
});
const bytes=(...s)=>s.map(x=>Buffer.from(x));const frame=x=>'event: '+x.type+'\ndata: '+JSON.stringify(x)+'\n\n';
const delta=text=>frame({type:'response.output_text.delta',delta:text}),done=frame({type:'response.completed',response:{status:'completed',output:[{type:'message'}]}});
test('text-only inference contract; streamed UTF8 split and completed-only responses',async()=>{
 const req=chatGPTPlanRequest({model:'gpt-test',input:'hello',approved:true});assert.deepEqual(req.body,{model:'gpt-test',input:[{role:'user',content:'hello'}],store:false,stream:true});assert.equal(req.url,CHATGPT_PLAN.responses);assert.throws(()=>chatGPTPlanRequest({model:'gpt-test',input:'hello'}),/approved/);
 const all=Buffer.from(delta('Hello 🌴')+done);assert.deepEqual(await parseChatGPTPlanStream([all.subarray(0,81),all.subarray(81)]),{text:'Hello 🌴'});
 for(const bad of [delta('partial'),delta('x')+frame({type:'response.failed'}),delta('x')+frame({type:'response.output_item.added',item:{type:'function_call'}})+done,done+delta('after'),delta('x'.repeat(8193))+done])await assert.rejects(parseChatGPTPlanStream(bytes(bad)),/incomplete or rejected/);
});
test('model discovery follows visible account model rows only',()=>{
 assert.deepEqual(listChatGPTPlanModels({models:[{slug:'gpt-one',display_name:'One',visibility:'list'},{slug:'hidden',display_name:'Hidden',visibility:'hidden'}]}),[{slug:'gpt-one',label:'One'}]);
 assert.throws(()=>listChatGPTPlanModels({models:[{slug:'gpt-one',display_name:'One',visibility:'list'},{slug:'gpt-one',display_name:'Duplicate',visibility:'list'}]}),/duplicate/);
});
