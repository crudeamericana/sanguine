# Step 23: reviewed literal remix
Users can now adapt a reviewed declarative community tool rather than merely renaming it. The original signed parent and complete lineage remain unchanged. This is local-only and data-only; no arbitrary code, provider permissions, public publishing, or real identity linking.

Trusted native host API (never available to downloaded widgets or remote callers):
```js
const parent = community.inspect(rawSignedBundle);
// Show complete parent notice, attribution, lineage and resources; obtain explicit consent.
const proposal = community.remix({
  approved: true, licenseReviewed: true,
  ticket: parent.ticket, digest: parent.digest, resources: parent.resources,
  id: "my-remix", version: "1.0.0", title: "My modified tool",
  edits: [{index: 0, text: "My new heading"}]
});
// proposal.draft contains unsigned bytes, original parent digest, notice and attribution.
// proposal.parentBundle contains the complete signed ancestry.
// Display proposal.review's actual manifest, literal blocks, license/notice, resources,
// full lineage, digest and optional public signer identity, then obtain new explicit consent.
const signedLocalBundle = community.publishRemix(proposal.draft.bytes, {
  approved: true, licenseReviewed: true, ticket: proposal.review.ticket,
  digest: proposal.review.digest, resources: proposal.review.resources
}); // only possible with trusted host-injected signing identity
```

Allowed edits replace *existing literal text blocks* at unique zero-based indices. Input must actually change text, each replacement is bounded by the canonical declarative schema, and all value blocks, read grants, original license, full license text and attribution remain unchanged. The child must have a new ID distinct across all ancestors and a valid version/title. No source execution or capability increase. External signed child bundles that add capabilities also fail lineage verification. Signature establishes key use, not ownership, legal authorization or safety.

Unsigned draft export needs no signing identity, does not install, execute or publish anything, and is the current native integration target. The draft and complete signed parent bundle may be saved as approved local data. Never save/display the transient review ticket in the exported file, log, or public response. A fresh session must re-inspect the parent and reconstruct the exact edited proposal before any signing. Signing requires a fresh second one-use ticket, exact child digest and exact bytes/resources, plus an independently provided trusted host signing key; another inspection, operation, cancellation or failed approval invalidates the ticket. Render all actual child content and license literally and completely; hold operation if it cannot be displayed. No automatic install after signing; any later import/approval follows existing community controls.

Proof: `node --test packages/community-index/controls.test.mjs packages/community-index/remix.test.mjs`. Synthetic fixtures exercise actual Node Ed25519 signing, complete ancestry, exact consent, literal output, inherited grants, stale and changed content rejection. No real account or key. Native editor and signed-publication UI, public network and real identity enrollment remain separate gates.

Local execution on Node 24.24.0: all six control/remix test groups passed (the two prior controls groups and four new remix groups), using exact module/test bytes loaded as in-memory ES module URLs with only relative import specifiers resolved to those exact bytes. Synthetic Ed25519 signing and assertions executed; no filesystem, network, or real-account integration claimed.
