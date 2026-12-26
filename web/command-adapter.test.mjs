import test from 'node:test';
import assert from 'node:assert/strict';
import {createReadAdapter} from './command-adapter.mjs';
test('fixed reader command returns bounded JSON; fixture only',async()=>{
 const args=['-e','process.stdout.write(JSON.stringify({posts:[{id:"a",author:"a",text:"fixture"}]}))'];
 const a=createReadAdapter({executable:process.execPath,args});
 args[1]='throw new Error("mutated")';
 assert.deepEqual(await a.status(),{connected:true});
 assert.equal((await a.read()).posts[0].text,'fixture');
 assert.equal(a.submit,undefined);
});
test('bad reader output fails closed',async()=>{
 const a=createReadAdapter({executable:process.execPath,args:['-e','console.log("not json")']});
 await assert.rejects(a.status());
 assert.throws(()=>createReadAdapter({executable:'node'}));
});
