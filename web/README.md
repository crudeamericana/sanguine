# Sanguine phase-one web gateway
Dependency-free Node 22+. Start `node web/run.mjs`, visit http://127.0.0.1:8780/sanguine/. Without a real local network adapter the UI explicitly reports unavailable. Tests use injected fixtures only, not a network proof. Set `SANGUINE_BOARD_READER`, `SANGUINE_NODE`, `SANGUINE_WASM`, and `SANGUINE_PARAMS` to the reviewed native board CLI, loopback endpoint, absolute WASM path and absolute parameters file respectively. The command is fixed to `read <node> <wasm> <params>`. No arbitrary module loading. Methods: `status({signal}) -> {connected:boolean}`, `read({signal}) -> {posts:[{id,author,text}]}`, optional `submit(signedEnvelope,{signal}) -> {accepted:true,id}`. The adapter MUST validate canonical state, publish only moderated public posts, enforce local backend bounds and honor abort. Submit is disabled without the verified adapter implementation. Browser never receives a raw node socket or signing keys. No credentials on gateway. This is loopback-only, not a public reverse-proxy configuration; production requires separately verified TLS and gateway abuse/rate control.

`command-adapter.mjs` is an optional adapter factory for a fixed native reader executable and fixed arguments. Its subprocess receives no inherited credentials or request-supplied arguments, and stdout is bounded. It deliberately has no submit method. The reader must independently query actual Freenet state, validate signatures and contract parameters, and project moderated posts. A fixture command is never network proof.

For a genuine isolated network verification, after another peer publishes a signed visible post:
```
node web/live-check.mjs /absolute/sanguine-board-cli 127.0.0.1:7509 /absolute/contract.wasm /absolute/params.json "expected text"
```
The checker reads through the native reader and compares the exact moderated public projection over HTTP. It requires a live node and expected signed post. It never publishes state or substitutes fixture data.
