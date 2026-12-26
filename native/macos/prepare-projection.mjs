// Trusted operator-only conversion of an approved app store view into a bounded
// literal native shell projection. The Blood UI never consumes untrusted code.
import fs from 'node:fs';
import path from 'node:path';
import {AppStore} from '../../packages/app-framework/store.mjs';
const [storeDir,packageDir,workspace]=process.argv.slice(2);
const store=new AppStore(storeDir);
const bytes={manifest:fs.readFileSync(path.join(packageDir,'manifest.json')),artifact:fs.readFileSync(path.join(packageDir,'widget.json')),source:fs.readFileSync(path.join(packageDir,'source.txt'))};
const proposal=store.inspect(bytes);
// This is a predefined reviewed first-party fixture. Exact digest and no grants.
if(proposal.manifest.id!=='first-blood-widget'||proposal.resources.length!==0)throw Error('fixture only');
store.install(bytes,{digest:proposal.digest,resources:[]});
const view=store.render(proposal.manifest.id,new Map());
if(view.blocks.length!==1||view.blocks[0].type!=='text'||view.blocks[0].text!=='Sample checklist: 3/4 ready')throw Error('unexpected verified fixture');
const st=fs.lstatSync(workspace);if(!st.isDirectory()||st.isSymbolicLink()||(st.mode&0o077)!==0)throw Error('private workspace required');
fs.writeFileSync(path.join(workspace,'approved-widget.txt'),view.blocks[0].text,{mode:0o600,flag:'wx'});
console.log('PASS: native shell projection produced from explicitly approved exact Blood artifact');
