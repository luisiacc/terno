# Plan 350: follow-ups stay off the Inbox's top

## The request

> lets remove these 'reminders' getting pinned and on top here, they should nto do that, they can access them on 'follow ups' anyways

(The screenshot: the Inbox led by "Reminders (13)", every row a due follow-up of the same campaign thread's messages.)

## What exists

Plan 87 put a conversation whose reminder ("Remind me") is due on the Inbox's top, under a Reminders heading. Plan 142
(revision 5) gave follow-ups their own way onto the same top: a due row gets `inbox_state = 'onTop'`, the web merges
`followups.threads({ onTop: true })` with the due reminders, and opening (the shared dwell) sets `seen`. The row on top
says what's owed instead of its snippet; Done and Dismiss take it off the top as Archive does (the owner, 2026-12-06).

## Design

Follow-ups never join the Inbox's top. Their place is Follow-ups (its sidebar number, its list, the reader's line).
Reminders the user set by hand stay on the top: that's what Remind me asks for, and Follow-ups doesn't list them.

- `withTop` (state/list.ts) reads pins and due reminders only. `leavingTop`/`leaveTop` lose the follow-up case
  (`TopEnded` goes): only clearing a reminder takes a row off the top.
- A follow-up's Done, Dismiss and Later no longer touch the top (`actOnFollowup`).
- `applyFollowups` reloads the list only in Follow-ups; the Inbox no longer reloads for follow-up changes, nor when the
  follow-ups switch flips. `useFollowups.onTop`, `anyFollowupOnTop` and `leftTop` go.
- The row's owed line shows only in the Follow-ups list (`speakingRows` loses `onTop`).
- Copy that promised a return to the Inbox now speaks of Follow-ups or the due date, en and es:
  `followup.dueOnAwaiting` ("Due {date} if there's no reply"), `followup.snack.later` ("Due again {date}"),
  `followups.tip.awaitingBody`, `pro.box.followups.body`.

Kept: the backend's `inbox_state` and `followups.seen`. Opening a due one still marks it seen, which still gates a
promise's notification (`announce`). No schema change.

## Tests

- e2e `followups.spec.ts`: a due promise is not on the Inbox's top (no Reminders heading, no owed line in the Inbox) and
  Follow-ups lists it with its line; opening marks it seen; the plan 280 test reads its owed rows in Follow-ups; the
  test of Dismiss leaving the top is gone; tests that took the follow-up as the Inbox's first row open its thread.
- Unit: the copy tests for the new wording; `followups-offered.test.ts` renamed for what opening does now.
- `reminders.spec.ts` and `pins.spec.ts` (the top's other sections) still pass.

## Perf

Less work: one RPC fewer per Inbox first page when follow-ups are due, and no Inbox reload on a follow-ups event.

## Out of scope

Dropping `inbox_state` and `followups.threads`'s `onTop` from the backend and stores: they still gate notifications,
and removing them reaches both stores' conformance. A later cleanup can fold `seen` into the notification's own claim.

## Revisions after the Codex review

Codex reviewed the change (no separate plan critique: the change only removes a path). Five points; four fixed, one skipped:

1. **A notice for follow-ups on several conversations opened the Inbox**, which no longer holds them. It carries
   `FOLLOWUPS_NOTICE_THREAD` (-2, the brief's sentinel idiom) and opens Follow-ups; with follow-ups off, the Inbox. Desktop
   main accepts the sentinel only on a follow-up notice, and the preload passes it through. Tests: `attention.test.ts`
   (core and desktop), `notify.test.ts`.
2. *Skipped (rare):* filing an unopened conversation still marks its due follow-up seen through the backend's top
   cleanup, which could skip a promise's notification only if What matters was off when it came due and back on within
   the window. It goes with the backend cleanup under Out of scope.
3. The setup step's Follow-ups example promised a return to the Inbox; it says Follow-ups now (en and es).
4. Opening a due one changed `inboxState`, which reloaded the Follow-ups list for nothing: the reload key leaves it out.
5. The first list waited for the follow-ups snapshot, which only the top needed: boot waits for pins and reminders
   only, and the first snapshot reloads nothing (the Follow-ups list reads the backend itself).
