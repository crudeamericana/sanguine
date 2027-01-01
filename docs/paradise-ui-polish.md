# Paradise native polish — first hands-on beta repair roadmap

Baseline: first Apple Silicon private beta, native product `e8a5cc7`,
acceptance harness `1480f13`, documentation `574f644`. Preserve its
installer and the owner’s installed app/data. This is a separate Mac-first
candidate, not a new feature release or an activation of unshipped 7A/7B work.

## Repair slice — route, layout, identity, context

1. **Route ownership.** After the existing leave/review/busy gate succeeds,
   commit the active route and its footer together. Do not let a sample
   completion from an earlier route generation overwrite the current footer.
   Keyboard/search route navigation targets the still-mounted current rail
   control; cancelled search retains its previous focus. No implicit process
   launch, authority changes or forced departure from pending review.
2. **Canvas viewport.** Hosted tools use the shell's single vertical scroll;
   tab intrinsic content determines height. Standalone tools keep their
   bounded scroll. Tab switches restore the outer viewport to top. Keep
   exact action details independently bounded, board clipping, review,
   keyboard/gesture transforms, durable transaction and conflict-aware undo.
3. **Visual semantics.** Generate one native button treatment from the
   canonical Sanguine/on-accent tokens, including explicitly attributed
   titles (AppKit bordered content tint alone is unreliable). Use it for
   active shell navigation, primary cards, Search CTA and the Agent
   connection disclosure; the Agent segment uses Sanguine. Retain system
   keyboard focus indicators and accessible native controls. Do not change
   global system appearance.
4. **Agent setup presentation.** Associate setup diagnostics with their
   intrinsic connection panel (including background plan status); clear stale display when changing
   panels. Prevent mode switches during a busy owned request. The internal
   reply, chosen provider, grants and approved transcript are not changed
   by this display reset. No external request, model download, BYOK or
   permission expansion.
5. **Proof and update.** Actual Mac screenshots and AX on owner-only,
   network-denied disposable QA state; exercise keyboard navigation, literal
   creation, reviewed drag, resize, undo, and reopen. Run full portable and
   independent protocol checks, all native checks and signed self-contained
   package smoke before retaining a distinct private update DMG. No
   replacing live owner data or the prior installer.

## Next, in order

- See [native compact-window and keyboard QA](paradise-native-viewport-qa.md) for the next implemented repair slice. Fresh recipient Finder install/reopen and a guest usability pass across
  dark/light appearance, keyboard/VoiceOver, smaller viewport and Reduce
  Motion. Record actual p50/p95 route/Canvas input-to-paint and memory,
  rather than reporting visual perception as a measured latency result.
- Consumer-quality design pass: make the board-first entry and creation
  workflow less utility-like; consistently emphasize core actions and
  progressive disclosure across Canvas, Community, Agent. Maintain
  Apple-native affordances, Sanguine identity, clear focus and contrast.
- Only then revisit production verified-local streaming/TTFT (7A) and
  spatial/executable creation acceptance (7B) under their existing
  independent safety, performance and real native gates. This repair
  does not authorize predictive network traffic, code execution or
  release/public deployment.

Clean-recipient manual acceptance and Developer ID/notarization remain
separate release gates. Ad-hoc local package integrity is not notarization.
