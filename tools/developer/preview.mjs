import {LiteralPreviewSession,readSelectedLiteral} from './literal-preview-reload.mjs';
const args=process.argv.slice(2);
if(args.length!==4||args[0]!=='--source'||args[2]!=='--approved-sha256'){
 console.error('Usage: node tools/developer/preview.mjs --source <selected file> --approved-sha256 <exact SHA-256>');process.exitCode=2;
}else{
 const session=new LiteralPreviewSession();
 try{
  const result=await session.reload(await readSelectedLiteral(args[1]),{approved:true,origin:'developer-selected-local',revision:0,sha256:args[3]});
  console.log(JSON.stringify(result));
 }catch{console.error('Approved developer preview failed; no generation published.');process.exitCode=1}
 finally{session.close()}
}
