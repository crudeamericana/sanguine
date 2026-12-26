// Actual browser verification of the trusted declarative renderer, synthetic inputs only.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {AppStore} from './store.mjs';
import {makePackage} from './protocol.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'sanguine-widget-proof-'));
const store=new AppStore(root);
const pack=makePackage({id:'safe-widget',version:'1.0.0',title:'Safe widget',license:'MIT',blocks:[{type:'text',text:'<img src=x onerror=alert(1)>'},{type:'value',label:'Count',resource:'sample-count'}],resources:['sample-count']});
const p=store.inspect(pack);store.install(pack,{digest:p.digest,resources:p.resources});
const projection=store.render('safe-widget',new Map([['sample-count','42'],['private-data','do not expose']]));
const csp="default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'";
const routes=new Map([
 ['/',{type:'text/html; charset=utf-8',body:'<!doctype html><html lang="en"><meta charset="utf-8"><title>Widget proof</title><main id="widget"></main><script type="module" src="/app.js"></script></html>'}],
 ['/render.mjs',{type:'text/javascript',body:fs.readFileSync(new URL('./render-dom.mjs',import.meta.url))}],
 ['/app.js',{type:'text/javascript',body:'import {mountWidget} from "./render.mjs"; const r=await fetch("/view"); if(!r.ok)throw Error("view failed"); mountWidget(document.getElementById("widget"),await r.json());'}],
 ['/view',{type:'application/json',body:JSON.stringify(projection)}],
]);
const server=http.createServer((req,res)=>{const r=routes.get(req.url);res.writeHead(r?200:404,{'content-type':r?.type??'text/plain','content-security-policy':csp,'cache-control':'no-store','x-content-type-options':'nosniff'});res.end(r?.body??'not found');});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
let browser;
try{
 const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({executablePath:process.env.SANGUINE_CHROMIUM??'/usr/bin/chromium',headless:true});
 const context=await browser.newContext();
 await context.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 const page=await context.newPage();await page.goto(origin+'/');
 await page.getByRole('heading',{name:'Safe widget'}).waitFor();
 assert.equal(await page.locator('main img').count(),0);
 assert.equal(await page.locator('main p').nth(0).textContent(),'<img src=x onerror=alert(1)>');
 assert.equal(await page.locator('main p').nth(1).textContent(),'Count: 42');
 assert.ok(!(await page.locator('main').innerText()).includes('do not expose'));
 console.log('PASS: real Chrome rendered approved bounded widget as literal accessible text, without HTML injection or ungranted data');
 await context.close();
}finally{await browser?.close();await new Promise(r=>server.close(r));fs.rmSync(root,{recursive:true,force:true});}
