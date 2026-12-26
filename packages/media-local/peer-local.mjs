// Trusted in-process peer adapter. No socket, listener, filesystem path, tracker or discovery.
// The approved source and destination stores are bound when the offer is created.
import {verifyMediaDescriptor} from "./store.mjs";
import {createHash} from "node:crypto";
const MAX_TRANSFER=32*1024*1024;
export function createLocalOffer({source,destination,descriptor,approvedSignature,rightsConfirmed=false}={}){
 if(rightsConfirmed!==true||approvedSignature!==descriptor?.signature)throw Error("explicit exact sender consent required");
 verifyMediaDescriptor(descriptor);
 if(!source||!destination||source===destination||typeof source.readPreview!=="function"||typeof destination.receivePeer!=="function")throw Error("two distinct trusted local stores required");
 const d=Object.freeze({...descriptor});
 let state="offered";
 return Object.freeze({
  descriptor:d,
  status:()=>state,
  stop(){
   if(state==="offered"||state==="reading"){state="stopped";return true}
   return false; // A committed/acquiring destination cannot be recalled; removal is separate.
  },
  async accept({approvedSignature,rightsConfirmed=false}={}){
   if(state!=="offered")throw Error("offer no longer available");
   if(rightsConfirmed!==true||approvedSignature!==d.signature)throw Error("explicit exact receiver consent required");
   state="reading";
   try{
    const bytes=await source.readPreview(d,{approved:true});
    if(state==="stopped")throw Error("offer stopped");
    if(!Buffer.isBuffer(bytes)||bytes.length!==d.bytes||bytes.length>MAX_TRANSFER||createHash("sha256").update(bytes).digest("hex")!==d.sha256)throw Error("peer transfer integrity mismatch");
    state="retaining";
    const receipt=await destination.receivePeer({bytes,descriptor:d,approvedSignature:d.signature,rightsConfirmed:true});
    state="completed";
    return receipt;
   }catch(e){if(state!=="stopped")state="failed";throw e}
  }
 });
}
