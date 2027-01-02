#!/usr/bin/env python3
"""Operator-only exact packaged launch and idle instrumentation. No user state."""
import ctypes
import json
import math
import os
import re
import selectors
import signal
import stat
import subprocess
import sys
import time
from pathlib import Path

READY = re.compile(rb"PARADISE_PERF_READY ([1-9][0-9]*) ([1-9][0-9]*) ([0-9]+)\n\Z")
COUNT = 20
SAMPLES = 20


def aggregate(values):
    if not values or any(not math.isfinite(x) or x < 0 for x in values):
        raise ValueError("Invalid measurement")
    xs = sorted(values)
    return {"samples": len(xs), "p50": xs[(len(xs)-1)//2],
            "p95": xs[(95*len(xs)+99)//100-1], "max": xs[-1],
            "mean": sum(xs)/len(xs)}


class RusageV0(ctypes.Structure):
    _fields_ = [("uuid", ctypes.c_uint8*16)] + [(name, ctypes.c_uint64) for name in (
        "user", "system", "package_wakeups", "interrupt_wakeups", "pageins", "wired", "resident",
        "footprint", "started", "exited")]


def sampler():
    lib = ctypes.CDLL("/usr/lib/libproc.dylib", use_errno=True)
    fn = lib.proc_pid_rusage
    fn.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_void_p]
    fn.restype = ctypes.c_int
    def sample(pid):
        raw = RusageV0()
        if fn(pid, 0, ctypes.byref(raw)) != 0 or not raw.started or raw.exited:
            raise RuntimeError("Owned process unavailable for measurement")
        return {"cpu": raw.user + raw.system, "rss": raw.resident,
                "footprint": raw.footprint, "started": raw.started}
    return sample


def private_dir(path, empty=False):
    p = Path(path)
    if not p.is_absolute() or p.resolve(strict=True) != p:
        raise ValueError("Canonical private directory required")
    st = p.stat()
    if st.st_uid != os.getuid() or stat.S_IMODE(st.st_mode) != 0o700 or not stat.S_ISDIR(st.st_mode):
        raise ValueError("Owner-only directory required")
    if empty and any(p.iterdir()):
        raise ValueError("Fresh directory required")
    return p


def parse_ready(data, expected_parent):
    m = READY.fullmatch(data)
    if not m or len(data)>256:
        raise ValueError("Invalid board readiness marker")
    parent, child, inside = map(int, m.groups())
    if parent != expected_parent or child == parent or child>2**31-1 or inside > 20_000_000_000:
        raise ValueError("Invalid owned process or readiness timing")
    return parent, child, inside


def observe_ready(process, begin):
    data = b""
    end = time.monotonic() + 20
    with selectors.DefaultSelector() as sel:
        sel.register(process.stdout, selectors.EVENT_READ)
        while time.monotonic() < end:
            if not sel.select(max(0, end-time.monotonic())):
                break
            more = os.read(process.stdout.fileno(), 4096)
            if not more:
                break
            data += more
            if len(data) > 256:
                raise ValueError("Unexpected diagnostic output")
            if b"\n" in data:
                now = time.monotonic_ns()
                parent, child, inside = parse_ready(data,process.pid)
                if inside>now-begin: raise ValueError("Internal time exceeds observed process time")
                return parent, child, (now-begin)/1e6, inside/1e6
    raise RuntimeError("Packaged Canvas readiness deadline exceeded")


def measure_run(app, state, mode, log, sample=None):
    state.mkdir(mode=0o700)
    private_dir(state, True)
    with log.open("xb") as err:
        os.chmod(log, 0o600)
        begin = time.monotonic_ns()
        process = subprocess.Popen(["/usr/bin/sandbox-exec", "-p", '(version 1) (allow default) (deny network*)',
                                    str(app), "--package-performance-smoke", str(state), mode],
                                   stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=err,
                                   start_new_session=True)
        try:
            parent, child, ready_ms, internal_ms = observe_ready(process, begin)
            idle = None
            if mode == "idle":
                if sample is None:
                    raise ValueError("Idle sampler required")
                # Identify only the exact owned child, not all user processes.
                ppid = subprocess.check_output(["/bin/ps", "-p", str(child), "-o", "ppid="], text=True, timeout=2).strip()
                if ppid != str(parent):
                    raise ValueError("Reported host is not the owned child")
                time.sleep(2)
                before = [sample(parent), sample(child)]; last = time.monotonic_ns()
                initialCPU=sum(x["cpu"] for x in before);initialTime=last
                cpu, rss_parent, rss_host, footprint = [], [], [], []
                for _ in range(SAMPLES):
                    time.sleep(1)
                    after = [sample(parent), sample(child)]; now = time.monotonic_ns()
                    if any(a["started"] != b["started"] or a["cpu"] < b["cpu"] for a,b in zip(after,before)):
                        raise RuntimeError("Owned process identity changed")
                    cpu.append(100*sum(a["cpu"]-b["cpu"] for a,b in zip(after,before))/(now-last))
                    rss_parent.append(after[0]["rss"]/2**20);rss_host.append(after[1]["rss"]/2**20)
                    footprint.append(sum(a["footprint"] for a in after)/2**20)
                    before,last = after,now
                idle={"combinedCPUPercentOfOneCore":aggregate(cpu),"appRSSMiB":aggregate(rss_parent),
                      "hostRSSMiB":aggregate(rss_host),"combinedPhysicalFootprintMiB":aggregate(footprint),
                      "wholeIdleCPUPercent":100*(sum(x["cpu"] for x in before)-initialCPU)/(last-initialTime),
                      "settleSeconds":2,"samplePeriodApproxSeconds":1}
            if process.wait(timeout=40) != 0 or process.stdout.read(256):
                raise RuntimeError("Packaged diagnostic failed or emitted unexpected output")
            if any((state/x).exists() for x in ("workspace/layout.txt","workspace/canvas-board.txt","local-social","recall","agent-plan")):
                raise RuntimeError("Unexpected private mutation or route startup")
            return ready_ms,internal_ms,idle
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGTERM)
                try: process.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL);process.wait(timeout=3)
            process.stdout.close()


