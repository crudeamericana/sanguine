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
 assert.match(companion,/read\(upToCount:4096\)/);
 assert.match(companion,/end-self\.pending\.startIndex<20000/);
 assert.match(companion,/guard self\.pending\.isEmpty else/);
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
