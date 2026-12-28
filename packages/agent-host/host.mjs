const MAX = 8192;
const str = (v, label) => {
  if (typeof v !== "string" || !v.trim() || Buffer.byteLength(v) > MAX) throw new Error("invalid "+label);
  return v;
};
const allowed = new Set(["workspace.summary"]);

export class AgentHost {
  #providers = new Map(); #active = null; #busy = false; #history = []; #summary; #generation = 0;
  constructor(summary) { this.#summary = str(summary,"workspace summary"); }
  register(id, provider) {
    if (!/^[a-z0-9-]{1,48}$/.test(id) || this.#providers.has(id) || typeof provider?.turn !== "function") throw new Error("invalid trusted adapter");
    this.#providers.set(id, provider);
  }
  select(id, {approved=false}={}) {
    if (approved !== true || this.#busy || !this.#providers.has(id)) throw new Error("adapter selection denied");
    this.#active = id; this.#generation++;
  }
  disconnect({forget=false}={}) { const id=this.#active,p=this.#providers.get(id); this.#active=null; this.#generation++; if(forget===true)this.#providers.delete(id); p?.cancel?.(); }
  get history() { return structuredClone(this.#history); }
  async prompt(value,{approved=false,grants=[]}={}) {
    const prompt = str(value,"prompt");
    if (approved !== true || !this.#active || this.#busy || !Array.isArray(grants) || grants.some(g=>!allowed.has(g))) throw new Error("turn denied");
    const reviewed = new Set(grants); // snapshot exact turn grants before adapter runs
    this.#busy = true;
    const generation = this.#generation;
    const ensureCurrent = () => { if (generation !== this.#generation) throw new Error("provider disconnected"); };
    const provider = this.#providers.get(this.#active), id = this.#active;
    try {
      let response = await provider.turn({prompt});
      ensureCurrent();
      if (response?.tool) {
        if (response.tool !== "workspace.summary" || !reviewed.has(response.tool)) throw new Error("tool request denied");
        response = await provider.turn({prompt,toolResult:{name:"workspace.summary",text:this.#summary},callId:response.callId});
        ensureCurrent();
        if (response?.tool) throw new Error("tool round limit");
      }
      const text = str(response?.text,"agent response");
      this.#history.push({provider:id,prompt,text});
      if (this.#history.length>100) this.#history.shift();
      return text;
    } finally { this.#busy=false; }
  }
}
// Explicitly a deterministic demo, not model inference.
export function fixtureAdapter(label = "Local demo") {
  return { async turn({prompt,toolResult}) {
    if (toolResult) return {text:label+": "+toolResult.text};
    if (prompt === "Summarize workspace") return {tool:"workspace.summary",callId:"fixture-1"};
    return {text:label+": received "+prompt};
  }};
}
// Protocol adapter for a user-owned loopback OpenAI-compatible service.
// No cloud fallback, no redirect, no key, no conversation history transfer.
export function loopbackAdapter({port,model}) {
  if (!Number.isInteger(port)||port<1024||port>65535||typeof model!=="string"||!/^[a-zA-Z0-9_.:/-]{1,100}$/.test(model)) throw new Error("invalid local provider");
  const url = "http://127.0.0.1:"+port+"/v1/chat/completions";
  let active=null;
  return {cancel(){active?.abort()}, async turn({prompt,toolResult,callId}) {
    if(active)throw new Error("local turn already active");
    const controller=new AbortController();active=controller;
    try {
    const messages=[{role:"user",content:prompt}];
    if (toolResult) {
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(callId)) throw new Error("invalid tool call");
      messages.push({role:"assistant",content:null,tool_calls:[{id:callId,type:"function",function:{name:"workspace_summary",arguments:"{}"}}]},
        {role:"tool",tool_call_id:callId,content:toolResult.text});
    }
    const response=await fetch(url,{method:"POST",redirect:"error",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]),
      headers:{"content-type":"application/json"},body:JSON.stringify({model,messages,stream:false,max_tokens:512,
        tools:[{type:"function",function:{name:"workspace_summary",description:"Read only the explicitly approved synthetic workspace summary",parameters:{type:"object",properties:{},additionalProperties:false}}}]})});
    if (!response.ok || !response.body) throw new Error("local adapter unavailable");
    const reader=response.body.getReader(); let size=0; const chunks=[];
    try {for (;;) {
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>65536)throw new Error("local response too large");
      chunks.push(Buffer.from(value));
    }} finally {await reader.cancel().catch(()=>{});}
    const obj=JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const m=obj?.choices?.[0]?.message;
    if(m?.tool_calls?.length) {
      if(m.tool_calls.length!==1)throw new Error("tool request denied");
      const c=m.tool_calls[0];
      if(c.type!=="function"||c.function?.name!=="workspace_summary"||JSON.stringify(JSON.parse(c.function.arguments))!=="{}") throw new Error("tool request denied");
      return {tool:"workspace.summary",callId:c.id};
    }
    return {text:str(m?.content,"local response")};
    } finally{active=null}
  }};
}
