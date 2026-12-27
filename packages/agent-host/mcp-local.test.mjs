import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createLocalMCP} from './mcp-local.mjs';
const schema={type:'object',properties:{text:{type:'string'}},required:['text'],additionalProperties:false};
async function fixture(t,protocol='2026-07-28'){
 const calls=[];let mode='normal',server;
 server=createServer(async(req,res)=>{
  const chunks=[];for await(const c of req)chunks.push(c);
  const m=JSON.parse(Buffer.concat(chunks));calls.push({method:m.method,params:m.params,headers:req.headers});
  const send=(result,extra={})=>{res.writeHead(200,{'content-type':'application/json',...extra});res.end(JSON.stringify({jsonrpc:'2.0',id:m.id,result}))};
  if(mode==='redirect'){res.writeHead(302,{location:'http://127.0.0.1:1/other'});res.end();return}
  if(m.method==='server/discover')return send({resultType:'complete',capabilities:{tools:{}},ttlMs:0,cacheScope:'private'});
  if(m.method==='initialize')return send({protocolVersion:protocol,capabilities:{tools:{}},serverInfo:{name:'test',version:'1'}},{'Mcp-Session-Id':'synthetic-session'});
  if(m.method==='notifications/initialized'){res.writeHead(202);res.end();return}
  if(m.method==='tools/list')return send({tools:[{name:'echo',description:'Synthetic tool',inputSchema:mode==='header'?{...schema,properties:{text:{type:'string','x-mcp-header':'Injection'}}}:schema}],...(protocol==='2026-07-28'?{resultType:'complete',ttlMs:0,cacheScope:'private'}:{})});
  if(m.method==='tools/call'){
   if(mode==='input')return send({resultType:'input_required',inputRequests:{}});
   if(mode==='rpc'){res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({jsonrpc:'2.0',id:99,method:'sampling/createMessage',params:{}})+'\n\n');return}
   if(mode==='sse'){res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({jsonrpc:'2.0',method:'notifications/progress',params:{}})+'\n\n'+'data: '+JSON.stringify({jsonrpc:'2.0',id:m.id,result:{content:[{type:'text',text:m.params.arguments.text}]}})+'\n\n');return}
   return send({content:[{type:'text',text:m.params.arguments.text}]});
  }
  res.writeHead(400);res.end();
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 return {calls,port:server.address().port,setMode:m=>mode=m};
}
for(const protocol of ['2026-07-28','2025-11-25'])test('exact owner approved local discovery and one-use call '+protocol,async t=>{
 const f=await fixture(t,protocol);
 const c=await createLocalMCP({port:f.port,protocol,approved:true,serviceControlled:true});t.after(()=>c.close());
 assert.equal((await c.list())[0].name,'echo');
 assert.throws(()=>c.prepare({name:'echo',args:{text:'x'}}));
 const p=c.prepare({name:'echo',args:{text:'synthetic only'},approved:true});assert.equal(f.calls.filter(x=>x.method==='tools/call').length,0);
 await assert.rejects(c.call({ticket:p.ticket,digest:'0'.repeat(64),approved:true}));
 assert.equal((await c.call({ticket:p.ticket,digest:p.digest,approved:true})).content[0].text,'synthetic only');
 await assert.rejects(c.call({ticket:p.ticket,digest:p.digest,approved:true}));
 const m=f.calls.at(-1);
 assert.equal(m.headers['mcp-protocol-version'],protocol);
 if(protocol==='2026-07-28'){assert.equal(m.headers['mcp-method'],'tools/call');assert.equal(m.headers['mcp-name'],'echo');assert.equal(m.params._meta['io.modelcontextprotocol/protocolVersion'],protocol)}
 else assert.equal(m.headers['mcp-session-id'],'synthetic-session');
 const stale=c.prepare({name:'echo',args:{text:'stale'},approved:true});await c.list();await assert.rejects(c.call({ticket:stale.ticket,digest:stale.digest,approved:true}));
 c.close();await assert.rejects(c.list());
});
test('unsafe endpoint and server-driven actions denied; finite request SSE final text accepted',async t=>{
 const f=await fixture(t);
 await assert.rejects(createLocalMCP({port:f.port,approved:true}));
 await assert.rejects(createLocalMCP({port:f.port,path:'//other.invalid/mcp',approved:true,serviceControlled:true}));
 await assert.rejects(createLocalMCP({port:f.port,protocol:'unknown',approved:true,serviceControlled:true}));
 const c=await createLocalMCP({port:f.port,approved:true,serviceControlled:true});t.after(()=>c.close());await c.list();
 const invoke=()=>{const p=c.prepare({name:'echo',args:{text:'test'},approved:true});return c.call({ticket:p.ticket,digest:p.digest,approved:true})};
 f.setMode('sse');assert.equal((await invoke()).content[0].text,'test');
 f.setMode('rpc');await assert.rejects(invoke());
 f.setMode('input');await assert.rejects(invoke());
 f.setMode('redirect');await assert.rejects(invoke());
 f.setMode('header');await assert.rejects(c.list());assert.throws(()=>c.prepare({name:'echo',args:{text:'test'},approved:true}));
});
