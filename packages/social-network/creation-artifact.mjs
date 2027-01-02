// Creation publishing uses inert bytes only. Rights confirmation is a claim, never ownership proof.
import {createHash,randomBytes} from 'node:crypto';
import fs from 'node:fs';
import {inflateSync} from 'node:zlib';
import path from 'node:path';
import {canonical} from '../app-framework/protocol.mjs';
import {unsignedBoardTransfer,BOARD_PROOF_FORMAT,BOARD_REMIX_FORMAT,SIGNED_REMIX_FORMAT,SIGNED_BOARD_FORMAT,MAX_BOARD_PROOF} from './board-transfer.mjs';
import {inspectPortableBoard} from '../app-framework/portable-board.mjs';
import {inspectPortableLayout} from '../app-framework/portable-layout.mjs';
const H=/^[a-f0-9]{64}$/, MAX=4*1024*1024, TOTAL=64*1024*1024, COUNT=128;
const check=(v,m='invalid creation descriptor')=>{if(!v)throw Error(m)};
const shape=(x,ks)=>check(x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k)));
function literal(s,max){check(typeof s==='string'&&s.trim()&&Buffer.byteLength(s)<=max&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(s)&&!/[\uD800-\uDFFF]/u.test(s));return s}
function bytesOf(x){check(Buffer.isBuffer(x)||x instanceof Uint8Array||typeof x==='string','creation bytes required');const n=typeof x==='string'?Buffer.byteLength(x):x.byteLength;check(n>0&&n<=MAX,'creation byte limit');const b=Buffer.from(x);check(typeof x!=='string'||b.toString('utf8')===x,'invalid UTF8');return b}
const digest=b=>createHash('sha256').update(b).digest('hex');
const validDim=n=>Number.isSafeInteger(n)&&n>=1&&n<=4096;
const fields=['format','kind','title','description','filename','version','size','digest','license','previous','preview'];
export function validateCreationDescriptor(d){
 shape(d,fields);check(d.format==='paradise.creation.v1'&&['layout','file','image','video','audio','board'].includes(d.kind)&&d.license==='CC0-1.0');
 literal(d.title,128);literal(d.description,1024);check(typeof d.version==='string'&&/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.test(d.version));
 check(typeof d.filename==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(d.filename)&&!d.filename.includes('..'),'unsafe filename');
 check(Number.isSafeInteger(d.size)&&d.size>0&&d.size<=MAX&&typeof d.digest==='string'&&H.test(d.digest));
 check(d.previous===null||typeof d.previous==='string'&&H.test(d.previous));
 const p=d.preview;
 if(d.kind==='board'){const signed=p?.kind==='signed-board-remix';shape(p,['kind','widgetCount','proofCount','arrangementDigest','sourceDigest',...(signed?['sourceCreationId']:[])]);check((signed||p.kind==='verified-board')&&Number.isSafeInteger(p.widgetCount)&&p.widgetCount>=1&&p.widgetCount<=4&&Number.isSafeInteger(p.proofCount)&&p.proofCount>=1&&p.proofCount<=16&&H.test(p.arrangementDigest)&&(p.sourceDigest===null||H.test(p.sourceDigest))&&(signed?typeof p.sourceCreationId==='string'&&H.test(p.sourceCreationId)&&p.sourceDigest!==null&&d.previous===p.sourceCreationId:d.previous===null)&&d.size<=MAX_BOARD_PROOF&&d.filename.endsWith('.json'),'verified board descriptor required')}
 else if(d.kind==='layout'&&p?.kind==='board-layout'){shape(p,['kind','widgetCount']);check(Number.isSafeInteger(p.widgetCount)&&p.widgetCount>=1&&p.widgetCount<=4&&d.filename.endsWith('.json'))}
 else if(d.kind==='layout'){shape(p,['kind','theme','swapped','expanded','widgetTitle']);check(p.kind==='layout'&&['light','dark'].includes(p.theme)&&typeof p.swapped==='boolean'&&typeof p.expanded==='boolean'&&d.filename.endsWith('.json'));if(p.widgetTitle!==null)literal(p.widgetTitle,128)}
 else if(d.kind==='image'){shape(p,['kind','width','height']);check(p.kind==='image-held'&&validDim(p.width)&&validDim(p.height)&&p.width*p.height<=8_000_000&&d.filename.endsWith('.png'))}
 else if(d.kind==='video'){shape(p,['kind','container']);check(p.kind==='video-held'&&['mp4','webm'].includes(p.container)&&d.filename.endsWith('.'+p.container))}
 else if(d.kind==='audio'){shape(p,['kind','channels','sampleRate','frames']);check(p.kind==='audio-held'&&[1,2].includes(p.channels)&&[22050,44100,48000].includes(p.sampleRate)&&Number.isSafeInteger(p.frames)&&p.frames>0&&p.frames<=30*p.sampleRate&&d.size===44+p.frames*p.channels*2&&d.filename.endsWith('.wav'))}
 else{shape(p,['kind']);check(p.kind==='download-only')}
 return structuredClone(d);
}
const CRC_TABLE=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0});
function crc(b){let c=0xffffffff;for(const v of b)c=CRC_TABLE[(c^v)&255]^(c>>>8);return (c^0xffffffff)>>>0}
function png(b,decode=false){
 check(b.length>=45&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'invalid PNG');
 let pos=8,header=null,data=false,ended=false,chunks=0,channels=0;const idats=[];
 while(pos<b.length){
  check(++chunks<=512&&b.length-pos>=12,'PNG chunk limit');const n=b.readUInt32BE(pos),end=pos+12+n;
  check(end<=b.length,'invalid PNG length');const type=b.toString('ascii',pos+4,pos+8),payload=b.subarray(pos+8,pos+8+n);
  check(crc(b.subarray(pos+4,pos+8+n))===b.readUInt32BE(pos+8+n),'PNG CRC mismatch');
  if(!header){check(type==='IHDR'&&n===13,'PNG header required');const width=payload.readUInt32BE(0),height=payload.readUInt32BE(4);
   check(validDim(width)&&validDim(height)&&width*height<=8_000_000&&payload[8]===8&&[2,6].includes(payload[9])&&payload[10]===0&&payload[11]===0&&payload[12]===0,'unsupported PNG dimensions or encoding');header={kind:'image-held',width,height};channels=payload[9]===6?4:3;
  }else if(type==='IDAT'){check(n>0&&!ended,'invalid PNG data');data=true;if(decode)idats.push(payload)}
  else if(type==='IEND'){check(n===0&&data&&end===b.length,'invalid PNG end');ended=true}
  else throw Error('PNG metadata and other chunks held');
  pos=end;
 }
 check(ended,'PNG end required');return decode?{...header,channels,compressed:Buffer.concat(idats)}:header;
}
function video(b,filename){
 if(filename.endsWith('.mp4')){
  let p=0,seen=new Set(),count=0;
  while(p<b.length){check(++count<=256&&b.length-p>=8,'invalid MP4 box');const n=b.readUInt32BE(p),type=b.toString('ascii',p+4,p+8);check(n>=8&&p+n<=b.length&&/^[A-Za-z0-9 ]{4}$/.test(type),'invalid MP4 box');if(p===0)check(type==='ftyp'&&n>=16,'MP4 ftyp required');seen.add(type);p+=n}
  check(seen.has('moov')&&seen.has('mdat'),'MP4 movie/data required');return {kind:'video-held',container:'mp4'}
 }
 if(filename.endsWith('.webm')){
  check(b.length>=12&&b.readUInt32BE(0)===0x1a45dfa3,'invalid WebM header');
  function vint(at){check(at<b.length,'invalid EBML size');const first=b[at];let mask=128,n=1;while(mask&&!(first&mask)){n++;mask>>=1}check(mask&&n<=4&&at+n<=b.length,'unsupported EBML size');let value=first&(mask-1);for(let i=1;i<n;i++)value=value*256+b[at+i];check(value!==(2**(7*n)-1),'unknown EBML size held');return {n,value}}
  const h=vint(4),end=4+h.n+h.value;check(end+5<=b.length&&b.readUInt32BE(end)===0x18538067&&b.subarray(4+h.n,end).includes(Buffer.from('webm')),'WebM segment required');
  const seg=vint(end+4);check(end+4+seg.n+seg.value===b.length&&seg.value>0,'invalid WebM segment size');return {kind:'video-held',container:'webm'}
 }
 throw Error('unsupported video format');
}
export function inspectCreation({bytes,kind,filename,title,description,license,rightsConfirmed,version='1.0.0',previous=null}){
 check(rightsConfirmed===true&&license==='CC0-1.0','explicit CC0 rights claim required');const b=bytesOf(bytes);
 let preview;
 if(kind==='board'){const v=unsignedBoardTransfer(b);check(previous===(v.signedSource?.creationId??null)&&title===v.board.recipe.title&&description===v.board.recipe.description,'exact reviewed board title and description required');preview={kind:v.signedSource?'signed-board-remix':'verified-board',widgetCount:v.placements.length,proofCount:v.proofCount,arrangementDigest:v.board.digest,sourceDigest:v.source?.digest??null,...(v.signedSource?{sourceCreationId:v.signedSource.creationId}:{})}}
 else if(kind==='layout'){let r;try{r=inspectPortableLayout(b).recipe}catch{const board=inspectPortableBoard(b).recipe;check(board.license===license&&board.rightsConfirmed===true,'board rights mismatch');preview={kind:'board-layout',widgetCount:board.widgets.length}}if(r){check(r.license===license&&r.rightsConfirmed===true,'layout rights mismatch');preview={kind:'layout',...r.layout,widgetTitle:r.widget?inspectWidgetTitle(r.widget.manifest):null}}}
 else if(kind==='image')preview=png(b);
 else if(kind==='video')preview=video(b,filename);
 else if(kind==='audio')preview=wav(b);
 else if(kind==='file'){let format;try{format=JSON.parse(b)?.format}catch{};check(![BOARD_PROOF_FORMAT,BOARD_REMIX_FORMAT,SIGNED_REMIX_FORMAT,SIGNED_BOARD_FORMAT].includes(format),'verified board requires typed publication; no generic file downgrade');preview={kind:'download-only'}}
 else throw Error('unsupported creation kind');
 return validateCreationDescriptor({format:'paradise.creation.v1',kind,title,description,filename,version,size:b.length,digest:digest(b),license,previous,preview});
}
// Opt-in bounded decoder for our strict PNG subset. Never decode generic media or URLs.
export function previewCreationImage({descriptor,bytes}){
 const d=validateCreationDescriptor(descriptor),b=bytesOf(bytes);check(d.kind==='image','PNG descriptor required');
 check(same(d,inspectCreation({...d,bytes:b,rightsConfirmed:true})),'exact image bytes mismatch');
 const {width,height,channels,compressed}=png(b,true),stride=width*channels,expected=(stride+1)*height;
 let result;try{result=inflateSync(compressed,{maxOutputLength:expected,info:true})}catch{throw Error('PNG compressed data invalid')}
 check(result.buffer.length===expected&&result.engine.bytesWritten===compressed.length,'PNG compressed data length mismatch');
 const raw=result.buffer,scale=Math.min(1,128/width,128/height),outWidth=Math.max(1,Math.floor(width*scale)),outHeight=Math.max(1,Math.floor(height*scale));
 const out=Buffer.alloc(outWidth*outHeight*4);let prev=Buffer.alloc(stride),row=Buffer.alloc(stride),target=0;
 function paeth(a,b,c){const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c}
 for(let y=0;y<height;y++){
  const at=y*(stride+1),filter=raw[at];check(filter<=4,'invalid PNG row filter');
  for(let x=0;x<stride;x++){
   const a=x>=channels?row[x-channels]:0,up=prev[x],c=x>=channels?prev[x-channels]:0;
   const f=filter===0?0:filter===1?a:filter===2?up:filter===3?Math.floor((a+up)/2):paeth(a,up,c);
   row[x]=(raw[at+x+1]+f)&255;
  }
  if(target<outHeight&&y===Math.floor(target*height/outHeight)){
   for(let x=0;x<outWidth;x++){const src=Math.floor(x*width/outWidth)*channels,dst=(target*outWidth+x)*4;out[dst]=row[src];out[dst+1]=row[src+1];out[dst+2]=row[src+2];out[dst+3]=channels===4?row[src+3]:255}
   target++;
  }
  [prev,row]=[row,prev];
 }
 check(target===outHeight,'PNG preview incomplete');return {width:outWidth,height:outHeight,rgbaBase64:out.toString('base64')};
}
// Canonical simple PCM container only: no unknown chunks, metadata, codec or network.
function wav(b){
 check(b.length>44&&b.toString('ascii',0,4)==='RIFF'&&b.readUInt32LE(4)===b.length-8&&b.toString('ascii',8,16)==='WAVEfmt '&&b.readUInt32LE(16)===16&&b.readUInt16LE(20)===1&&b.toString('ascii',36,40)==='data'&&b.readUInt32LE(40)===b.length-44,'invalid canonical PCM WAV');
 const channels=b.readUInt16LE(22),sampleRate=b.readUInt32LE(24),block=b.readUInt16LE(32),frames=(b.length-44)/block;
 check([1,2].includes(channels)&&[22050,44100,48000].includes(sampleRate)&&block===channels*2&&b.readUInt32LE(28)===sampleRate*block&&b.readUInt16LE(34)===16&&Number.isSafeInteger(frames)&&frames>0&&frames<=sampleRate*30,'unsupported PCM WAV parameters');
 return {kind:'audio-held',channels,sampleRate,frames};
}
// Explicit request only; caller must still require user Play consent.
export function previewCreationAudio({descriptor,bytes}){
 const d=validateCreationDescriptor(descriptor),b=bytesOf(bytes);check(d.kind==='audio','PCM WAV descriptor required');
 check(same(d,inspectCreation({...d,bytes:b,rightsConfirmed:true})),'exact audio bytes mismatch');
 return Buffer.from(b);
}
function inspectWidgetTitle(m){return JSON.parse(m).title}
function same(a,b){return canonical(a)===canonical(b)}
// Trusted local caller chooses a private directory. No path from untrusted descriptors.
export function createCreationStore(root){
 check(typeof root==='string'&&path.isAbsolute(root)&&path.normalize(root)===root&&fs.realpathSync(root)===root,'canonical private store required');
 const uid=process.getuid?.();check(Number.isSafeInteger(uid),'POSIX owner required');const base=fs.lstatSync(root);
 check(base.isDirectory()&&base.uid===uid&&(base.mode&0o077)===0,'private store required');
 function scope(){const st=fs.lstatSync(root);check(st.isDirectory()&&st.uid===uid&&(st.mode&0o077)===0&&st.ino===base.ino&&st.dev===base.dev&&fs.realpathSync(root)===root,'store changed')}
 function inspect(d,b){const computed=inspectCreation({...d,bytes:b,rightsConfirmed:true});check(same(d,computed),'exact creation bytes mismatch');return b}
 function read(d){scope();const name=path.join(root,d.digest);const fd=fs.openSync(name,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try{const s=fs.fstatSync(fd);check(s.isFile()&&s.uid===uid&&(s.mode&0o077)===0&&s.size===d.size&&s.nlink===1,'invalid stored creation');const b=Buffer.alloc(s.size);let off=0;while(off<b.length){const n=fs.readSync(fd,b,off,b.length-off,null);check(n>0,'stored bytes truncated');off+=n}check(fs.fstatSync(fd).size===s.size,'stored bytes changed');return inspect(d,b)}finally{fs.closeSync(fd)}
 }
 return Object.freeze({
  put({descriptor,bytes,approved,rightsConfirmed}){check(approved===true&&rightsConfirmed===true,'explicit storage and rights consent required');const d=validateCreationDescriptor(descriptor),b=inspect(d,bytesOf(bytes));scope();
   const lock=path.join(root,'.lock');fs.mkdirSync(lock,{mode:0o700});let tmp;
   try{
    const dest=path.join(root,d.digest);if(fs.existsSync(dest)){read(d);return d.digest}
    let total=0,count=0;for(const name of fs.readdirSync(root)){if(name==='.lock')continue;check(H.test(name),'unknown store member');const s=fs.lstatSync(path.join(root,name));check(s.isFile()&&s.uid===uid&&(s.mode&0o077)===0&&s.nlink===1,'unsafe store member');total+=s.size;count++}
    check(total+b.length<=TOTAL&&count<COUNT,'creation store quota');
    tmp=path.join(root,'.tmp-'+randomBytes(16).toString('hex'));const fd=fs.openSync(tmp,'wx',0o600);try{fs.writeFileSync(fd,b);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
    scope();fs.linkSync(tmp,dest);fs.unlinkSync(tmp);tmp=undefined;const dir=fs.openSync(root,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY);try{fs.fsyncSync(dir)}finally{fs.closeSync(dir)}return d.digest;
   }finally{if(tmp)fs.unlinkSync(tmp);fs.rmdirSync(lock)}
  },
  read({descriptor}){return read(validateCreationDescriptor(descriptor))},
  download({descriptor,approved,licenseReviewed}){check(approved===true&&licenseReviewed===true,'download approval required');return read(validateCreationDescriptor(descriptor))}
 });
}