def main():
    if sys.platform != "darwin" or os.uname().machine != "arm64" or len(sys.argv)!=6:
        raise ValueError("Apple Silicon operator only")
    app, scratch, source, artifact, evidence = sys.argv[1:]
    if not re.fullmatch(r"[0-9a-f]{40}",source): raise ValueError("Exact source required")
    image=json.loads(artifact)
    if set(image)!={"sha256","bytes"} or not re.fullmatch(r"[0-9a-f]{64}",image["sha256"]) or not isinstance(image["bytes"],int) or not 0<image["bytes"]<=512*2**20:
        raise ValueError("Exact image metadata required")
    scratch=private_dir(scratch,True);evidence=private_dir(evidence,True)
    app=Path(app)
    if not app.is_absolute() or app.resolve(strict=True)!=app or app.name!="Paradise" or app.parent.name!="MacOS" or app.parent.parent.name!="Contents" or app.parent.parent.parent.name!="Paradise.app":
        raise ValueError("Canonical relocated packaged executable required")
    os.umask(0o077)
    starts=[];internal=[]
    for i in range(COUNT):
        a,b,_=measure_run(app,scratch/f"launch-{i:02}","launch",scratch/f"launch-{i:02}.log")
        starts.append(a);internal.append(b)
    _,_,idle=measure_run(app,scratch/"idle","idle",scratch/"idle.log",sampler())
    hardware={"arch":"arm64","macos":subprocess.check_output(["/usr/bin/sw_vers","-productVersion"],text=True).strip(),
              "model":subprocess.check_output(["/usr/sbin/sysctl","-n","hw.model"],text=True).strip()}
    start=aggregate(starts)
    report={"format":"paradise.macos.packaged-performance.v1","status":"partial-native-performance-evidence",
            "source":source,"image":image,"hardware":hardware,"manualAcceptance":False,
            "processSpawnToBoardDisplayMs":start,"mainEntryToBoardDisplayMs":aggregate(internal),"idle":idle,
            "diagnosticTargets":{"newProcessP95Under2000ms":start["p95"]<=2000,
                                  "idleCombinedMeanCPUUnder1Percent":idle["wholeIdleCPUPercent"]<=1},
            "scope":"Fresh synthetic private state per new process, real local board snapshot and displayIfNeeded, 10ms readiness poll, OS caches retained; idle normal AppKit event loop with exact launcher and owned local host. CPU excludes operator and OS/compositor, RSS/footprint not unique shared memory. No physical input, Finder, cold disk, model or full manual acceptance."}
    with (evidence/"performance.json").open("x") as f: json.dump(report,f,indent=2);f.write("\n")
    print(json.dumps(report,indent=2))


if __name__=="__main__":
    try: main()
    except Exception as exc:
        print(str(exc),file=sys.stderr);sys.exit(1)
