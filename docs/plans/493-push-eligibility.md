# Plan 493 — Require Pro and a second device for iPhone push

## Request

> lets merge this into main, deploy to production and push a new build to testflight.   lets also make sure we are only even attempting to do that if they have the pro plan and another device

## Existing behavior

Plans 490–492 added decision and new mail push. A Pro member can be the only install after bootstrap, removal, unpairing or recovery. Local paired status alone is insufficient. The foreground record stream discovers other devices and must continue working.

## Design

Require active Pro, device sync on and another member of the current epoch. Carry the peer bit in existing record pulls. Default to off until confirmed. Gate native registration, provider watches, hints and assisted arrivals before starting work. Remember a confirmed peer for cold wakes. Keep ordinary background mail refresh independent. Signal a membership change through the existing foreground stream. Check again at the object before accepting destinations or mail work and before delivery. Retire registrations and leases on losing the last peer. Permit necessary withdrawals. The phone control follows the same rule.

## Tests and performance

Cover a lone member, gaining and losing a peer, losing Pro, queued work, the local control and background re-entry. Use the existing sync traffic, with no new polling or per-message requests. Run focused tests, lint, typechecks, relevant performance gates and a staging smoke before rollout. Deploy the merged revision and upload a verified internal TestFlight build. No new mail content, production mailbox experiments or real user pushes.

## Revisions after the Codex review

A normal records pull is allowed without Pro, so compute the push flag with the session's entitlement on the Worker. Unknown eligibility must never enable push or cause a new install to send a withdrawal. Keep a local account, install and epoch marker for cold background wakes. A new setup must reconfirm eligibility. A change in membership must wake the foreground listener, invalidate cached registration and retire providers when the last peer leaves, including leases not yet committed. Recheck authorization before delivery and keep cleanup possible. Cover these transitions on client and server.

## Code review and verification

The Codex code review identified eight gaps. The foreground now waits for a new record response after suspension, even when a background pull ran. A failed marker write is retried without delaying the eligibility change. The registration history used for withdrawal belongs to one account, install and epoch. Background watch renewal runs independently of ordinary mail passes and checks the grant again after a slow lookup. The test server omits renewal signals for ineligible devices.

The Worker advances the membership sequence even without an open socket. A failed claim recheck releases only the claimant, preserving the lease for another listener. A validated Graph removal or reauthorization updates the lease during a Pro lapse without waking the account. Regression tests cover those transitions, including an opt-out during Pub/Sub provisioning, warm and cold return, failed storage and a stalled eligibility check.

All 75 focused Worker tests, 177 client tests, 14 mobile send-sound integration tests, lint, workspace typechecks and four sync and Worker performance gates passed. Checked the settings on the simulator in light and dark with a lone and a paired device. Staging version 45e94a6e-77d9-4e50-9998-663a24641ee4 rejected both a single device and suspended Pro. A signed decision reached the synthetic receiver in 1416 ms. The paired client decrypted it. Graph validation and recovery, duplicate handling, the desktop-assisted hint, unsigned Pub/Sub rejection and cleanup passed. A synthetic receipt does not measure iOS delivery.

## Release configuration

The release Mac has a separate production Pub/Sub relay and OIDC push identity in the Gmail OAuth project. The same six Pub/Sub permissions as staging apply project-wide. The production relay can act as the production push identity only. The service agent can mint OIDC tokens. Using the Worker provisioning code, the relay created a disposable topic, set its Gmail publisher and established the production endpoint and audience, then deleted the subscription and topic without publishing. TestFlight uses the production Apple provider key from plan 492.

For a subsequent production release on that Mac, use the production environment file only in the deployment subshell.

```sh
( . "$HOME/.config/terno/push/production/env.sh" && pnpm --filter @terno/cloud deploy:production )
```
