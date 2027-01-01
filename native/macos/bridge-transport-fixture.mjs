// QA-only native pipe fixture. No network, private files, providers or tools.
import {createInterface} from 'node:readline';
const line=(text)=>JSON.stringify({ok:true,text,count:0})+'\n';
for await(const raw of createInterface({input:process.stdin})){
 const {kind}=JSON.parse(raw);
 if(kind==='short')process.stdout.write(line('short reply'));
 else if(kind==='split'){
  const bytes=Buffer.from(line('split 🌊')),i=bytes.indexOf(0xf0)+2;
  process.stdout.write(bytes.subarray(0,i));await new Promise(r=>setTimeout(r,40));process.stdout.write(bytes.subarray(i));
 }else if(kind==='duplicate')process.stdout.write(line('first')+line('second'));
 else if(kind==='oversized')process.stdout.write(line('x'.repeat(21000)));
 else if(kind==='malformed')process.stdout.write('not json\n');
 else if(kind!=='stall')process.exit(2);
}
