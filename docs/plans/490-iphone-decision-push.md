# 490. Wake a paired iPhone for What matters

## Request

> lets land whatever we have right now into main, and open another worktree to start working on stage 1 fully with current providers, when done with stage 1, do some testing in the staging server so make sure it works, then proceed with stage 2 fully and fully implement. get a subagnte review from astra and neon for each stage looking for possible bugs introduced, possible simplifications to do, and fix them.

## What exists

Plans 320 and 487 signal the other paired devices after a live record changes. The iPhone suspends its socket when it leaves the screen. Plans 381, 387 and 489 check mail on an iOS grant, holding Devices, joins and AI while away. Plan 488 applies decisions before publishing items. Plan 373 currently archives unsigned and would lose push entitlements. This request authorizes the content-free push relay deferred in plan 370.

## Design

- The existing per-device sync switch opts a paired iPhone into decision wakes for Gmail, Outlook and IMAP including iCloud. Subscribe on foreground membership and token changes. Remove on disabling, removal and sign-out. Tie registration to install, current epoch and session. Neither addresses nor mail credentials belong on this path. No ask for visible notification permission.
- A live record write can signal a different eligible phone through the existing account object. Keep the live socket. Throttle and collapse bursts to Apple's suggested budget, coalescing a trailing wake with the object's alarm. Expire registrations, drop invalid tokens, bound retries and recheck session and membership. No blocking on Apple on the records write path. No persistent idle connection.
- Native remote-notification handling shares the existing headless host. Finish once, expire promptly. In the background only, use the stored Pro session, pairing and settings to pull encrypted decision kinds through the existing records engine. Separate cursors, bounded pages and time, no foreground cursor advancement, joins, AI, unrelated pushes or new socket. Refresh local badge and notices. Preserve normal refresh and foreground catch-up.
- Add the iOS capability, signed archive checks and explicit server configuration. APNs signs with a separate provider key. Fail closed without configuration. Test staging only with synthetic identities. With no Apple provisioning verify the route through a staging-only delivery receipt without sending to an actual phone.

## Tests and performance

Use synthetic pairs and test eligibility, coalescing, delivery failures, token rotation, disabled and removed members, paged pulls, foreground handoff, native lifecycle, expiry, app configuration and build. Run targeted suites, relevant performance gates, typecheck and lint. Deploy and exercise staging after review. Keep work bounded per account and grant, no per-message polling.

## Out of scope

Production rollout, Android transport and provider mail events. Stage 2 follows the staging check.

## Revisions after the Codex review

Keep mail grants and remote notifications independent with native deadlines. Defer normal startup on a decision-only launch. Use the current engine when warm and a serialized read with local credentials when cold. Seed separate decision cursors from compatible regular progress. Bound pages and check cancellation between slices. Preserve matching and later delivery when the message is still missing. Reconcile counts and notices.

On the server authorize the session, account, install, entitlement and epoch. Serialize token changes and reconcile on foreground recovery. Expire registrations, invalidate late deliveries and share the alarm by earliest deadline. Keep the staging receiver isolated from production. A signed device and Apple provider key are required to verify actual delivery. Stage 2 covers Gmail watch and Pub/Sub, Graph notifications and a desktop-assisted IMAP wake, with renewal, privacy controls and fallback checks.
