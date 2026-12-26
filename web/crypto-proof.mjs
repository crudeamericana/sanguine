// Node WebCrypto tests exact browser crypto module, HTTP gateway and live peer state.
// This does not exercise browser UI or IndexedDB.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {createGateway,listenLoopback} from './server.mjs';
import {createWriteAdapter} from './command-adapter.mjs';
import {createIdentity,recoverIdentity,signPost,hex} from './identity.js';
const [cli,wasm,a,b,params]=process.argv.slice(2);
const port=Number(process.env.CHECK_PORT??8783),origin='http://127.0.0.1:'+port;
const adapter=createWriteAdapter({executable:cli,node:a,wasm,params});
const server=createGateway({adapter,origin});
const call=(op,node)=>JSON.parse(execFileSync(cli,[op,node,wasm,params],{encoding:'utf8',timeout:30000}));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function awaitView(texts){
  for(let n=0;n<30;n++){
    try{const av=call('read',a),bv=call('read',b);
      if(texts.every(t=>av.posts.some(p=>p.text===t)&&bv.posts.some(p=>p.text===t))&&JSON.stringify(av)===JSON.stringify(bv))return av;
    }catch{}
    await wait(1000);
  }
  throw Error('independent peer did not recover signed posts');
}
const pass='synthetic local recovery phrase only 4759';
await new Promise((resolve,reject)=>{server.once('error',reject);listenLoopback(server,port).once('listening',resolve);});
try{
  assert.equal((await fetch(origin+'/sanguine/api/params')).status,503);
  const {identity,backup}=await createIdentity(pass);
  assert.equal(identity.privateKey.extractable,false);
  await assert.rejects(crypto.subtle.exportKey('jwk',identity.privateKey));
  const author=hex(identity.publicKey),raw=identity.publicKey;
  assert.ok(!JSON.stringify(backup).includes(pass));
  await assert.rejects(recoverIdentity(backup,'this is the wrong password'));
  writeFileSync(params,JSON.stringify({room_id:[...randomBytes(32)],moderator:raw,writers:[raw]}),{mode:0o600,flag:'wx'});
  assert.equal(call('init',a).initialized,true);
  const send=event=>fetch(origin+'/sanguine/api/posts',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(event)});
  const getParams=async()=>{const resp=await fetch(origin+'/sanguine/api/params');assert.equal(resp.status,200);return resp.json();};
  const first=await signPost(identity,await getParams(),'WebCrypto signed post through local gateway');
  const r1=await send(first);assert.equal(r1.status,201,await r1.text());
  const replay=await send(first);assert.equal(replay.status,201);
  const tampered={...first,text:'tampered'};assert.equal((await send(tampered)).status,422);
  await awaitView([first.text]);
  const restored=await recoverIdentity(JSON.parse(JSON.stringify(backup)),pass);
  assert.equal(hex(restored.publicKey),author);
  assert.equal(restored.privateKey.extractable,false);
  const second=await signPost(restored,await getParams(),'Recovered WebCrypto identity posts again');
  const r2=await send(second);assert.equal(r2.status,201,await r2.text());
  const visible=await awaitView([first.text,second.text]);
  assert.equal(visible.posts.length,2);
  assert.ok(visible.posts.every(p=>p.author===author));
  console.log('PASS: actual WebCrypto key creation + encrypted recovery, signed HTTP posts, tamper rejection, replay idempotency and two independent Freenet peers. Node WebCrypto; not Chromium/IndexedDB.');
}finally{await new Promise(resolve=>server.close(resolve));}
