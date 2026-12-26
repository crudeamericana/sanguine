// Called only by explicit trusted local-node settings action.
import fs from "node:fs";import path from "node:path";import net from "node:net";import dgram from "node:dgram";
import {generateKeyPairSync} from "node:crypto";
const d=process.argv[2];
const st=fs.lstatSync(d);
if(fs.realpathSync(d)!==d||!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o077))throw Error("private directory required");
const key=path.join(d,"transport.key");
if(!fs.existsSync(key)){
 const der=generateKeyPairSync("x25519").privateKey.export({type:"pkcs8",format:"der"});
 if(der.length!==48||der.subarray(0,16).toString("hex")!=="302e020100300506032b656e04220420")throw Error("unexpected key encoding");
 fs.writeFileSync(key,der.subarray(16).toString("hex"),{mode:0o600,flag:"wx"});
}else{
 const k=fs.lstatSync(key);if(!k.isFile()||k.uid!==process.getuid()||(k.mode&0o077)||k.size!==64)throw Error("invalid private key file");
}
const tcp=net.createServer();await new Promise((resolve,reject)=>{tcp.once("error",reject);tcp.listen(0,"127.0.0.1",resolve)});const ws=tcp.address().port;await new Promise(r=>tcp.close(r));
const udp=dgram.createSocket("udp4");await new Promise((resolve,reject)=>{udp.once("error",reject);udp.bind(0,"127.0.0.1",resolve)});const port=udp.address().port;await new Promise(r=>udp.close(r));
console.log(JSON.stringify({ws,port}));
