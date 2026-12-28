# Paradise: official ChatGPT plan sign-in and installed-agent BYOS

This is Paradise-owned implementation based on the public official protocol; no DevKit or T3 Code code/dependency. No model weights, OAuth SDK, provider CLI or third-party UI framework bundled. Existing platform/runtime security primitives remain. No paid/remote use without separate provider eligibility approval.

## Native user flow
Open AI chat → ChatGPT plan accounts → Continue with ChatGPT. The explicit eligible local/OSS consent opens the system browser at the documented OpenAI authorize endpoint. No pasted credentials. The trusted Node child creates a one-attempt loopback callback on 127.0.0.1, exact host/path, no query logging, fresh state/nonce/PKCE; closes on callback/cancel/expiry. Validated signed identity, exact issued client and granted plan scopes, separate account labels and selected model. Native helper uses macOS Data Protection Keychain, single private record, no tokens in UI/argv/env/logs, no insecure fallback. Owner-private process lease serializes rotating refresh. Native status polls only while user explicitly started sign-in. User chooses account and available model and consents each text turn, no tools/history/recall or API-key fallback. Account sign-out attempts official revocation and clears local tokens even if remote unconfirmed; retains registration for later sign-in. Usage management links official ChatGPT settings. Existing local and BYOK paths remain optional. No live sign-in/provider enrollment/inference, real account or credential used during build. Actual Mac Keychain entitlement/runtime suitability and signed bundle must pass before shipping.

## Google and Grok
Google explicitly permits clients using unmodified Antigravity via ACP under its published rules; T3's documented strategy is an official installed agent runtime, not a model proxy. Paradise's independent reviewed preset uses fixed `agy acp --process-per-session --sandbox`; official login belongs to the user's agent. Grok Build exposes official `grok agent stdio` ACP (preset uses no-auto-update); user chooses existing provider account/plan in that official runtime. Direct subscription API use not established for Paradise; no credential scraping, quota pooling or raw proxy. Google AI Ultra participating app routes do not authorize an unlisted app. Optional installed provider runtime launch remains fail-closed pending real Apple Silicon runtime containment, provider-managed HOME/keyring/overage behavior and process tree stop proof. Current existing private ACP endpoint and synthetic exact preset tests are distinct from real provider sign-in. Never require these tools, and do not copy/vendor T3.

Primary sources:
- https://developers.openai.com/siwc/token-sharing-open-source/sign-in
- https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions
- https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference
- https://auth.openai.com/.well-known/openid-configuration
- https://antigravity.google/docs/faq/
- https://antigravity.google/docs/ide/extensions/acp/
- https://t3.codes/docs/providers-antigravity
- https://docs.grok.com/build/cli/headless-scripting
- https://docs.grok.com/x-subscription/overview

## Next product addition after connectivity
Sanguine Terminal + native Paradise CLI: optional developer surface for technical users, not a mandatory dependency. Real interactive terminal/PTY and command-driven workspace/projects/approved agents, human shell clearly separate from agent capability grants. Existing app-framework operator CLI and isolated coding workspace are not a complete terminal. Study Ghostty and Blood Mono public design patterns; independently implement within platform boundary, no copied restricted source or automatic unrestricted agent shell. Future QA with actual local native events and resource budgets.

## Executed evidence
Actual Node 24.24 Linux focused suite: 18/18 passed. Real disposable loopback callback with generated synthetic RSA identity and injected official endpoint responses; state/issuer/PKCE/token scope checks, protected-store boundary and private helper pipe + owner-exclusive lease using disposable synthetic helper, explicit discovered model, rotating refresh, remote revocation failure clears local credentials, cancellation and wrong callback denial, local bridge fail-closed absent helper, existing ACP/MCP, synthetic Antigravity/Grok fixed presets. No real provider call, account or token. Native helper source readback 9cad4cd57f89332db33c58b27be31858c7969d7b, accepts only connected AF_UNIX/private FIFO, same-subject separate registrations. Native AppKit/Keychain compilation and runtime not verified on Linux; package smoke source includes synthetic helper, actual DPK entitlement/storage gate before release. No native retry or new CI. Previous actual hosted 31/31 unchanged Step3 acceptance separately recorded. Optional deps that are not core security/platform foundations must not block standalone use.
