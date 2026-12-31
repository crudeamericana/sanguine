// Step 7A.1: pure, unshipped Agent streaming contract. No provider, tool,
// permission, persistence, transport registration or pre-Send execution.
import {createHash} from 'node:crypto';
export const STREAM_LIMITS=Object.freeze({requestBytes:12000,frameBytes:4096,deltaBytes:1024,textBytes:8192,frames:256,deadlineMs:120000});
const ID=/^[a-f0-9]{32}$/u,SHA=/^[a-f0-9]{64}$/u;
const errors=new Set(['unavailable','invalid-response','deadline']);
const failure=s=>{throw Error('Agent stream '+s)};
const validId=x=>typeof x==='string'&&ID.test(x);
const own=(obj,keys)=>{
 if(!obj||Object.getPrototypeOf(obj)!==Object.prototype||Reflect.ownKeys(obj).length!==keys.length||
    keys.some(k=>!Object.hasOwn(obj,k)||!('value' in Object.getOwnPropertyDescriptor(obj,k))))failure('invalid fields');
};
const text=(v,max,{nonblank=false}={})=>{
 if(typeof v!=='string'||!v.isWellFormed()||!v.length||Buffer.byteLength(v)>max||(nonblank&&!v.trim()))failure('invalid text');
 return v;
};
const hash=x=>createHash('sha256').update(x).digest('hex');
function binding(v){
 own(v,['turnId','epoch']);
 if(!validId(v.turnId)||!validId(v.epoch))failure('invalid binding');
 return Object.freeze({turnId:v.turnId,epoch:v.epoch});
}
function matching(v,expected){if(v.turnId!==expected.turnId||v.epoch!==expected.epoch)failure('stale or foreign turn')}
function request(v,expected){
 own(v,['kind','version','turnId','epoch','text','approved','grants']);
 if(v.kind!=='prompt-stream'||v.version!==1||v.approved!==true||!Array.isArray(v.grants)||Object.getPrototypeOf(v.grants)!==Array.prototype||v.grants.length!==0||Reflect.ownKeys(v.grants).length!==1)failure('request not explicitly approved text-only');
 const b=binding({turnId:v.turnId,epoch:v.epoch});matching(b,expected);
 return Object.freeze({kind:'prompt-stream',version:1,...b,text:text(v.text,STREAM_LIMITS.textBytes,{nonblank:true}),approved:true,grants:Object.freeze([])});
}
function jsonLine(v,max){
 const bytes=Buffer.from(JSON.stringify(v)+'\n','utf8');
 if(bytes.length>max)failure('frame exceeds byte limit');return bytes;
}
function frame(v,expected){
 if(!v||typeof v!=='object')failure('invalid frame');
 const base=['version','turnId','epoch','seq','kind'];
 const kind=Object.getOwnPropertyDescriptor(v,'kind')?.value;
 const extra=kind==='delta'?['text']:kind==='completed'?['bytes','sha256']:kind==='failed'?['code']:[];
 own(v,[...base,...extra]);
 if(v.version!==1||!validId(v.turnId)||!validId(v.epoch)||!Number.isSafeInteger(v.seq)||v.seq<0||v.seq>=STREAM_LIMITS.frames)failure('invalid frame metadata');
 matching(v,expected);
 const out={version:1,turnId:v.turnId,epoch:v.epoch,seq:v.seq,kind};
 switch(kind){
  case 'started':case 'cancelled':break;
  case 'delta':out.text=text(v.text,STREAM_LIMITS.deltaBytes);break;
  case 'completed':
   if(!Number.isSafeInteger(v.bytes)||v.bytes<1||v.bytes>STREAM_LIMITS.textBytes||typeof v.sha256!=='string'||!SHA.test(v.sha256))failure('invalid terminal proof');
   out.bytes=v.bytes;out.sha256=v.sha256;break;
  case 'failed':if(!errors.has(v.code))failure('invalid failure code');out.code=v.code;break;
  default:failure('unknown frame kind');
 }
 return Object.freeze(out);
}
function rawLine(v,max){
 if(!(v instanceof Uint8Array)||v.byteLength<2||v.byteLength>max)failure('invalid wire frame size');
 const buf=Buffer.from(v);
 if(buf[buf.length-1]!==10||buf.indexOf(10)!==buf.length-1)failure('one LF-terminated frame required');
 let raw,obj;
 try{raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buf.subarray(0,-1));obj=JSON.parse(raw)}
 catch{failure('invalid UTF-8 or JSON')}
 return {raw,obj};
}
function canonical(raw,value){
 // Exact canonical field order and JSON.stringify representation. This also
 // rejects duplicate keys, extra whitespace, alternate escaping and CRLF.
 if(raw!==JSON.stringify(value))failure('noncanonical wire frame');
 return value;
}
export function encodeStreamRequest(v,expected){return jsonLine(request(v,binding(expected)),STREAM_LIMITS.requestBytes)}
export function decodeStreamRequest(bytes,expected){
 const {raw,obj}=rawLine(bytes,STREAM_LIMITS.requestBytes);
 return canonical(raw,request(obj,binding(expected)));
}
export function encodeStreamFrame(v,expected){return jsonLine(frame(v,binding(expected)),STREAM_LIMITS.frameBytes)}
export function decodeStreamFrame(bytes,expected){
 const {raw,obj}=rawLine(bytes,STREAM_LIMITS.frameBytes);
 return canonical(raw,frame(obj,binding(expected)));
}
export function completedProof(value){
 value=text(value,STREAM_LIMITS.textBytes,{nonblank:true});
 return Object.freeze({bytes:Buffer.byteLength(value),sha256:hash(value)});
}

