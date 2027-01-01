# Paradise Settings and developer navigation

Baseline 1125830e2686ab41a9d8d4bba8d663b67306aed1. Native macOS presentation only; no permission, data schema, child-process command or dependency changes.

## Actual defects
On the Mac minimum dark window Settings previously appended below Canvas. Both sidebar entries appeared selected, the footer still said Canvas, developer tools appended another page below Settings, and closing Settings moved the viewport to the bottom of Canvas.

## Design and invariant
Settings and Developer tools are exclusive contexts in the existing primary window (not new primary routes or new windows). Clear Back controls, one selected sidebar row, accurate footer, aligned actions and wrapping descriptions. Separate node/coding/cleanup/companion windows remain deliberately labeled and explicitly opened; no child starts from navigation. Sample still requires exact existing approval.
Entering Settings guards busy/modal/private route state, records prior offset, invalidates scoped search, detaches underlying route, and locks Recall through its existing EOF path. Return revalidates hosted views; prior route scroll/focus restored where possible. Cmd+K in Settings only shows static allowed routes, not hidden private data. Route generation advances on utility navigation to suppress stale status.
Native package smoke now verifies one exclusive view, navigation focus, no child created, hosted Canvas and Community hide/revalidate, exact Recall child shutdown and subsequent return.

## Visual evidence
Actual light/minimum candidate: Settings/Developer header and footer visible, no underlying Canvas controls, Space activates Back and focuses the initiating Developer button, Canvas returned to exactly 0.5818965517241379 scroll fraction, scoped search returned no match for the hidden synthetic tool, Recall closed and returned to Agent with focus on Private recall. No live user data or provider call.
Next: separate advanced coding, cleanup and node window layout/keyboard audit. Preserve child execution isolation and only consolidate when it can preserve review and permission boundaries.

Actual dark/normal final candidate: entire Settings and Developer controls visible without clipping; Cmd+2 directly returned to Community and restored sidebar focus.
