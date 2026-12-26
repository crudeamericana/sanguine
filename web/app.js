import {createIdentity,recoverIdentity,loadIdentity,storeIdentity,signPost,hex} from './identity.js';
const $=id=>document.getElementById(id);
const status=$('status'), empty=$('empty'), posts=$('posts'), refresh=$('refresh'), publish=$('publish');
let identity=null,pending=null,backupUrl=null,busy=false,connected=false,params=null,writeEnabled=false;
function eligible(){
  if(!identity||!params||!connected||!writeEnabled||busy)return false;
  const key=hex(identity.publicKey);
  return params.writers.some(w=>hex(w)===key)&&Number.isInteger(params.next_slots[key]);
}
function syncPublish(){publish.disabled=!eligible();}
function showIdentity(){
  $('identity-setup').hidden=!!identity;
  $('public-key').textContent=identity?hex(identity.publicKey):'';
  $('identity-status').textContent=identity?'Identity stored locally. Enroll the public key below with the room operator.':'Create or recover your local identity.';
  syncPublish();
}
async function request(path,options={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
  try {
    const r=await fetch('./api/'+path,{...options,signal:controller.signal,cache:'no-store'});
    if(!r.ok)throw new Error('Gateway request failed');
    return await r.json();
  }finally{clearTimeout(timer);}
}
async function load(){
  refresh.disabled=true;connected=false;params=null;writeEnabled=false;syncPublish();
  posts.replaceChildren();status.textContent='Checking connection…';empty.textContent='Waiting for network.';
  try{
    const s=await request('status');if(s.connected!==true)throw new Error();
    const data=await request('board');
    for(const p of data.posts){
      const li=document.createElement('li'),author=document.createElement('strong'),text=document.createElement('p');
      author.textContent=p.author;text.textContent=p.text;li.append(author,text);posts.append(li);
    }
    connected=true;writeEnabled=s.writeEnabled===true;
    status.textContent='Gateway node connected.';empty.textContent=data.posts.length?'':'No public posts returned.';
    try{params=await request('params');}catch{params=null;}
    if(eligible())$('post-result').textContent='Ready to publish with your enrolled key.';
    else if(identity)$('post-result').textContent='Room unavailable, key not enrolled, or no remaining slots.';
  }catch{status.textContent='Network unavailable.';empty.textContent='No network state displayed.';posts.replaceChildren();}
  finally{refresh.disabled=false;syncPublish();}
}
$('create-identity').addEventListener('click',async()=>{
  if(identity||pending||busy)return;busy=true;$('create-identity').disabled=true;
  const password=$('recovery-password').value, confirmation=$('recovery-confirm').value;
  $('recovery-password').value='';$('recovery-confirm').value='';
  try{
    if(password!==confirmation)throw new Error('Recovery passphrases do not match.');
    const result=await createIdentity(password);
    pending=result.identity;
    backupUrl=URL.createObjectURL(new Blob([JSON.stringify(result.backup)],{type:'application/json'}));
    $('download-backup').href=backupUrl;$('backup-controls').hidden=false;
    $('identity-status').textContent='Encrypted backup ready. Download it before activating.';
  }catch(e){$('identity-status').textContent=e.message;$('create-identity').disabled=false;}
  finally{busy=false;}
});
$('download-backup').addEventListener('click',()=>{$('save-identity').disabled=!pending;});
$('save-identity').addEventListener('click',async()=>{
  if(!pending||identity||busy)return;busy=true;$('save-identity').disabled=true;
  try{
    await storeIdentity(pending);identity=pending;pending=null;URL.revokeObjectURL(backupUrl);backupUrl=null;
    showIdentity();await load();
  }catch{$('identity-status').textContent='Identity activation failed. Keep the recovery file and reload.';}
  finally{busy=false;syncPublish();}
});
$('import-identity').addEventListener('click',async()=>{
  if(identity||pending||busy)return;busy=true;$('import-identity').disabled=true;
  const file=$('recovery-file').files[0],password=$('import-password').value;$('import-password').value='';
  try{
    if(!file||file.size>16384)throw new Error();
    const recovered=await recoverIdentity(JSON.parse(await file.text()),password);
    await storeIdentity(recovered);identity=recovered;showIdentity();await load();
  }catch{$('identity-status').textContent='Recovery failed. Check the encrypted file and passphrase.';}
  finally{busy=false;$('import-identity').disabled=false;syncPublish();}
});
publish.addEventListener('click',async()=>{
  if(!eligible())return;busy=true;syncPublish();$('post-result').textContent='Signing locally…';
  const text=$('post-text').value;
  let submitted=false;
  try{
    // Fresh authoritative slot. No retries: a lost acknowledgment may conceal a write.
    const fresh=await request('params');
    const event=await signPost(identity,fresh,text);
    submitted=true;
    const result=await request('posts',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(event)});
    if(result.accepted!==true||result.id!==hex(identity.publicKey)+':'+event.seq)throw new Error();
    $('post-text').value='';await load();$('post-result').textContent='Signed post accepted.';
  }catch(e){
    $('post-result').textContent=submitted?'Submission not confirmed. Refresh and inspect the board before trying again.':e.message;
    if(submitted){connected=false;params=null;}
  }finally{busy=false;syncPublish();}
});
refresh.addEventListener('click',load);
try{identity=await loadIdentity();showIdentity();}catch{$('identity-status').textContent='Local key storage unavailable. Identity creation disabled.';$('create-identity').disabled=true;$('import-identity').disabled=true;}
await load();
