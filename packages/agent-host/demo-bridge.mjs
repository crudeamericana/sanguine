// Trusted native proof bridge. This command exposes only deterministic demos.
import readline from "node:readline";
import {AgentHost,fixtureAdapter} from "./host.mjs";
const h=new AgentHost("Sample checklist: 3/4 ready");
h.register("demo-one",fixtureAdapter("Demo 1"));
h.register("demo-two",fixtureAdapter("Demo 2"));
const r=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
for await (const line of r){
 if(Buffer.byteLength(line)>12000)break;
 try{
  const m=JSON.parse(line);
  if(m.kind==="select"){h.select(m.id,{approved:m.approved});console.log(JSON.stringify({ok:true,text:"Connected: "+m.id,count:h.history.length}));}
  else if(m.kind==="prompt"){
   const text=await h.prompt(m.text,{approved:m.approved,grants:m.grants});
   console.log(JSON.stringify({ok:true,text,count:h.history.length}));
  }else break;
 }catch{console.log(JSON.stringify({ok:false,text:"Request denied or adapter unavailable",count:h.history.length}));}
}
