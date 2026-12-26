import { createGateway, listenLoopback } from './server.mjs';
import { createReadAdapter } from './command-adapter.mjs';
import {isAbsolute} from 'node:path';
const port=Number(process.env.PORT??8780);
if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('invalid port');
// Operator-only settings; every request uses identical fixed reader arguments.
const {SANGUINE_BOARD_READER:exe,SANGUINE_NODE:node,SANGUINE_WASM:wasm,SANGUINE_PARAMS:params}=process.env;
let adapter;
if([exe,node,wasm,params].some(x=>x!==undefined)){
  if(!exe||!node||!wasm||!params || !isAbsolute(exe)||!isAbsolute(wasm)||!isAbsolute(params))throw new Error('all reader settings and absolute paths required');
  const match=/^127\.0\.0\.1:(\d{1,5})$/.exec(node);
  if(!match||Number(match[1])<1024||Number(match[1])>65535)throw new Error('loopback node endpoint required');
  adapter=createReadAdapter({executable:exe,args:['read',node,wasm,params]});
}
const server=createGateway({adapter,origin:'http://127.0.0.1:'+port});
listenLoopback(server,port);
