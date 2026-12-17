# 489. Earlier background mail checks on iPhone

## Request

> can we do somthing about the background refetches so they happen more often?

## What exists

Plans 370 and 381 use iOS Background App Refresh for new mail. On leaving the app and at the beginning of a grant, the phone asks for a check at least 15 minutes later. The native module sets `earliestBeginDate` from the requested delay. Apple's `BGTaskScheduler` replaces a queued request for the same identifier, so each short visit can move the earliest check out another 15 minutes. The date is a lower bound. Only iOS decides when to grant time.

There is a second way to go quiet. A failed account read currently counts as an empty mailbox and cancels even a successfully submitted follow-up. A failed open while leaving also cancels a pending check. And if a second grant arrives while JS is still finishing a previous one, it can consume the pending request with no successor.

## Design

- Use the existing lifecycle port with zero seconds on leave and on renewal. This makes each request eligible immediately, including after repeated visits. One request identifier, one bounded pass per grant. Keep the request before a cold open, so a failed or expired check leaves another chance.
- Cancel for the sample mailbox or a confirmed empty account list. Keep any pending request on a failed open or account lookup. A grant that cannot establish eligibility reports failure and starts no additional background pass. A stale account lookup must not schedule over a switch to sample mail.
- A grant while a check is still unwinding renews the request without starting another pass. Leave the foreground engine in charge while the app is active. Keep expiry and completion semantics.
- Keep the existing 25 second budget from the grant, provider limits, retries, send drain and notification handling (plans 381, 387, 451). The foreground checks and What matters reconciliation in plans 487–488 remain in place.

## Tests and performance

Exercise the actual delay passed across the port, repeated leaves, renewal, overlap, failures and cancellation with the phone's synthetic mailbox and scheduler. Run the phone lifecycle, mailbox, engine, notification and app configuration tests, the backend background check suites, typecheck and lint. No new timers, polling, extra network work within a grant or persistent state. Actual wake frequency needs a physical iPhone and depends on iOS.

## Out of scope

No push relay, new background permissions, extended runtime, background AI or device records traffic. No Android lifecycle module (plan 384), desktop or UI changes, release or deployment.

## Revisions after the Codex review

- A later grant can retry one failed open of the user's mailbox. A normal screen boot stays idempotent. An unreadable list never starts an additional background pass. Opening the engine itself can already start mail work.
- Use the mailbox client as the identity across asynchronous reads, including a switch away and back. Ignore stale decisions. Reconcile a late native submission if a cancellation overtook it.
- The native handler completes the previous grant when it receives another. Abort the old JS waits on replacement, renew without a second concurrent pass and only complete the current grant. If renewal is the only work, report whether submission succeeded. A refused submission does not prevent a real check with the time already granted.
- Recheck foreground ownership, expiry and remaining budget before boot and before starting a pass. Exercise the scheduler as a single replaceable request, including failure and expiry, with literal delays in the assertions. No native API changes.

## Revisions after the Codex code review

Both cases failed in the scheduler tests before the fixes.

- Leaving again during a slow open invalidated the grant along with its older scheduling decision. Only the latest lookup can change the schedule. A valid grant on the same mailbox can still check once.
- On replacement, the first grant could abort while a notification was still being posted. The replacement now waits for outstanding notifications and badge writes within its remaining time before reporting completion. It starts no second mail pass.

## Verification

Typecheck and lint passed. All 255 targeted tests passed in 11 files on the final serial run. In the first parallel run, an unrelated IMAP observer connection dropped during the offline cancellation test while typecheck was running. It passed on both serial runs. No timeouts or limits changed.

The synthetic scheduler recorded zero seconds on both leaves and renewals. No physical iPhone wake intervals were measured. A phone build containing these changes is needed. Background checks fetch mail. Paired What matters decisions and model work still resume in the foreground.
