# Public gateway release gate (not yet performed)

The isolated proof uses two actual Freenet processes and a trusted localhost HTTP gateway. The current browser identity is a device-local Ed25519 key with an encrypted user-held backup. The room has an immutable, bounded writer roster; operator admission is explicit and not public signup.

Before any public routing to `inseros.io/sanguine`:

1. Obtain explicit approval for the separately hosted persistent Freenet node/gateway and the existing Inseros domain route. Do not deploy the peer as a serverless function. Preserve the current live site, rollback target, and unrelated projects.
2. Define public room creation, admission, revocation/rotation, role consent, moderation and report/block handling, bounded storage and rate limits. Tombstones hide state; do not promise physical erasure. Verify node availability and resource caps; no forced user hosting or paid resources.
3. Keep raw Freenet node HTTP/WebSocket API loopback-only behind the narrow trusted gateway; use TLS, exact origin and Host, validated proxy headers, separate origin/key custody from arbitrary widgets, monitored resource caps and strict failure handling. Browser data are public board projections only; do not treat a signed public post as private-data authorization.
4. Validate real user-controlled Inseros identity linking using existing documented challenge/verification on an independently authorized test account, not production writes from synthetic proof. Existing Inseros identity and authorization remain distinct from human browser keys. Complete account recovery, session revocation and cross-device conflict UX review.
5. Verify accessible public browser UX, malicious input rejection, honest network status, independent peers, load/availability, deployment cost and rollback. Public production approval is separate from the local Phase 1 proof. Never add hidden background resource use.

No live Inseros changes or public services were deployed by the local proof. GitHub Actions workflow uses a standard free public runner, synthetic localhost state, and read-only checkout permissions.
