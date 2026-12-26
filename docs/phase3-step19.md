# Step 19 — staged local model adapter
Not integrated; Step 18 retained delivery is separately blocked by canceled macOS runner jobs. This slice keeps the existing demo provider and adds an explicit native local-model panel. No live cloud account, sign-in, model installation, or real user data used.

- Four synthetic loopback HTTP tests passed for consent, cloud-disabled requirement, model digest change, remote metadata, per-turn tool permission and redirect refusal. They are protocol tests, NOT model inference.
- Real proof script `node packages/agent-host/prove-ollama.mjs PORT` requires independently provisioned local Ollama (target v0.40.25) and exact qwen3:0.6b manifest SHA256 7df6b6e09427a769808717c0a93cadc4ae99ed4eb8bf5ca557c90846becea435, read directly from the official registry. Use a disposable runner, owned temporary model store, cloud disabled and OS-loopback-only inference after explicit weight preparation. No implicit downloads. Verify model output and actual evaluated tokens. This test has not yet run.
- Native panel changes still require actual Apple Silicon compile/UI smoke. Stop terminates the owned bridge, not the user's Ollama server.
- Existing external ACP process lifecycle/sandbox and BYOK account/Keychain authorization remain separate; no claim of completed real account connectivity.
