import http from 'node:http';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';

const assets = new Map([
  ['/', ['index.html','text/html; charset=utf-8']],
  ['/app.js', ['app.js','text/javascript; charset=utf-8']],
  ['/identity.js', ['identity.js','text/javascript; charset=utf-8']],
  ['/style.css', ['style.css','text/css; charset=utf-8']],
].map(([url,[file,type]])=>[url,[readFileSync(new URL(file,import.meta.url)),type]]));
const LIMIT = 16_384;
const MAX_RESPONSE = 262_144;
const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'x-content-type-options':'nosniff', 'referrer-policy':'no-referrer',
  'permissions-policy':'camera=(), microphone=(), geolocation=()',
  'cache-control':'no-store', 'cross-origin-resource-policy':'same-origin',
};

class RequestError extends Error {
  constructor(status, code) { super(code); this.status=status; }
}
function send(res,status,data,type='application/json; charset=utf-8') {
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data));
  if (bytes.length > MAX_RESPONSE) return send(res,502,{error:'response_too_large'});
  res.writeHead(status,{...HEADERS,'content-type':type,'content-length':bytes.length});
  res.end(bytes);
}
async function body(req) {
  if (req.headers['content-type'] !== 'application/json') throw new RequestError(415,'json_required');
  if (req.headers['content-encoding']) throw new RequestError(415,'encoding_not_supported');
  if (Number(req.headers['content-length']) > LIMIT) throw new RequestError(413,'request_too_large');
  const parts=[]; let len=0;
  for await (const chunk of req) {
    len+=chunk.length;
    if(len>LIMIT) throw new RequestError(413,'request_too_large');
    parts.push(chunk);
  }
  try {
    const value=JSON.parse(Buffer.concat(parts).toString('utf8'));
    if(!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch { throw new RequestError(400,'invalid_envelope'); }
}
function validateView(view) {
  if (!view || !Array.isArray(view.posts) || view.posts.length > 256) throw new Error('invalid board view');
  return {posts:view.posts.map(p=>{
    if (!p || typeof p.id !== 'string' || p.id.length>128 ||
        typeof p.author!=='string'||p.author.length>128 ||
        typeof p.text!=='string'||p.text.length>4096) throw new Error('invalid post view');
    // Allowlist: no key material, private metadata, internal node descriptors.
    return {id:p.id,author:p.author,text:p.text};
  })};
}
function validateParams(value) {
  const isKey=k=>Array.isArray(k)&&k.length===32&&k.every(v=>Number.isInteger(v)&&v>=0&&v<=255);
  if(!value||!isKey(value.room_id)||!isKey(value.moderator)||!Array.isArray(value.writers)||value.writers.length<1||value.writers.length>8||!value.writers.every(isKey)||!value.next_slots)throw new Error('invalid room params');
  const next_slots=Object.create(null);
  const writers=value.writers.map(k=>Buffer.from(k).toString('hex'));
  if(new Set(writers).size!==writers.length||!writers.includes(Buffer.from(value.moderator).toString('hex')))throw new Error('invalid roster');
  for(const w of writers){const seq=value.next_slots[w]; if(seq!==null&&(!Number.isInteger(seq)||seq<0||seq>=32))throw new Error('invalid next slot');next_slots[w]=seq;}
  return {room_id:value.room_id,moderator:value.moderator,writers:value.writers,next_slots};
}
export function createGateway({adapter, base='/sanguine', origin, maxInflight=8, timeoutMs=5000}={}) {
  if (!/^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/.test(base) || base==='/') throw new Error('invalid base');
  if (!origin || new URL(origin).origin!==origin || !/^https?:\/\//.test(origin)) throw new Error('exact origin required');
  let active=0;
  function invoke(method,...args) {
    if(!adapter || typeof adapter[method]!=='function') throw new RequestError(503,'network_unavailable');
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),timeoutMs);
    timer.unref?.();
    // Adapters must honor the signal and have bounded transport.
    // Keep concurrency slot occupied until actual adapter resolution even if it ignores abort.
    return Promise.resolve().then(()=>adapter[method](...args,{signal:controller.signal})).finally(()=>clearTimeout(timer));
  }
  const server=http.createServer(async(req,res)=>{
    res.setTimeout(timeoutMs+1000,()=>res.destroy());
    let held=false;
    try {
      if (req.headers.host!==new URL(origin).host) throw new RequestError(421,'unexpected_host');
      if (!req.url?.startsWith('/') || req.url.includes('?') || req.url.includes('#')) throw new RequestError(404,'not_found');
      if(req.url===base) {res.writeHead(308,{...HEADERS,location:base+'/'});return res.end();}
      if(!req.url.startsWith(base+'/')) throw new RequestError(404,'not_found');
      const route=req.url.slice(base.length);
      if(req.method==='GET' && assets.has(route)) {
        const [bytes,type]=assets.get(route);return send(res,200,bytes,type);
      }
      if(!['/api/status','/api/board','/api/params','/api/posts'].includes(route)) throw new RequestError(404,'not_found');
      if((route==='/api/posts' && req.method!=='POST') || (route!=='/api/posts' && req.method!=='GET')) throw new RequestError(405,'method_not_allowed');
      if(active>=maxInflight) throw new RequestError(429,'busy');
      active++; held=true;
      if(route==='/api/status'){
        const s=await invoke('status');
        if(s?.connected!==true) throw new RequestError(503,'network_unavailable');
        return send(res,200,{connected:true,writeEnabled:typeof adapter.submit==='function'});
      }
      if(route==='/api/params') {
        let value;try{value=await invoke('params');}catch{throw new RequestError(503,'room_unavailable');}
        return send(res,200,validateParams(value));
      }
      if(route==='/api/board') {
        const s=await invoke('status');
        if(s?.connected!==true) throw new RequestError(503,'network_unavailable');
        return send(res,200,validateView(await invoke('read')));
      }
      // No gateway signing. Adapter.submit must check authorization, context, signature,
      // replay and size against canonical contract for every mutation; never install a bypass.
      if(req.headers.origin!==origin || req.headers['sec-fetch-site']==='cross-site') throw new RequestError(403,'origin_required');
      if(typeof adapter?.submit!=='function') throw new RequestError(503,'writes_unavailable');
      const s=await invoke('status');
      if(s?.connected!==true) throw new RequestError(503,'network_unavailable');
      const envelope=await body(req);
      const result=await invoke('submit',envelope);
      if(result?.accepted!==true || typeof result.id!=='string'||result.id.length>128) throw new RequestError(422,'rejected');
      return send(res,201,{accepted:true,id:result.id});
    } catch(err) {
      if(!res.destroyed && !res.headersSent) send(res,err instanceof RequestError?err.status:502,{error:err instanceof RequestError?err.message:'network_error'});
    } finally {if(held)active--;}
  });
  server.headersTimeout=5000; server.requestTimeout=6000; server.keepAliveTimeout=1000;
  return server;
}
export function listenLoopback(server,port=8780,host='127.0.0.1'){
  if(!isIP(host) || !['127.0.0.1','::1'].includes(host)) throw new Error('loopback only');
  return server.listen(port,host);
}
