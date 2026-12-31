// Native QA-only fixed synthetic process. Never packaged/registered as provider.
import {STREAM_LIMITS,decodeStreamRequest} from './stream-contract.mjs';
import {syntheticStream} from './stream-fixture.mjs';
import {setTimeout as delay} from 'node:timers/promises';
async function readOne(input){
 let n=0;const chunks=[];
 for await(const bytes of input){
  n+=bytes.length;if(n>STREAM_LIMITS.requestBytes)throw Error('request limit');
  chunks.push(Buffer.from(bytes));
 }
 return Buffer.concat(chunks,n);
}
async function writeFrame(line){
 await new Promise((resolve,reject)=>process.stdout.write(line,error=>error?reject(error):resolve()));
}
async function run(args){
 // Idle control bridge is a test-only stand-in for the existing panel's
 // required ordinary bridge. It accepts no request and starts no provider.
 if(args.length===1&&args[0]==='--idle'){
  if((await readOne(process.stdin)).length)throw Error('legacy requests disabled in synthetic QA');
  return;
 }
 if(args.length!==3||args[0]!=='--turn')throw Error('invalid synthetic invocation');
 const expected={turnId:args[1],epoch:args[2]};
 const request=await readOne(process.stdin);
 decodeStreamRequest(request,expected); // exact approved text-only Send plus EOF
 for await(const line of syntheticStream(request,expected,{chunks:['Synthetic ','response — ','test only.'],waitForNext:(i,signal)=>delay(i===0?0:250,undefined,{signal}),deadlineMs:10000}))await writeFrame(line);
}
process.stdout.on('error',()=>{process.exitCode=1});
try{await run(process.argv.slice(2))}catch{process.exitCode=1}
