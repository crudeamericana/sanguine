# Native compact-window and keyboard QA

Baseline: exact private beta `3dfe72d9`; Apple Silicon Mac16,12,
macOS 27.0.1; isolated owner-only QA app with network denied, app-only
light/dark appearance and existing 1000×640-point minimum. No owner live
application, workspace, system preferences or provider account accessed.

## Reproduced and repaired

- Community Account opened at recovery rather than the vault heading;
  use a flipped scroll document so the top is first without changing
  local feed scroll restoration, identity gates, or review behavior.
- Tab moved keyboard focus down to offscreen Canvas fields; retain native
  dispatch then reveal only the current mounted, nonhidden control
  (including the field editor's owning control) in the route viewport.
  No remapped keys, forced focus across routes, or interception of sheets.
- Canvas's fixed 340-point board clipped the bottom at the minimum window.
  Derive a bounded 240–340-point hosted viewport from available height,
  leaving normalized world geometry and standalone rendering unchanged.
- Reviewed creation did not return to the board; after a successful
  approved placement, reveal the board and select only the uniquely added
  object, if identifiable. Cancelled/failed review remains unchanged.

## Baseline real interaction evidence

Light mode: native Command-2/3 navigation, Cmd+K / typed query / Return,
white-on-Sanguine active and primary controls, focus indicators, Agent
labels, exact staged disposable literal creation (no permission/network),
physical drag (0,0 → 128,76), physical resize (490×490 → 571×602),
exact undo (restored dimensions, retained position), Right-arrow proposal
then cancel. Reopened the same isolated state offline and confirmed the
card remained in its moved position.

Existing opt-in native aggregate probe (actual interactions, not display
photon measurement): palette refresh handler n=7 p50 0.613ms, p95
2.542ms; Canvas preview drawing n=4 p50 5.769ms, p95 27.530ms. Small
sample, not a release benchmark; Canvas has a tail above 16.7ms. Never
collect prompts, identities, or per-keystroke timestamps.

## Repaired actual native interaction evidence

At the same minimum window in light and dark, screenshots confirm complete
board bounds, readable focus and Sanguine controls, Community vault heading
visible at scroll position zero, and keyboard Tab scrolling the literal
editor into view. The light-mode second reviewed placement returned focus
to the board. The final dark-mode third reviewed placement uniquely selected
the new card; Right-arrow review affected only that card, not the existing
two. Cancelled Right-arrow, physical drag and resize previews retained the
exact approved geometry. The first two cards persisted across a real offline
reopen from light into dark appearance. The final dark run retained seven
palette handler samples: p50 0.770ms / p95 2.149ms; four Canvas preview
draw samples: p50 4.956ms / p95 26.588ms. Not a statistically representative
improvement claim; tail frame work remains to be measured.

## Gate

Actual app-scoped AX and screenshots at minimum size, both native
appearances; verify active route, key traversal, full board, reviewed
placement and locked Community heading. Full portable/protocol/native
package checks, exact separately retained DMG, signed inventory and
network-denied relocated reopen. Clean standard-account Finder,
VoiceOver/Reduce Motion user-level acceptance, robust frame-time sample
and real authorized local-model TTFT remain distinct gates. No system
settings, provider calls, live user data, or unshipped 7A/7B activation.
