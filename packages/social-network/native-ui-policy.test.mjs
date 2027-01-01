// Portable policy checks: native runtime assertions execute in --living-profile-smoke.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../../native/macos/'+name,import.meta.url),'utf8');
test('native social transport bounds requests, deadline and one-response framing',()=>{
 const social=read('social-local.swift');
 assert.match(social,/frameLimit=512\*1024/);
 assert.match(social,/timeoutSeconds:UInt64=45/);
 assert.match(social,/DispatchTime\.now\(\)\.uptimeNanoseconds/);
 assert.match(social,/Darwin\.poll\(&p,1,millis\)/);
 assert.match(social,/F_SETNOSIGPIPE/);
 assert.match(social,/guard self\.buffer\.isEmpty else/);
 assert.match(social,/catch\{self\.failClosed\(\)\}/);
 assert.match(social,/stalled private social transport fails closed within deadline/);
});
test('native selected-file read refuses special files and preserves 192 KiB recovery transport bound',()=>{
 const social=read('social-local.swift');
 assert.match(social,/open\(path,O_RDONLY\|O_NOFOLLOW\|O_NONBLOCK\|O_CLOEXEC\)/);
 assert.match(social,/before\.st_mode & mode_t\(S_IFMT\)\)==mode_t\(S_IFREG\)/);
 assert.match(social,/readSelectedRegular\(url\.path,limit:64\*1024\)/);
 assert.match(social,/readSelectedRegular\(url\.path,limit:192\*1024\)/);
 assert.match(social,/readSelectedRegular\(fifo\.path,limit:64\)==nil/);
});
test('native lock clears private state before custom reply and review never truncates exact payload',()=>{
 const social=read('social-local.swift');
 assert.match(social,/if r\["unlocked"\] as\? Bool==false\{self\.show\(r\);return\}/);
 assert.match(social,/guard !self\.closing else\{return\}/);
 assert.match(social,/Exact review unavailable or too large\. Nothing approved/);
 assert.doesNotMatch(social,/String\(body\.prefix\(12000\)\)/);
 assert.match(social,/button\.performClick\(nil\)/);
 assert.match(social,/communityRows\.arrangedSubviews\.isEmpty && communitySelected==nil/);
});
test('companion replaces per-byte native read with bounded chunk framing',()=>{
 const companion=read('companion.swift');
 assert.doesNotMatch(companion,/read\(upToCount:1\)/);
 assert.match(companion,/Darwin\.read\(fd,\$0\.baseAddress!,4096\)/);
 assert.match(companion,/Darwin\.poll\(&p,1,100\)/);
 assert.match(companion,/end-self\.pending\.startIndex<20000/);
 assert.match(companion,/guard self\.pending\.isEmpty,extraReady>=0,\(after\.revents & Int16\(POLLIN\)\)==0 else/);
 assert.match(companion,/self\.failed=true;self\.pending\.removeAll\(\)/);
});

test('native workspace tool bridge bounds both pipe directions and closes serially',()=>{
 const source=read('phase3-tools.swift');
 assert.match(source,/requestLimit=12000,responseLimit=50000/);
 assert.match(source,/timeoutSeconds:UInt64=45/);
 assert.match(source,/Darwin\.poll\(&p,1,millis\)/);
 assert.match(source,/F_SETNOSIGPIPE/);
 assert.match(source,/Darwin\.write\(writeFD/);
 assert.match(source,/Darwin\.read\(readFD/);
 assert.match(source,/frame\.firstIndex\(of:10\)==frame\.count-1/);
 assert.match(source,/self\.failClosed\(\)/);
 assert.match(source,/func close\(\)\{queue\.async/);
 assert.match(source,/stalled native workspace tool transport times out/);
});

test('interactive layout sketch remains literal and reviewed remix navigation sends no payload',()=>{
 const social=read('social-local.swift');
 const sketch=social.slice(social.indexOf('final class CommunityBoardSketch'),social.indexOf('final class LocalSocialPanel'));
 assert.match(sketch,/onSelect\?\(sender.tag\)/);assert.doesNotMatch(sketch,/(?:mutate|call|Process|URLSession|FileHandle)\(/);
 assert.match(social,/if ready\{let routed=self.appearancePipe.openRemix\(\)/);assert.match(social,/func openRemix\(\)->Bool\{emit\(kind:"remix",cosmetics:nil\)\}/);assert.doesNotMatch(social,/io.paradise.open-approved-remix/);
 assert.match(social,/creationPreviewID=nil;creationPreviewWidgets=\[\];creationBoardSketch.clear\(\)/);
 assert.match(social,/CommunityBoardSketch.selfTest\(\)/);
});
test('earned appearance pipe is opt-in, bounded and clearable',()=>{
 const social=read('social-local.swift');
 assert.match(social,/a.last=="--appearance-pipe"/);assert.match(social,/mode_t\(S_IFIFO\)/);assert.match(social,/F_SETNOSIGPIPE/);assert.match(social,/bytes.count<2048/);
 assert.match(social,/if count != bytes.count\{live=false;Darwin.close\(STDOUT_FILENO\)/);
 assert.match(social,/func clearPrivateViews\(preserveInitialExport:Bool=false\)\{\s*if !preserveInitialExport\{clearCanvasPublication\(\)\}\s*appearancePipe.clear/);
});
test('launcher only relays bounded supervised UI appearance and fixed remix markers',async()=>{
 const fs=await import('node:fs/promises');
 const launcher=await fs.readFile(new URL('../../native/macos/launcher.swift',import.meta.url),'utf8');
 const social=await fs.readFile(new URL('../../native/macos/social-local.swift',import.meta.url),'utf8');
 assert.match(launcher,/children\["local social workspace"\]===source/);
 assert.match(launcher,/seq.intValue==sourceSequence\+1/);
 assert.match(launcher,/data.count<=2048/);
 assert.match(launcher,/p.standardOutput=pipe;socialPipe=pipe/);
 assert.match(launcher,/p.standardInput=pipe;agentPipe=pipe/);
 assert.match(launcher,/p.standardInput=pipe;routePipe=pipe/);
 assert.match(launcher,/stopSocialRelay\(\)/);
 assert.doesNotMatch(social,/DistributedNotificationCenter/);
});
