# Paradise consumer design — Agent context and formatting

Continues [creation library and rooms](paradise-community-library-design.md).
One native shell; optional separate desktop companion remains a deliberate
user action. Recall is an independent encrypted private host, not part of
Agent's provider context, transcript, search index, or tool authority.

## Implementation

Private Recall is accessible from Agent home or an existing Agent session.
No model/provider is required. The existing Recall child bridge uses the
same canonical owner-only vault directory and wire commands. The unlocked
UI shows selected capture only when explicitly enabled, a local query, one
exact authorized reference and a preview that never sends. Editing the
query invalidates the selection and any preview. Destructive deletion
requires explicit review of the complete selected reference in a bounded,
scrollable dialog; Cancel is the default. Lock hides/clears all private
inputs, selected data and reply; the serialized child drains any accepted
operation, then EOF closes the vault and zeroizes its key. Route departure,
minimize, app deactivation and shutdown revoke presentation without
auto-unlock. Returning restores the original Agent route, scroll and focus.
No automatic clipboard/recording, model invocation, network or credential
sharing; no new permission, dependency or capture source.

Companion appearance is an inline disclosure, with one set of color,
accessory, animation and reduced-motion controls. The optional desktop
window mirrors the same actual bounded Agent status and cosmetics
without duplicate configuration; only deliberate Open desktop companion
shows it. Hide restores focus to the inline action. No provider connection
is initiated by cosmetic selection. Existing standalone fallback remains.

## Formatting audit and repairs

Observed on actual native Apple Silicon Mac: duplicated focus halo around
source-list glyphs; clipped left edge of route focus ring; inconsistent
home-vs-hosted heading color; varying caption alignment and excess spacing
on contextual home rows; needless tab chrome space in locked Community;
selected overlapping Canvas card and its resize handle obscured by later
cards; tall vertical companion configuration and oversized floating panel;
empty undiscovered model/account pickers and inactive download controls.

Repairs reuse canonical native design tokens: one full source focus ring
with keyboard indicator, route scroll gutters, consistent Sanguine home
headings, aligned button columns and compact semantic rhythm, no phantom
tab chrome, transient selected-card presentation order with exactly
matching hit testing (no durable reorder or geometry rewrite), side-by-side
companion preview and settings, fitted optional desktop panel, dynamic
setup rows only after actual discovery or active operation. Actual route
and approval safety paths remain intact. Glass is confined to the original
native search control. Opaque fallback was forced only in the isolated
QA build, not via system preferences.

Actual minimum dark and normal light native screenshots/AX checked Canvas,
Community locked and home, Agent setup (all three provider forms), Recall,
Companion and Cmd+K. The selected overlapping tool visibly came forward
with its resize handle; selecting another visible card did not mutate
geometry. No actual layout-constraint warnings were observed in the
isolated app logs. Recall test saved a disposable reference, paused,
searched, previewed without sending, edited the search to revoke stale
selection, locked, reopened while offline, and confirmed persistence.
Cancellation left the record intact; explicit approval deleted only the
synthetic record, and search returned no matches. Route departure removed
private UI; reentry restored Agent and required fresh explicit unlock.
Companion color change affected only the appearance; opening and hiding
the deliberate desktop window restored focus. No real user data, network,
model login/inference or paid action.

Mac portable regression: 589/589 (actual private Unix ACP), protocol 5/5.
Native package smoke adds hosted Recall locked mount, route exit/EOF/reopen,
separate real synthetic encrypted vault reopen/close and inline cosmetic
presentation assertions; old tests retained with explicit new source
contracts.

## Remaining

Continue full visual inventory of long/multiline content, advanced profile,
review and developer forms, localization/large text, real VoiceOver and
accessibility setting combinations, rapid window resize and high-density
data. Clean-recipient Finder/Gatekeeper and representative actual model
TTFT remain separate release gates. Do not claim every possible formatting
issue is resolved or enable unapproved inference.

Native packaging remediation: initial new Recall shell smoke stopped at
exit 68; no installer was retained. Two targeted exact-source launcher
reproductions passed in private relocated copies, including the long install
path. The updated smoke explicitly waits for actual Community revalidation
and separates exact Recall EOF and restored Agent assertions with distinct
failure codes. This preserves the real route gate rather than bypassing it.
Standalone destructive synthetic Recall proof now has its own owner-only
fixture; the shell asserts it never created vault bytes merely by opening
the locked view. Both repaired native relocated launcher and actual
standalone/hosted Recall proof passed before rebuilding.