// One stream receiver per already-approved turn. The fixture owns a dedicated
// stream; success is not committed until its exact terminal plus clean EOF.
export class StreamReceiver {
 #binding;#clock;#deadline;#last;#pending=Buffer.alloc(0);#wire=0;#seq=0;
 #chunks=[];#bytes=0;#terminal=null;#state='open';#finished=false;
 constructor(requestBytes,expected,{clock=()=>performance.now(),deadlineMs=STREAM_LIMITS.deadlineMs}={}){
  const authorized=decodeStreamRequest(requestBytes,expected);
  this.#binding=binding({turnId:authorized.turnId,epoch:authorized.epoch});
  if(typeof clock!=='function'||!Number.isSafeInteger(deadlineMs)||deadlineMs<1||deadlineMs>STREAM_LIMITS.deadlineMs)failure('invalid deadline');
  this.#clock=clock;this.#last=clock();if(!Number.isFinite(this.#last)||this.#last<0)failure('invalid clock');
  this.#deadline=this.#last+deadlineMs;if(!Number.isFinite(this.#deadline)||this.#deadline<=this.#last)failure('invalid deadline');
 }
 #erase(){this.#chunks=[];this.#bytes=0;this.#pending=Buffer.alloc(0)}
 #poison(){this.#erase();this.#terminal=null;this.#state='failed'}
 #time(){
  const now=this.#clock();
  if(!Number.isFinite(now)||now<this.#last||now>=this.#deadline)failure('deadline or monotonic clock');
  this.#last=now;
 }
 #accept(value){
  if(this.#terminal)failure('frame after terminal');
  if(value.seq!==this.#seq)failure('duplicate, gap or reordered sequence');
  if(this.#seq===0&&value.kind!=='started')failure('missing started frame');
  if(this.#seq!==0&&value.kind==='started')failure('duplicate started frame');
  this.#seq++;
  if(value.kind==='delta'){
   const n=Buffer.byteLength(value.text);
   if(this.#bytes+n>STREAM_LIMITS.textBytes)failure('aggregate text exceeds limit');
   this.#bytes+=n;this.#chunks.push(value.text);
  }else if(value.kind==='completed'){
   const exact=this.#chunks.join('');
   if(!exact.trim()||value.bytes!==this.#bytes||value.sha256!==hash(exact))failure('terminal exact-output proof mismatch');
   this.#terminal=value;
  }else if(value.kind==='failed'||value.kind==='cancelled'){
   this.#erase();this.#terminal=value;
  }
  return value;
 }
 feed(chunk){
  if(this.#finished||this.#state!=='open')failure('receiver closed');
  try{
   this.#time();
   if(!(chunk instanceof Uint8Array))failure('non-byte input');
   if(chunk.byteLength>STREAM_LIMITS.frameBytes*STREAM_LIMITS.frames-this.#wire)failure('wire byte budget');
   this.#wire+=chunk.byteLength;
   const b=Buffer.from(chunk),events=[];
   let start=0;
   while(start<b.length){
    if(this.#terminal)failure('bytes after terminal');
    const end=b.indexOf(10,start);
    const stop=end===-1?b.length:end+1,part=b.subarray(start,stop);
    if(this.#pending.length+part.length>STREAM_LIMITS.frameBytes)failure('frame exceeds byte limit');
    this.#pending=Buffer.concat([this.#pending,part]);
    if(end===-1)break;
    const line=this.#pending;this.#pending=Buffer.alloc(0);
    const v=decodeStreamFrame(line,this.#binding);
    events.push(this.#accept(v));start=stop;
   }
   return Object.freeze(events);
  }catch(e){this.#poison();throw e}
 }
 cancel(){
  if(this.#finished||this.#state!=='open')failure('receiver closed');
  // Local revocation wins even over a terminal which has not reached EOF.
  this.#erase();this.#terminal=null;this.#state='locally-cancelled';
 }
 finish(){
  if(this.#finished)failure('receiver already finished');
  this.#finished=true;
  if(this.#state==='locally-cancelled')return Object.freeze({...this.#binding,status:'cancelled'});
  if(this.#state!=='open')failure('receiver invalid');
  try{
   this.#time();
   if(this.#pending.length||!this.#terminal)failure('missing terminal or unfinished frame');
   const terminal=this.#terminal,state=terminal.kind;
   const result=state==='completed'?{...this.#binding,status:'completed',text:this.#chunks.join(''),bytes:terminal.bytes,sha256:terminal.sha256}:
    state==='failed'?{...this.#binding,status:'failed',code:terminal.code}:{...this.#binding,status:'cancelled'};
   this.#erase();this.#terminal=null;this.#state='done';return Object.freeze(result);
  }catch(e){this.#poison();throw e}
 }
}
