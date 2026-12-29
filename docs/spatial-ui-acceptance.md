# Spatial Canvas interaction acceptance

The pinned 0.0.23 Blood manual documents click and key events, not continuous pointer capture on declarative desktop views. The existing Blood canvas reads the bounded v3 geometry records (and older v2); the actual drag editor uses AppKit within the existing Tools window, without a new dependency. Native acceptance must verify the signed candidate on a Mac.

* Drag a card to move it or its selected bottom-right handle to resize. Local preview only while dragging. Release submits a geometry intent carrying the observed canonical revision. Escape cancels. Reject out-of-range host geometry and clamp local motion.
* A keyboard or accessibility user selects a tool and uses arrows or visible move/resize buttons. A move or resize goes to the trusted host's reviewed exact approval flow. Cancel leaves persisted data unchanged; stale revision must fail closed.
* Floating tools use the same stable ID and authoritative snapshot, update name, content and dimensions on a committed geometry change, close on removal or transport failure; no independent widget process.
* Shared-board Remix opens a private draft, never installs automatically. Draft geometry edits are private, discard explicit, placing/exporting requires exact review and existing host apply. No draft floating tool.
* Mac smoke: check geometry clamp, keyboard/trackpad, drag release review, decline and stale revision, 2 independent tools (overlap/order), close/remove and host-failure floating lifecycle, launch/reopen, migration v2→v3, and draft route. Portable source-policy checks are not native execution proof.


Blood spatial overview uses the pinned [View.canvas signature](https://github.com/anomalyco/blood/blob/v0.0.23/pkg/ui/view.blood), [Ctx.line and tri_solid](https://github.com/anomalyco/blood/blob/v0.0.23/pkg/ui/canvas.blood), and the [official showcase](https://github.com/anomalyco/blood/blob/v0.0.23/pkg/ui/examples/smoke.blood). It renders a bounded 240-point map with 4-point inset; each of four widgets contributes two translucent triangles and four strokes using actual host coordinates, followed by an accessible numbered color-keyed literal list. v2 retains its existing list. Verify overlapped rectangles, visual identity, and native clipping on Mac; no native execution claimed.
