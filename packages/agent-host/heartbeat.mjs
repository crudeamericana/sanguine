// Trusted ephemeral process lifecycle only; no user text, credentials, scores,
// timestamps, network calls, timers or provider-provided status. A connected
// flag means selected local/provider service, not a liveness or health claim.
const ACTIONS=Object.freeze({select:'connect',compatible:'connect',acp:'connect',cloud:'connect','plan-model-select':'connect','mcp-connect':'connect',prompt:'prompt','mcp-prepare':'tool-review','mcp-list':'tool-review','mcp-call':'tool-call','mcp-cancel-review':'tool-review',disconnect:'disconnect','mcp-close':'disconnect','plan-signout':'disconnect','plan-select':'disconnect'});
const STATES=new Set(['disconnected','idle','working','waiting-approval','done','failed']);
export function createHeartbeat(){
 let sequence=0,state='disconnected',activity='none',connected=false,active=null;
 function set(next,task,selected){if(!STATES.has(next)||typeof selected!=='boolean')throw Error('invalid heartbeat');if(sequence>=Number.MAX_SAFE_INTEGER)throw Error('heartbeat capacity');sequence++;state=next;activity=task;connected=selected}
 function snapshot(){return Object.freeze({state,activity,sequence,connected})}
 function begin(kind,approved){
  if(active!==null)throw Error('heartbeat overlap');const task=Object.hasOwn(ACTIONS,kind)?ACTIONS[kind]:null;if(!task||approved!==true)return snapshot();
  active={kind,task};
  if(kind!=='mcp-cancel-review')set('working',task,connected);
  return snapshot();
 }
 function finish(kind,ok,selected){
  if(!active||active.kind!==kind)return snapshot();const task=active.task;active=null;
  if(!ok)set('failed',task,selected);
  else if(kind==='mcp-prepare')set('waiting-approval',task,selected);
  else if(kind==='prompt'||kind==='mcp-call')set('done',task,selected);
  else set(selected?'idle':'disconnected',task,selected);
  return snapshot();
 }
 function close(){active=null;set('disconnected','disconnect',false);return snapshot()}
 return Object.freeze({begin,finish,snapshot,close})
}
