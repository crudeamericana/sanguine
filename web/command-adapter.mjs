// A read-only adapter for a trusted, operator-configured native board reader.
// The executable MUST fetch live node state, validate against the exact contract
// parameters and apply moderation before producing the public projection.
import {execFile} from 'node:child_process';
import {isAbsolute} from 'node:path';
import {promisify} from 'node:util';
const run=promisify(execFile);
export function createReadAdapter({executable,args=[]}) {
  if(typeof executable!=='string'||!isAbsolute(executable)||!Array.isArray(args)||args.some(a=>typeof a!=='string'))throw new Error('trusted absolute executable and fixed argument list required');
  const fixedArgs=[...args];
  async function fetchBoard({signal}={}) {
    const {stdout}=await run(executable,fixedArgs,{
      signal,timeout:4500,maxBuffer:262144,encoding:'utf8',
      env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8'},windowsHide:true
    });
    const view=JSON.parse(stdout);
    if(!view || !Array.isArray(view.posts))throw new Error('invalid reader output');
    return view;
  }
  return Object.freeze({
    async status(opts){await fetchBoard(opts);return {connected:true};},
    read:fetchBoard,
  });
}
