// Synthetic test-only files for native GUI smoke. No network or actual account.
import {writeFileSync} from "node:fs";
import {join} from "node:path";
import {generateKeyPairSync} from "node:crypto";
import {makePackage,inspectPackage} from "../../packages/app-framework/protocol.mjs";
import {exportPublication} from "../../packages/community-index/publication.mjs";
const dir=process.argv[2];if(!dir?.startsWith("/"))throw Error("fixture directory required");
writeFileSync(join(dir,"catalog.json"),JSON.stringify({schemaVersion:1,capturedAt:"2026-12-24T23:11:42Z",repos:[{name:"example/widget",owner:"example",commit:"a".repeat(40),description:"Synthetic widget",license:null,archived:false,pushedAt:"2026-12-24T12:00:00Z"}]}),{flag:"wx",mode:0o600});
const bytes=makePackage({id:"synthetic-phase3-widget",version:"1.0.0",title:"Native widget",license:"MIT",blocks:[{type:"text",text:"Synthetic approved widget"}]});
const p=inspectPackage(bytes),{publicKey,privateKey}=generateKeyPairSync("ed25519");
const env=exportPublication(bytes,{author:publicKey.export({format:"der",type:"spki"}).subarray(-32).toString("hex"),privateKey,licenseText:"Synthetic test notice",attribution:"Synthetic author",approval:{digest:p.digest,resources:[]},licenseReviewed:true});
writeFileSync(join(dir,"publication.json"),JSON.stringify(env),{flag:"wx",mode:0o600});
