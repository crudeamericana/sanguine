# Paradise native profile and exact review formatting

Baseline: verified 46507367ec4f718991d55393b492863ed10fc1aa. This is a scoped consumer UI revision, not a data or protocol migration.

## Actual Mac audit
- Before: hosted Profile and Appearance used 320-point inner scroll views, with an outer workspace scroll; disabled media actions and technical data occupied initial view; companion caption visibly truncated.
- After: one outer scrolling workspace; editable private draft comes first, exact displayed design is separately captioned, and local media/public exploration are deliberate disclosures. Full companion caption and clearer controls; default technical details closed, explicit exact review still surfaced.
- Review fields now have persistent labels; description, license notice and attribution grow to fit their text. Actual focused/unfocused long notice including an unbroken identifier was read in full; the original fixed-height implementation clipped the last line and was replaced. Layout measurement is bounded, exact string submission unchanged.
- Synthetic local vault only; no external provider/remote publish or live data. Existing reviewed exact digest, private/public distinction, rights, identity and lock controls retained; closing profile disclosure stops audio. Optional developer views remain explicit and require separate audit.

## Gates
- Native compile and actual isolated AX/screenshots in light/minimum and dark/normal. Actual disclosure open/close and unsaved exact preview; no publication. Existing separate package and acceptance gates mandatory.
- Next: deeper advanced developer and settings flow, dedicated VoiceOver and long real signed content, then complete clean-recipient Finder acceptance.
