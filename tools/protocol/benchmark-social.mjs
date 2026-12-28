// Disposable QA only: fixed artificial Ed25519 key; never a user identity.
// Usage: node tools/protocol/benchmark-social.mjs <source-checkout>
import {createPrivateKey,createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const source=process.argv[2]??'.';
const {createSocialGraph}=await import(pathToFileURL(resolve(source,'packages/social-network/graph.mjs')));
const {signEnvelope}=await import(pathToFileURL(resolve(source,'packages/social-network/core.mjs')));
const privateKey=createPrivateKey({format:'der',type:'pkcs8',key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,23)])});
const nonce=i=>i.toString(16).padStart(32,'0');
const records=[signEnvelope(privateKey,'identity.register',{type:'external-human'},nonce(0)),...Array.from({length:64},(_,i)=>signEnvelope(privateKey,'feed.post',{text:'Synthetic test post '+i},nonce(i+1)))];
const stats=[];let outputHash;
for(let trial=0;trial<5;trial++){
 const graph=createSocialGraph(),start=performance.now();
 for(const event of records)graph.submit(event);
 const feed=graph.feed(null,{limit:100}),duration=performance.now()-start;
 if(feed.items.length!==64)throw Error('output mismatch');
 const hash=createHash('sha256').update(JSON.stringify(feed)).digest('hex');
 if(outputHash&&hash!==outputHash)throw Error('inconsistent output');
 outputHash=hash;if(trial)stats.push(duration);
}
stats.sort((a,b)=>a-b);
console.log(JSON.stringify({signedRecords:records.length,feedOutputHash:outputHash,medianMs:(stats[1]+stats[2])/2,measuredMs:stats}));
