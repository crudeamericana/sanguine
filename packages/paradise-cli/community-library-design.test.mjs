import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../../native/macos/social-local.swift',import.meta.url),'utf8');
const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)+a.length));
test('repository and private room use real bounded named cards and hosted outer scroll',()=>{
 assert.match(source,/work=stack\(\[repositoryList,repositoryDetail\],immersive:true\)/);
 assert.match(source,/rooms=stack\(\[roomList,roomDetail\],immersive:true\)/);
 assert.match(source,/rows\.prefix\(128\)[^]*?repositoryKeys\.append\(id\)/);
 assert.match(source,/rows\.prefix\(64\)[^]*?roomKeys\.append\(id\)/);
 assert.match(source,/drafts\.count\)[^]*?releases\.count/);
 assert.match(source,/rows\.suffix\(128\)/);
});
test('library row selection and detail bind exact actor and currently authorized ID',()=>{
 for(const [kind,route] of [['Repository','repositories'],['Room','rooms']]){
  const select=part('@objc private func select'+kind+'Row','\n    }');
  assert.match(select,new RegExp('guard presentationReady,unlocked,selectedActor != nil,!busy,routeName\\(\\)=="'+route+'"'));
  assert.match(select,/libraryRowButtons\.contains\(where:\{\$0===sender\}\)/);
 }
 assert.match(source,/guard self\.selectedActor==owner,self\.repositoryID\.stringValue==id/);
 assert.match(source,/guard self\.selectedActor==owner,self\.roomID\.stringValue==id/);
 assert.match(source,/repositoryKeys\.contains\(id\)\{\s*repositorySelection=id/);
 assert.match(source,/data\["id"\] as\? String==id,self\.roomKeys\.contains\(id\)/);
 assert.match(source,/guard !hosted \|\| \(presentationReady && routeName\(\)=="rooms" && roomSelection==roomID\.stringValue\)/);
});
test('exact review protections persist and library lock clears all private material',()=>{
 assert.match(source,/clearCommunity\(\);clearLibraryViews\(\)/);
 assert.match(source,/resetRepositoryPresentation\(\);resetRoomPresentation\(\);repositoryContextName=nil/);
 assert.match(source,/removeLibraryRows\(roomRows\);removeLibraryRows\(roomMessages\)/);
 assert.match(source,/func toggleLibraryExact\(\)\{[^]*?repositorySelection==repositoryID\.stringValue else\{return\}/);
 assert.match(source,/guard self\.confirm\(heading,preview\+"\\nExact review digest: "\+digest,summary:summary,approveTitle:/);
 assert.match(source,/guard self\.confirm\("Review exact local action",preview\+"\\nDigest: "\+digest\)/);
 assert.match(source,/call\(\["command":"confirm","token":token,"digest":digest,"approved":true\]/);
 assert.match(source,/window\.makeFirstResponder\(button\)/);
});
test('actual native fixture tests signed named repository and room detail',()=>{
 assert.match(source,/apply\(first,\["command":"repo-create","title":"Synthetic repository"/);
 assert.match(source,/apply\(first,\["command":"room-message","room":roomID/);
 assert.match(source,/repositorySummary\.stringValue=="Synthetic repository",libraryExactPanel\.isHidden/);
 assert.match(source,/roomSummary\.stringValue=="Synthetic room",roomMessages\.arrangedSubviews\.count==1/);
 assert.match(source,/repositoryKeys\.isEmpty,roomKeys\.isEmpty,libraryRowButtons\.isEmpty,roomMessages\.arrangedSubviews\.isEmpty/);
});
