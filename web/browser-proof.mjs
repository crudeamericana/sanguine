// Actual Chromium test of synthetic user enrollment, recovery, and real peer writes.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {writeFileSync,readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {dirname,join} from 'node:path';
import {createGateway,listenLoopback} from './server.mjs';
import {createWriteAdapter} from './command-adapter.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const [cli,wasm,a,b,params]=process.argv.slice(2);
const browserPath=process.env.SANGUINE_CHROMIUM??'/usr/bin/chromium';
const port=Number(process.env.CHECK_PORT??8783),origin='http://127.0.0.1:'+port;
const adapter=createWriteAdapter({executable:cli,node:a,wasm,params});
const server=createGateway({adapter,origin});
const call=(op,node)=>JSON.parse(execFileSync(cli,[op,node,wasm,params],{encoding:'utf8',timeout:30000}));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function awaitView(texts) {
  for(let n=0;n<30;n++){
    try{const av=call('read',a),bv=call('read',b);
      if(texts.every(t=>av.posts.some(p=>p.text===t)&&bv.posts.some(p=>p.text===t))&&JSON.stringify(av)===JSON.stringify(bv))return av;
    }catch{}
    await wait(1000);
  }
  throw Error('independent peer did not recover browser posts');
}
const pass='synthetic local recovery phrase only 4759';
const backup=join(dirname(params),'test-recovery.json');
const requests=[];
async function blockExternal(context) {
  await context.route('**/*',r=>{
    if(!r.request().url().startsWith(origin+'/'))return r.abort();
    const req=r.request();
    if(req.method()==='POST')requests.push({url:req.url(),body:req.postData()});
    return r.continue();
  });
}
async function publish(page,text){
  await page.locator('#refresh').click();
  await page.waitForFunction(()=>!document.querySelector("#publish")?.disabled);
  await page.locator('#post-text').fill(text);
  const response=page.waitForResponse(r=>r.url()===origin+'/sanguine/api/posts'&&r.request().method()==='POST');
  await page.locator('#publish').click();
  const result=await response;
  assert.equal(result.status(),201,await result.text());
  await page.waitForFunction(()=>document.querySelector("#post-result")?.textContent?.includes("accepted"));
}
let browser;
await new Promise((resolve,reject)=>{server.once('error',reject);listenLoopback(server,port).once('listening',resolve);});
try {
  browser=await chromium.launch({executablePath:browserPath,headless:true});
  const c1=await browser.newContext({acceptDownloads:true});
  await blockExternal(c1);
  const page=await c1.newPage();
  await page.goto(origin+'/sanguine/');
  await page.locator('#recovery-password').fill(pass);
  await page.locator('#recovery-confirm').fill(pass);
  await page.locator('#create-identity').click();
  await page.locator('#download-backup').waitFor({state:'visible'});
  const dl=page.waitForEvent('download');
  await page.locator('#download-backup').click();
  await (await dl).saveAs(backup);
  await page.locator('#save-identity').click();
  await page.waitForFunction(()=>/^[0-9a-f]{64}$/.test(document.querySelector('#public-key')?.textContent?.trim()??''));
  const author=(await page.locator('#public-key').textContent()).trim();
  await page.reload();
  await page.waitForFunction(key=>document.querySelector('#public-key')?.textContent?.trim()===key,author);
  console.log('PASS: browser generated identity, encrypted backup, same local key after reload.');
  const raw=[...Buffer.from(author,'hex')];
  writeFileSync(params,JSON.stringify({room_id:[...randomBytes(32)],moderator:raw,writers:[raw]}),{mode:0o600,flag:'wx'});
  assert.equal(call('init',a).initialized,true);
  await publish(page,'Hello from the actual Sanguine browser');
  await awaitView(['Hello from the actual Sanguine browser']);
  assert.ok(!readFileSync(backup,'utf8').includes(pass));
  await c1.close();
  const c2=await browser.newContext({acceptDownloads:true});
  await blockExternal(c2);
  const recovered=await c2.newPage();
  await recovered.goto(origin+'/sanguine/');
  await recovered.locator('#recovery-file').setInputFiles(backup);
  await recovered.locator('#import-password').fill(pass);
  await recovered.locator('#import-identity').click();
  await recovered.waitForFunction(key=>document.querySelector('#public-key')?.textContent?.trim()===key,author);
  console.log('PASS: independent browser context restored exact public key using encrypted backup.');
  await publish(recovered,'Recovered browser identity posts again');
  const view=await awaitView(['Hello from the actual Sanguine browser','Recovered browser identity posts again']);
  assert.equal(view.posts.length,2);
  assert.ok(view.posts.every(p=>p.author===author));
  assert.equal(requests.length,2);
  for(const {url,body} of requests){
    assert.equal(url,origin+'/sanguine/api/posts');
    assert.ok(!body.includes(pass));
    const event=JSON.parse(body);
    assert.deepEqual(Object.keys(event).sort(),['author','kind','seq','signature','target','text']);
    assert.equal(event.signature.length,64);
    assert.equal(event.kind,'post');
  }
  console.log('PASS: real Chromium signed posts crossed independent Freenet peers; recovery kept attribution; only public event envelopes transmitted.');
  await c2.close();
} finally { await browser?.close(); await new Promise(resolve=>server.close(resolve)); }
