# Fresh-agent widget proof

Original independent fresh agent source. Without prior Blood-specific code supplied, the agent read the version-matched bundled guidance and authored a simple checklist widget: computes completed item count over a synthetic Boolean list, outputs canonical Sanguine data-only JSON. Package declares only Stdio capability and compiler pin 0.0.23. No external dependencies, files, network, crypto or system access in source.

Local actual Blood compiler VM test 2/2, check and lint pass, re-run inside isolated network namespace. Local native build could not link because Clang is absent; standard public CI run 51948003433 at exact commit 8432d6b83c17ddf16be176fe17ad6dbff377129f succeeded with Clang 18.1.3, actual native compile and execution in a loopback-only namespace, exact output and approved host lifecycle. See docs/phase2-verification.md. No external or user data.
