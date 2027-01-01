# Paradise: one creative environment, not a collection of utilities

## Design synthesis

The real Apple Silicon beta was fast and functional but visibly utilitarian:
an oversized rail of uniform buttons, launcher cards with repeated borders,
a board followed by a long form wall, and an offline preview that opened
another window. The default should feel like modern Apple Notes and
MySpace's freedom, with Sanguine as identity rather than indiscriminate
color. A meaningful board presents the human's actual work. Kanban
organization is a view of actual state; never invent lanes, due dates,
completion percentages, or a second source of truth.

- [Apple HIG materials](https://developer.apple.com/design/human-interface-guidelines/materials)
  and [AppKit WWDC25](https://developer.apple.com/videos/play/wwdc2025/310/):
  native controls and small navigation glass; content stays opaque,
  readable, and distinct. [Notes](https://support.apple.com/guide/notes/view-your-notes-apd8b73d28be/mac)
  supports the sidebar-to-content mental model.
- [Material adaptive layouts](https://m3.material.io/foundations/layout/canonical-examples/overview):
  one master/detail/supporting-pane experience rather than unrelated
  desktops. Use an inline disclosure at compact widths.
- [Fluent spacing](https://fluent2.microsoft.design/layout),
  [Carbon spacing](https://www.carbondesignsystem.com/building-blocks/foundations/spacing/overview),
  [Atlassian spacing](https://atlassian.design/foundations/spacing/),
  and [Ant layout](https://ant.design/docs/spec/layout/):
  reuse the existing generated 4/8/12/16/24/32-point native token family;
  reserve larger amounts for major sections, no random margins. Meaningful
  grouping and reflow over nested outlines. 44-point interactive hit target
  where possible; system font, labeled controls, Sanguine contrast.

## First implementable slice

Preserve the one AppKit host, Blood .23 renderer, three primary routes and
existing local bridges. The source rail is a native icon+label list with a
quiet selected row rather than red button blocks. Search uses genuine
NSGlassEffectView when available under SDK/runtime 26+, and an opaque
semantic fallback for macOS 15 or reduced transparency, contrast, or motion.
No fake glass, glass cards, animation timers or global settings.
The board becomes the main content, with direct New tool, Arrange and
Share actions plus More ways. The existing exact reviewed controls are
organized as expandable Create & review, Arrange & history, and Share &
appearance workflows; no new persistent state or duplicated authority.
New tool focuses the human-readable title, proposes an editable
local ID only for a blank or exactly saved literal form, and preserves any
unsaved/staged edits. Only exact successful placement closes creation, reveals and selects the
unique new object. Draft/review actions remain explicit, cancellable,
revision-bound and locally auditable. All standalone controls remain
available. The actual private tool count is displayed after local snapshot
verification.

Move the built-in nonpersistent offline WebKit sample into the same
Browser route, with no new NSPanel in hosted mode, same about:blank-only
navigation, disabled script/popups and unchanged CSP. It closes on route
departure; standalone fallback retained. No network browser, code
execution, credentials or provider calls.

## Next ordered slices

1. Native visual proof at min/default window, light/dark, keyboard
   accessibility and reduced-transparency fallback; exact private package
   smoke. No replacement of the owner's app/data.
2. Replace remaining launcher-style Community/Agent landing cards with
   stable contextual content/detail. Community account/vault, feed, signed
   Publish, profile/share and Agent prompt/connection setup retain authority
   gates; common toolbar and detail inspector across all three pillars.
3. Introduce a true typed Notes/board list-detail view and genuine Kanban
   lanes only once work-state schema, trusted actions, accessibility,
   migration and conflict-aware undo are specified. No fake task statuses
   or automatic mutation. Same view owns current selection and title.
4. Audit remaining optional separate windows: companion floating is an
   explicitly chosen physical affordance; original Blood view deliberately
   separate until native renderer embedding is safe. Terminal/PTy,
   private Recall, coding, Cleanup and local Freenet settings remain
   deliberate independent processes/permissions, to be hosted through
   narrowly scoped native presentation interfaces one at a time. Do not
   combine security domains to achieve visual unity.
5. Native responsiveness, performance and user accessibility acceptance;
   then 7A/7B existing independent gates. No pre-Send network or execution.

Fresh standard-account Finder acceptance, VoiceOver, Reduce Motion, full
transparency/contrast stress, statistically useful latency measurements
and real authorized model TTFT remain independent release gates.

## Actual native QA (Mac16,12, macOS 27.0.1)

A separate compiled QA app, app-local light/dark appearance, owner-only
disposable state and denied network were used; prior installer and live
workspace remained untouched. Observed real screenshots in both modes:
persistent labeled glass search, clear single selected sidebar source,
complete compact board, direct New/Arrange/Share, collapsed default
workflows, title-first focused form and readable native focus ring.
The initial draft had invisible glass content and an overlapping marker;
these were corrected and visually rechecked. The final dark run confirmed
the complete source row focus on Command-3 and Cmd+K → typed Canvas →
Return. New generated an editable ID and current draft status; unsaved
text remained when reopening creation. Actual light-mode test entered only
title/content, reviewed tool digest and separate placement digest, returned
to the selected fourth card, hid the completed form, and left the prior
three cards unchanged. A second New rotated the ID only after exact save;
an unsaved title and its ID were preserved on another New. Four cards
reopened offline in dark appearance. Arrange exposed the existing reviewed
history; Share exposed exact export controls without publishing.

Actual light-mode Browser test: the native WebKit sample, its local
detail at about:blank, and close all remained inside the same Paradise
window. No provider/website/credential/paid calls. A final small native
search handler sample retained 7 events (p50 0.248ms, p95 1.087ms);
not input-to-photon or a representative performance benchmark.

Continue with [Community and Agent state-owned presentation](paradise-community-agent-design.md).
