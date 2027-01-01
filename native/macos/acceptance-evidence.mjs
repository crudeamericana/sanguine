// Build/test operator only; never shipped or run by ordinary app startup.
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {open,lstat,readdir,realpath,readFile,writeFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
const MAX=512*1024**2,sha40=/^[a-f0-9]{40}$/,sha64=/^[a-f0-9]{64}$/;
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
export async function evidenceDirectory(dir,{empty=true}={}){
 if(!isAbsolute(dir)||await realpath(dir)!==dir)throw Error('Canonical evidence directory required');
 const st=await lstat(dir);
 if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o777)!==0o700)throw Error('Owner-only evidence directory required');
 if(empty&&(await readdir(dir)).length)throw Error('Evidence directory must be empty');
 return dir;
}
export async function verifyImageDigest(file,expected){
 if(!sha64.test(expected)||!isAbsolute(file)||await realpath(file)!==file)throw Error('Exact SHA-256 and canonical image path required');
 const before=await lstat(file);
 if(!before.isFile()||before.uid!==process.getuid()||before.size<1||before.size>MAX||(before.mode&0o777)!==0o600)throw Error('Invalid private image file');
 const input=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);let bytes=0;const hash=createHash('sha256');
 try{
  if(!same(before,await input.stat()))throw Error('Image changed before read');
  for await(const part of input.createReadStream({autoClose:false})){bytes+=part.length;if(bytes>before.size)throw Error('Image changed during read');hash.update(part)}
  if(bytes!==before.size||!same(before,await input.stat())||!same(before,await lstat(file))||hash.digest('hex')!==expected)throw Error('Image SHA-256 or bytes changed');
 }finally{await input.close()}
 return {sha256:expected,bytes};
}
export function verifyProvenance(value,source){
 if(!sha40.test(source)||!value||value.format!=='paradise.macos.build.v1'||value.source!==source||
    value.target!=='arm64-apple-macos15.0'||value.runtimeLock!=='RUNTIME-LOCK.json'||
    value.inputPath!=='canonical driver'||value.signing!=='ad-hoc private beta')throw Error('Exact canonical private build provenance required');
 return true;
}
export const MANUAL_GATES=Object.freeze(['clean-standard-account','finder-drag-install','finder-launch-offline','no-recipient-setup','canvas-mouse-keyboard-gestures','community-feed-profile-remix','agent-consent-and-no-unsent-transmission','search-keyboard-visibility','dark-light-focus-accessibility','quit-reopen-persistence','owner-observed-gatekeeper']);
export const METRIC_LIMITS=Object.freeze({coldLaunchP95ms:2000,warmActivationP95ms:200,inputP95ms:50,ordinaryFrameWorkP95ms:16.7,paletteP95ms:50,idleMeanCPUPercent:1});
export function manualTemplate(automatic){
 return {format:'paradise.macos.manual-acceptance.v1',source:automatic.source,imageSHA256:automatic.image.sha256,status:'pending',operatorAttestation:false,hardware:automatic.hardware,
  gatekeeperObservation:null,gates:Object.fromEntries(MANUAL_GATES.map(x=>[x,'pending'])),
  metrics:Object.fromEntries(Object.keys(METRIC_LIMITS).map(x=>[x,null])),
  evidence:{measurementMethod:null,workload:null,sampleCount:null,visualCaptures:null}};
}
export function validateManualAttestation(manual,automatic){
 if(!automatic||automatic.format!=='paradise.macos.automatic-acceptance.v1'||automatic.status!=='automated-proof-passed-manual-pending'||automatic.manualAcceptance!==false||!sha40.test(automatic.source)||!sha64.test(automatic.image?.sha256))throw Error('Actual automated receipt required');
 if(!manual||manual.format!=='paradise.macos.manual-acceptance.v1'||manual.source!==automatic.source||manual.imageSHA256!==automatic.image.sha256||JSON.stringify(manual.hardware)!==JSON.stringify(automatic.hardware))throw Error('Manual attestation is not bound to exact image/source/hardware');
 if(manual.status!=='recorded'||manual.operatorAttestation!==true)throw Error('Manual observations remain pending');
 if(!['accepted','blocked','warning-encountered'].includes(manual.gatekeeperObservation))throw Error('Actual Gatekeeper observation required');
 if(Object.keys(manual.gates??{}).length!==MANUAL_GATES.length||MANUAL_GATES.some(x=>manual.gates[x]!=='pass'))throw Error('Manual gates incomplete or failed');
 if(manual.gatekeeperObservation==='blocked')throw Error('Finder acceptance remains blocked');
 if(Object.keys(manual.metrics??{}).length!==Object.keys(METRIC_LIMITS).length)throw Error('Measurement set incomplete');
 for(const [key,max] of Object.entries(METRIC_LIMITS)){
  const v=manual.metrics[key];if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>max)throw Error('Measurement absent or outside target: '+key);
 }
 const e=manual.evidence;
 if(!e||typeof e.measurementMethod!=='string'||!e.measurementMethod.trim()||typeof e.workload!=='string'||!e.workload.trim()||!Number.isSafeInteger(e.sampleCount)||e.sampleCount<20||typeof e.visualCaptures!=='string'||!e.visualCaptures.trim())throw Error('Actual measurement and visual evidence references required');
 return {status:'operator-attested',independentlyVerified:false,source:manual.source,imageSHA256:manual.imageSHA256};
}
export async function writeAutomaticReceipt(dir,record){
 if(process.platform!=='darwin'||process.arch!=='arm64')throw Error('Native receipt requires actual Apple Silicon macOS');
 await evidenceDirectory(dir);
 if(!sha40.test(record.source)||!sha64.test(record.image?.sha256)||!Number.isSafeInteger(record.image?.bytes)||record.image.bytes<1||record.image.bytes>MAX||
    record.hardware?.arch!=='arm64'||!/^\d+\.\d+(?:\.\d+)?$/.test(record.hardware?.macos??'')||Number(record.hardware.macos.split('.')[0])<15||
    !/^[A-Za-z0-9,_ -]{1,96}$/.test(record.hardware?.model??'')||!Number.isSafeInteger(record.gatekeeperExit)||record.gatekeeperExit<0||record.gatekeeperExit>255||
    !Number.isSafeInteger(record.payload?.entries)||record.payload.entries<1||!Number.isSafeInteger(record.payload?.bytes)||record.payload.bytes<1)throw Error('Invalid native receipt metadata');
 const result={format:'paradise.macos.automatic-acceptance.v1',status:'automated-proof-passed-manual-pending',source:record.source,image:record.image,hardware:record.hardware,
  gatekeeperAssessment:record.gatekeeperExit===0?'accepted':'not-accepted',gatekeeperExit:record.gatekeeperExit,payload:record.payload,
  checks:['image-digest','read-only-mount-layout','exact-source-provenance','signed-app-inventory','native-arm64-load-audit','relocated-js-closure','network-denied-package-smoke','clean-launch-no-layout-write','operator-seeded-synthetic-layout-and-approved-widget-reopen','unchanged-image-and-signed-relocated-bytes'],
  manualAcceptance:false};
 await writeFile(join(dir,'automatic.json'),JSON.stringify(result,null,2)+'\n',{mode:0o600,flag:'wx'});
 await writeFile(join(dir,'manual-template.json'),JSON.stringify(manualTemplate(result),null,2)+'\n',{mode:0o600,flag:'wx'});
 return result;
}
async function json(path){return JSON.parse(await readFile(path,'utf8'))}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const [action,...args]=process.argv.slice(2);
  if(action==='preflight'&&args.length===4){const [image,sha,source,dir]=args;if(!sha40.test(source))throw Error('Exact source SHA required');await evidenceDirectory(dir);console.log(JSON.stringify(await verifyImageDigest(image,sha)))}
  else if(action==='provenance'&&args.length===2){verifyProvenance(await json(args[0]),args[1])}
  else if(action==='digest'&&args.length===2)console.log(JSON.stringify(await verifyImageDigest(...args)));
  else if(action==='receipt'&&args.length===8){const [dir,source,imageJSON,macos,model,gatekeeperExit,manifestPath,arch]=args;const inventory=await json(manifestPath);console.log(JSON.stringify(await writeAutomaticReceipt(dir,{source,image:JSON.parse(imageJSON),hardware:{arch,macos,model},gatekeeperExit:Number(gatekeeperExit),payload:{entries:inventory.entries.length,bytes:inventory.bytes}})))}
  else if(action==='manual'&&args.length===2)console.log(JSON.stringify(validateManualAttestation(await json(args[1]),await json(args[0]))));
  else throw Error('Invalid acceptance evidence arguments');
 }catch(e){console.error(e.message);process.exitCode=1}
}
