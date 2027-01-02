// Operator-only partial diagnostic evidence. Never promotes manual acceptance.
import {readFile,lstat,realpath} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
const scopes=new Set(['palette-refresh-handler','canvas-preview-draw','literal-edit-handler','draft-status-draw','agent-status-draw','accepted-send-status-draw']);
const limit=1_048_576,nsMax=60_000_000_000;
export function parseUIProbeLog(text){
 if(typeof text!=='string'||Buffer.byteLength(text)>limit)throw Error('Bounded operator diagnostic log required');
 const measurements=[];
 for(const line of text.split('\n')){
  if(!line.startsWith('Paradise responsiveness ')&&!line.startsWith('QA startup main-entry to window displayIfNeeded '))continue;
  const launch=/^QA startup main-entry to window displayIfNeeded ns=(\d{1,11})$/.exec(line);
  if(measurements.length>=128)throw Error('Too many aggregate scopes');
  if(launch){const ns=Number(launch[1]);if(ns>nsMax)throw Error('Invalid launch sample');measurements.push({scope:'fixture-main-entry-to-displayIfNeeded',samples:1,p50ns:ns,p95ns:ns,maxns:ns,sustained:false});continue;}
  const m=/^Paradise responsiveness ([a-z-]+): retained=(\d{1,3}) p50_ns=(\d{1,11}) p95_ns=(\d{1,11}) max_ns=(\d{1,11})$/.exec(line);
  if(!m||!scopes.has(m[1]))throw Error('Unknown or malformed aggregate probe');
  const [samples,p50ns,p95ns,maxns]=m.slice(2).map(Number);
  if(samples<1||samples>256||p50ns>p95ns||p95ns>maxns||maxns>nsMax)throw Error('Invalid aggregate sample or ordering');
  measurements.push({scope:m[1],samples,p50ns,p95ns,maxns,sustained:samples>=20});
 }
 if(!measurements.length)throw Error('No diagnostic measurements');
 return {format:'paradise.macos.ui-probe-evidence.v1',status:'partial-internal-diagnostics',manualAcceptance:false,physicalInputLatencyVerified:false,modelTTFTVerified:false,measurements};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const [file]=process.argv.slice(2);if(process.argv.length!==3||!isAbsolute(file)||await realpath(file)!==file)throw Error('Canonical operator log path required');const st=await lstat(file);if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o777)!==0o600||st.size>limit)throw Error('Private bounded log required');console.log(JSON.stringify(parseUIProbeLog(await readFile(file,'utf8')),null,2));}catch(e){console.error(e.message);process.exitCode=1;}
}
