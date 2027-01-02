import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const read=n=>readFileSync(new URL('../../native/macos/'+n,import.meta.url),'utf8');
const launcher=read('launcher.swift'),runner=read('measure-package-performance.py'),script=read('measure-private-dmg.sh');
test('packaged native diagnostic requires fresh owner-only root and exact local board ready in regular app loop',()=>{
 const root=launcher.slice(launcher.indexOf('static func freshPerformanceRoot'),launcher.indexOf('static func main(){'));
 assert.match(root,/canonicalPath\(path\)==path/);assert.match(root,/st_uid==getuid\(\),\(info.st_mode & 0o777\)==0o700/);assert.match(root,/parentInfo.st_uid==getuid\(\),\(parentInfo.st_mode & 0o777\)==0o700/);assert.match(root,/contentsOfDirectory\(atPath:path\)\)\?\.isEmpty==true/);
 const mode=launcher.slice(launcher.indexOf('        if perf{\n#if PARADISE_INLINE_CANVAS'),launcher.indexOf('        }else if smoke{'));
 assert.match(mode,/l\.openWorkspace\(\)/);assert.match(mode,/l\.performanceHostPID,l\.window\.isVisible/);assert.match(mode,/timer\.invalidate\(\);l\.window\.displayIfNeeded\(\)/);assert.match(mode,/15_000_000_000/);assert.match(mode,/l\.shutdown\(\);exit\(l\.inlineHostStopped/);assert.match(mode,/app\.run\(\)/);assert.doesNotMatch(mode,/openSocial|openLocalAgent|connect|terminal|request\(/);
});
test('exact private DMG performance smoke binds image/source, checks signed relocated bytes before and after and only runs network-denied fresh states',()=>{
 assert.match(script,/acceptance-evidence\.mjs" preflight/);assert.match(script,/hdiutil attach "\$LOCAL_IMAGE" -readonly/);assert.match(script,/provenance .*BUILD-PROVENANCE\.json/);assert.equal((script.match(/bundle-inventory\.mjs" compare/g)||[]).length,2);assert.match(script,/COPYFILE_EXCL/);
 assert.match(runner,/COUNT = 20/);assert.match(runner,/SAMPLES = 20/);assert.match(runner,/deny network\*/);assert.match(runner,/ppid != str\(parent\)/);assert.match(runner,/a\["started"\] != b\["started"\]/);assert.match(runner,/workspace\/canvas-board\.txt/);assert.match(runner,/manualAcceptance":False/);assert.doesNotMatch(script,/spctl --(?:disable|master-disable)|sudo|xattr -d|\/Applications\//);
});
test('performance helper aggregate and readiness marker reject invalid evidence',()=>{
 const path=fileURLToPath(new URL('../../native/macos/measure-package-performance.py',import.meta.url));
 const python=`import importlib.util,sys\ns=importlib.util.spec_from_file_location('perf',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)\nassert m.aggregate(list(range(1,21)))=={'samples':20,'p50':10,'p95':19,'max':20,'mean':10.5}\nassert m.parse_ready(b'PARADISE_PERF_READY 10 11 10\\n',10)==(10,11,10)\nfor args in [(b'PARADISE_PERF_READY 10 10 1\\n',10),(b'PARADISE_PERF_READY 10 11 20000000001\\n',10),(b'PARADISE_PERF_READY 10 11 1\\nextra',10),(b'PARADISE_PERF_READY 10 11 1\\n',12)]:\n try:m.parse_ready(*args)\n except ValueError:pass\n else:raise AssertionError('accepted invalid readiness')\nfor values in [[],[-1],[float('nan')]]:\n try:m.aggregate(values)\n except ValueError:pass\n else:raise AssertionError('accepted invalid aggregate')`;
 execFileSync('python3',['-B','-c',python,path],{stdio:'pipe'});
});
