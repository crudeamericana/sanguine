# Paradise design system — v1

This is a **trusted, data-only design and template foundation**, independent of any downloaded UI library. It does not execute an app or change what the app may access. It gives users and agents a small reusable starting point and keeps approved literal widgets working when an optional renderer is unavailable.

## Appearance

`packages/app-framework/design.mjs` exports `resolveTheme({appearance, accent, density, reducedMotion})`.

- `appearance`: `dark` (default) or `light`; `accent`: opaque six-digit RGB, default **#8C1D2C** (Sanguine).
- `density`: `comfortable` or `compact`. Both preserve 44-point control targets.
- `reducedMotion`: defaults to true. When a trusted host supports system motion preference, it may pass that explicit Boolean.
- Returned frozen tokens include semantic surface/text/secondary/border/focus/accent colors, a contrast-derived button foreground and readable accent text; spacing, system typography, corner radius and motion duration.

The host, not a widget, owns appearance preferences. Unknown fields, non-RGB colors and malformed types fail closed. Styling is independent of manifest content and exact permission approval. Renderers must use the foreground/background pair together, preserve visible focus rings (with an offset or outline against nearby fills), native labels, keyboard focus order and large targets. Color contrast math is tested; that alone does not establish native accessibility.

## Build from a starter template

Use `listTemplates()` to see three built-ins: **daily planner**, **project board**, **reading list**. Each includes named sections and example text. The sections generate ordinary `sanguine.widget.v1` literal blocks rather than custom HTML, scripts, external URLs or processes.

```js
import {listTemplates, createTemplatePackage} from './packages/app-framework/design.mjs';
import {inspectPackage} from './packages/app-framework/protocol.mjs';

console.log(listTemplates());
const bytes = createTemplatePackage('daily-planner', {
  id: 'my-daily-planner',
  version: '1.0.0',
  license: 'MIT', // choose a license you are authorized to grant
  title: 'My working day',
  values: {
    priorities: 'Prepare the morning review.',
    next: 'Write the outline.',
    notes: 'Check tomorrow’s calendar manually.'
  }
});
console.log(inspectPackage(bytes).manifest);
```

This produces a draft, never an installation or an approval. The existing AppStore and signed catalog controls are the only way to authorize an exact manifest and resources; these starters request **zero** resource grants. To modify a saved app, use a new immutable version and fresh host approval. Values are literal text, not instructions to execute or fetch anything. To build a richer read-only widget use the existing app framework and declared resource IDs with exact approvals, not new capabilities hidden in the template.

Run local checks with Node 24:

```sh
node --test packages/app-framework/design.test.mjs
```

## Optional BloodHeroUI preview — not a core dependency

The isolated `examples/blood-heroui-preview` development fixture demonstrates the source-level integration path. The upstream v0.1.2 release tag resolves to **0dd182e5a1c78f29ad07b1cf88a842e9e81a9805**; use Blood 0.0.23, official compiler and standard packages pinned to **f3fc22cb0beab5bef698feaf274a7d472deb61af**. The upstream [core](https://github.com/Porabuild/BloodHeroUI/blob/0dd182e5a1c78f29ad07b1cf88a842e9e81a9805/packages/core/package.blood) and [theme](https://github.com/Porabuild/BloodHeroUI/blob/0dd182e5a1c78f29ad07b1cf88a842e9e81a9805/packages/theme/package.blood) declare no OS capabilities. The [components](https://github.com/Porabuild/BloodHeroUI/blob/0dd182e5a1c78f29ad07b1cf88a842e9e81a9805/packages/components/package.blood) graph uses the official UI FFI and narrowly named relayout callback. The fixture requests only these UI grants; no terminal, web browser, capture, gallery, network, shell or application-owned filesystem capabilities.

Source manifests, README API examples, upstream release verification, [LICENSE](https://github.com/Porabuild/BloodHeroUI/blob/0dd182e5a1c78f29ad07b1cf88a842e9e81a9805/LICENSE) (Apache-2.0) and [NOTICE](https://github.com/Porabuild/BloodHeroUI/blob/0dd182e5a1c78f29ad07b1cf88a842e9e81a9805/NOTICE) were reviewed. Upstream reports 69 controls and 2,932,465 byte Mac gallery; its six hosted 0.1.1 jobs and local native accessibility tests are upstream evidence, **not** integrated Paradise proof. Any eventual redistributed components must retain applicable license and third-party notices. No upstream source, compiled package, icons or gallery downloaded into the main distribution in this change.

Before adopting this optional preview: review complete exact dependency source and grants, verify tag resolution before lock and inspect locked hashes, compile and run in an authorized isolated native Apple Silicon development workspace with synthetic data only. Compare cold launch, render and package deltas against current host. Test keyboard focus, labels/accessibility actions, reduced motion, resizes and theme changes. Keep the existing native host fallback if the dependency or measured budget fails. Never auto-fetch or execute this preview for a community widget. The preview uses the upstream Blood Red preset to evaluate the API; its exact colors are not the Paradise Sanguine contract. Native render and performance acceptance remain outstanding.
