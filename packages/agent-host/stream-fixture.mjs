// Deterministic, test-only synthetic producer; unshipped, not a model adapter.
// Pull-driven async generator naturally provides one-frame backpressure.
import {STREAM_LIMITS,decodeStreamRequest,encodeStreamFrame,completedProof} from './stream-contract.mjs';
const valid=(s)=>typeof s==='string'&&s.isWellFormed()&&s.length>0&&Buffer.byteLength(s)<=STREAM_LIMITS.deltaBytes;
function interruptible(wait,signal){
 if(signal.aborted)return Promise.reject(Error('fixture stopped'));
 return new Promise((resolve,reject)=>{
  const cancel=()=>reject(Error('fixture stopped'));signal.addEventListener('abort',cancel,{once:true});
  // Test hook, not a provider call. Observe both settlement/rejection.
  Promise.resolve().then(()=>{if(signal.aborted)throw Error('fixture stopped');return wait()}).then(resolve,reject).finally(()=>signal.removeEventListener('abort',cancel));
 });
}
export async function* syntheticStream(requestBytes,expected,{chunks,waitForNext=()=>{},signal,deadlineMs=STREAM_LIMITS.deadlineMs}={}){
 const r=decodeStreamRequest(requestBytes,expected); // no output before exact approved Send
 if(!Array.isArray(chunks)||chunks.length<1||chunks.length>STREAM_LIMITS.frames-2||Reflect.ownKeys(chunks).length!==chunks.length+1||Array.from(chunks).some(x=>!valid(x))||
    typeof waitForNext!=='function'||(signal!==undefined&&!(signal instanceof AbortSignal))||!Number.isSafeInteger(deadlineMs)||deadlineMs<1||deadlineMs>STREAM_LIMITS.deadlineMs)throw Error('Invalid synthetic fixture');
 const pieces=Object.freeze([...chunks]);
 // Reject over-budget aggregate before joining (even test-only input).
 let total=0;for(const piece of pieces){total+=Buffer.byteLength(piece);if(total>STREAM_LIMITS.textBytes)throw Error('Invalid synthetic fixture text budget')}
 const exact=pieces.join(''),proof=completedProof(exact);
 const deadline=AbortSignal.timeout(deadlineMs),stop=signal?AbortSignal.any([deadline,signal]):deadline;
 if(stop.aborted)throw Error('Synthetic fixture stopped before start');
 const bind={turnId:r.turnId,epoch:r.epoch};let seq=0;
 const emit=(kind,extra={})=>encodeStreamFrame({version:1,...bind,seq:seq++,kind,...extra},bind);
 yield emit('started');
 try{
  for(let i=0;i<pieces.length;i++){
   await interruptible(()=>waitForNext(i,stop),stop);
   if(stop.aborted)throw Error('fixture stopped');
   yield emit('delta',{text:pieces[i]});
  }
  if(stop.aborted)throw Error('fixture stopped');
 }catch{
  yield deadline.aborted?emit('failed',{code:'deadline'}):signal?.aborted?emit('cancelled'):emit('failed',{code:'unavailable'});
  return;
 }
 yield emit('completed',proof);
}
