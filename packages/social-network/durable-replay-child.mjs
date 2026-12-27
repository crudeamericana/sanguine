// Synthetic one-shot, invoked only by the durable restart test; key is never argv, env or log.
import {openJournal} from './journal.mjs';
import {createSocialGraph} from './graph.mjs';
process.once('message',async m=>{
 let journal;
 try{if(!m||!Buffer.isBuffer(m.key)||m.key.length!==32)throw Error('synthetic replay context');
 journal=await openJournal({root:m.root,key:m.key});m.key.fill(0);
 const graph=createSocialGraph({journal});const feed=graph.feed();await journal.close();journal=null;
 process.send({ok:true,feed},()=>process.disconnect());
 }catch{await journal?.close().catch(()=>{});if(Buffer.isBuffer(m?.key))m.key.fill(0);process.exitCode=1;process.disconnect()}
});
