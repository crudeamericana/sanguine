#!/usr/bin/env bash
set -euo pipefail
: "${PARADISE_RESOURCES:?absolute installed Resources}"
TMP="$(mktemp -d)"
PID=""
trap 'if [[ -n "$PID" ]]; then kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; fi; rm -rf -- "$TMP"' EXIT
"$PARADISE_RESOURCES/bin/node" - "$TMP/port" <<'JS' &
const fs=require("node:fs"),http=require("node:http"),assert=require("node:assert/strict");
let calls=0;
const server=http.createServer(async(q,r)=>{let s="";for await(const c of q)s+=c;const v=JSON.parse(s);
assert.equal(q.method,"POST");assert.equal(q.url,"/v1/chat/completions");assert.equal(v.model,"fixture");assert.equal(v.messages.length,1);assert.equal(v.messages[0].content,"synthetic native agent");calls++;
fs.writeFileSync(process.argv[2]+".calls",String(calls));r.end(JSON.stringify({choices:[{message:{content:"native loopback fixture"}}]}))});
server.listen(0,"127.0.0.1",()=>fs.writeFileSync(process.argv[2],String(server.address().port)));
JS
PID=$!
for i in {1..50}; do [[ -s "$TMP/port" ]] && break; sleep .1; done
test -s "$TMP/port"
"$PARADISE_RESOURCES/bin/companion" --agent-smoke "$PARADISE_RESOURCES/bin/node" "$PARADISE_RESOURCES/packages/agent-host/local-bridge.mjs" "$(cat "$TMP/port")"
test "$(cat "$TMP/port.calls")" = 1
