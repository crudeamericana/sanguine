// Run ONLY against a running isolated Freenet peer with an independently
// published signed, visible post. This script never writes network state.
import assert from 'node:assert/strict';
import {createReadAdapter} from './command-adapter.mjs';
import {createGateway,listenLoopback} from './server.mjs';
const [exe,node,wasm,params,expectedText]=process.argv.slice(2);
if(!expectedText||!/^127\.0\.0\.1:\d{1,5}$/.test(node??''))throw new Error('Usage: node web/live-check.mjs <absolute cli> <loopback node:port> <absolute wasm> <absolute params> <expected visible text>');
const adapter=createReadAdapter({executable:exe,args:['read',node,wasm,params]});
const direct=await adapter.read();
assert.ok(direct.posts.some(p=>p.text===expectedText),'expected signed post absent from independent native reader');
const port=Number(process.env.CHECK_PORT??8782);
const origin='http://127.0.0.1:'+port;
const server=createGateway({adapter,origin});
await new Promise((resolve,reject)=>{server.once('error',reject);listenLoopback(server,port).once('listening',resolve);});
try{
 const html=await fetch(origin+'/sanguine/');
 assert.equal(html.status,200);assert.match(await html.text(),/Sanguine/);
 const status=await fetch(origin+'/sanguine/api/status');assert.equal(status.status,200);
 assert.deepEqual(await status.json(),{connected:true,writeEnabled:false});
 const board=await fetch(origin+'/sanguine/api/board');assert.equal(board.status,200);
 const view=await board.json();assert.deepEqual(view.posts,direct.posts);
 assert.ok(view.posts.some(p=>p.text===expectedText));
 console.log('Live read-only gateway HTTP check passed; signed post matched independent native reader.');
}finally{await new Promise(resolve=>server.close(resolve));}
