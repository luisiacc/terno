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
