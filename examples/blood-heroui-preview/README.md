# Isolated BloodHeroUI candidate

Original minimal planner preview. This source is intentionally **not imported** into the native app or app package, and the third-party dependency has not been compiled or executed by Paradise. It evaluates native cards, labeled buttons, and theme switching with synthetic state only.

Before an authorized native trial, verify the v0.1.2 tag resolves exactly to `0dd182e5a1c78f29ad07b1cf88a842e9e81a9805`, review the entire minimal package graph and official UI FFI/callback boundary. Generate `package.lock` in an isolated development cache; inspect exact commits, hashes and granted capabilities before compile or run. Reject mismatches. Pin the official Blood toolchain and packages to 0.0.23 (`f3fc22cb0beab5bef698feaf274a7d472deb61af`).

The reviewed operator may then follow the upstream [standalone installation guide](https://github.com/Porabuild/BloodHeroUI/blob/0dd182e5a1c78f29ad07b1cf88a842e9e81a9805/docs/agents/installation.md): `blood pkg lock`, `blood load .`, `blood check`, `blood lint`, `blood run`. Those commands are **not** an automatic installation recipe for agents. Do not run with user files, credentials, production state, optional terminal/capture packages or public network access. Review and materialize the verified graph, then compile/render offline with a disposable workspace. Maintain LICENSE/NOTICE if code is distributed.

Acceptance: light/dark switch, completion toggle, real keyboard focus, accessibility names, reduced-motion policy, resize and quit; measure actual binary size and installed delta. Preset Blood Red is a candidate upstream theme, not the exact Paradise token palette. The dependency-free design contract remains the fallback.

Upstream [verification](https://github.com/Porabuild/BloodHeroUI/blob/0dd182e5a1c78f29ad07b1cf88a842e9e81a9805/docs/verification.md), [source](https://github.com/Porabuild/BloodHeroUI/tree/0dd182e5a1c78f29ad07b1cf88a842e9e81a9805), [license](https://github.com/Porabuild/BloodHeroUI/blob/0dd182e5a1c78f29ad07b1cf88a842e9e81a9805/LICENSE) and [notice](https://github.com/Porabuild/BloodHeroUI/blob/0dd182e5a1c78f29ad07b1cf88a842e9e81a9805/NOTICE).
