// A read-only or fixed-operation adapter for a trusted native board CLI.
// Requests never control executable, arguments, environment or paths.
import {execFile,spawn} from 'node:child_process';
import {isAbsolute} from 'node:path';
import {promisify} from 'node:util';
const run=promisify(execFile);
const MAX_OUTPUT=262144;
const ENV={PATH:'/usr/bin:/bin',LANG:'C.UTF-8'};
export function createReadAdapter({executable,args=[]}) {
  if(typeof executable!=='string'||!isAbsolute(executable)||!Array.isArray(args)||args.some(a=>typeof a!=='string'))throw new Error('trusted absolute executable and fixed argument list required');
  const fixedArgs=[...args];
  async function command(argv,{signal}={}) {
    const {stdout}=await run(executable,argv,{signal,timeout:4500,maxBuffer:MAX_OUTPUT,encoding:'utf8',env:ENV,windowsHide:true});
    return JSON.parse(stdout);
  }
  async function fetchBoard(opts) {
    const view=await command(fixedArgs,opts);
    if(!view || !Array.isArray(view.posts))throw new Error('invalid reader output');
    return view;
  }
  return Object.freeze({async status(opts){await fetchBoard(opts);return {connected:true};},read:fetchBoard});
}
function submitCommand(executable,args,envelope,{signal}={}){
  const input=JSON.stringify(envelope);
  if(Buffer.byteLength(input)>16384)throw new Error('bounded submission required');
  return new Promise((resolve,reject)=>{
    const proc=spawn(executable,args,{signal,timeout:4500,env:ENV,stdio:['pipe','pipe','ignore'],windowsHide:true});
    const parts=[];let size=0;
    proc.stdout.on('data',chunk=>{size+=chunk.length;if(size>MAX_OUTPUT){proc.kill();reject(new Error('native reply too large'));}else parts.push(chunk);});
    proc.on('error',reject);
    proc.stdin.on('error',reject);
    proc.on('close',(code)=>{
      if(code!==0){resolve({accepted:false});return;}
      try{resolve(JSON.parse(Buffer.concat(parts).toString('utf8')));}catch(err){reject(err);}
    });
    proc.stdin.end(input);
  });
}
export function createBoardAdapter({executable,node,wasm,params}){
  if(![executable,wasm,params].every(p=>typeof p==='string'&&isAbsolute(p))||!/^127\.0\.0\.1:\d{1,5}$/.test(node))throw new Error('invalid board adapter configuration');
  const args=[node,wasm,params];
  const reader=createReadAdapter({executable,args:['read',...args]});
  return Object.freeze({...reader,
    async params({signal}={}) {
      const {stdout}=await run(executable,['params',...args],{signal,timeout:4500,maxBuffer:MAX_OUTPUT,encoding:'utf8',env:ENV});
      return JSON.parse(stdout);
    },
    submit(envelope,opts){return submitCommand(executable,['submit',...args],envelope,opts);}
  });
}
export const createWriteAdapter=createBoardAdapter;
