# Plan 410: Archive is Done in What matters

- **Status:** built
- **Revises:** plan 204 §5 ("Archiving the thread doesn't end it: the bill still has to be paid after its mail is filed") and plan 277's app half for dated items (`feedRowsLeaving`). Plan 277's rule for promises of yours stands.

## The request (verbatim)

> these 4 items in the what matters section i just archived them in the inbox(or archive them anywhere), if they are active, and then i archive their emails, it should be marked as done as well and removed from what matters

The screenshot: What matters, "4 to do today.", four Google security alerts ("New sign-in to … on Apple iPhone, the email says.", "Terno granted access to …, the email says."), each "since 7:03 PM", then "1 automated message". Their mail was archived from the Inbox; the four rows stayed.

## What exists

- A dated item (plan 204, `dated_items`) closes by Done/Remove (`TodayService.act`, `closedReason` `user`), by later mail (`settled`), by expiry, by a hand-off. Archive closes nothing: plan 204 chose it, `feed-leave.ts` keeps the row on Archive (only a person waiting on your answer leaves, being there because the mail is in the Inbox). Trash and Spam hide a row by the truth (the projection's `live`), back with the conversation.
- Items the user's words brought (plan 249, `whatMatters.wanted`, negative ids) act the same way through `actWanted`.
- Every way Terno archives (the list, the reader, `e`, What matters' More ▸ Archive, the digest's Archive, sentences/agents through `b.actions`) runs `actOn` in `handlers.ts`, which already ends what the Inbox's top held (`leaveTop`) and journals it for the action's Undo (`endedTop`, `returnTop`).
- Plan 218 once closed follow-ups on Archive at that same spot; plan 277 took it back for promises (owner: a commitment must not vanish into an archived thread).

## Design

**The rule.** Archiving a conversation in Terno is Done on the rows What matters shows of its mail now. "If they are active" (the owner's words): a row still under Coming up (its lead time ahead, or put off with Later) stays; so does a row with a promise of yours in it (plan 277). A row that is one thing read from several emails ends once none of its mail is left in the Inbox: archiving the restaurant's mail keeps the dinner while your friend's mail about it is still there. A conversation already archived counts too (Archive again from the row's More menu finishes its items), since the act runs on the targets, not only on those whose mail moved.

**The row's own Done.** Each ended row goes through the same act as its Done (`TodayService.actRow`, split out of `act`): its members alone with the matcher, `state` `done`, `closedReason` `user`, recorded for the other devices (plan 320 §6). So the other Macs apply exactly what Done applies, and Earlier lists it as done. A wanted row (plan 249) goes through the wanted store's write (`writeWanted`, split out of `actWanted`). Rows are acted on one at a time, so one changed since it was shown (a revision moved, a promise joined) is skipped and the others still close.

**Which rows.** The list's own projection, read as an agent reads it (`project(…, { forAgent: true })`: nothing refreshed, no words asked about), so hidden rows (the user's words, muted senders, untrusted senders, AI-off accounts) and Coming up are what the list says they are. A row qualifies when it's a dated row (not `comingUp`), none of its members is a promise, and one of its members is an open item of an archived conversation; inside the act, `only` re-checks that no promise joined and that none of the row's mail is in the Inbox.

**Where.** `actOn` in `handlers.ts`, for `archive`: `today.itemThreads()` once before the slices (the conversations with an open item, from the cached rows; empty while What matters, its dated items or AI are off), the targets among them gathered per slice, and `today.archived(threads, items)` once after the slices (also after a partial failure, before its undo is kept): one projection per archive, none for the common archive with no item. A failure there is reported (`captureError`) and never fails the archive: the mail moved.

**Undo.** What closed is kept as snapshots, a row at a time, in the archive's own journal entry (`endedItems`, beside `endedTop`), never as ids in Today's 50-entry undo maps. `undoActs` puts the mail back first, then `today.unarchived(items)`: each row back as it was, recorded for sync; one changed since stays as it is. Each is taken off the list as it's tried, so a retry after a failure goes on with the rest.

**The feed (app).** `feedRowsLeaving("archive")` also takes out a dated row that is shown (not `ahead`, not under a `coming:` heading, not a history line) and alone (one member), so it leaves at once with the usual motion and focus hand-off (`dropFeedRows`). A merged row waits for the backend's answer: a member elsewhere may keep it.

**Not this plan.** An archive made in Gmail, Outlook or another app (no Terno act happens; as `leaveTop`, plan 277 point 1). A move to a folder, a filing into a category hidden from the Inbox, and a filter's Archive (`filters.applyChunk`, at message level: not the person's act on the conversation). Items left behind by an earlier archive: Done them (D), or Archive again from the row's More menu. A due reminder already ends on Archive (`leaveTop`, plan 87), unchanged.

## Copy

None new. The snack stays the archive's ("Archived"); its Undo brings the items back.

## Tests

- **backend `today.test.ts`:** a bill shown today and your promise in one conversation, a renewal under Coming up in another: Archive makes the bill done (in Earlier, the count down by one), keeps the promise and the renewal, Undo puts everything back as it was; the renewal, its time come, is Done by archiving its archived conversation again; one thing read from two emails stays while either is in the Inbox, and archiving the second ends both readings; nothing closes with dated items off.
- **backend `preferences.test.ts`:** a row the user's words brought is Done on Archive and back with its Undo.
- **app `feed-leave.test.ts`:** Archive takes out a shown dated row and a waiting row; keeps a promise row (also one with a dated member), a merged row, a Coming up row and a history line.
- **e2e `what-matters-feed.spec.ts`:** plan 204's "a task stays" scenario becomes the owner's rule: `e` on a task's open row files its mail and the row leaves, the item done; `z` brings both back.

## Perf

The common archive reads the cached open items once and projects nothing. An archive touching items projects What matters once (as opening it does), after its slices, and writes a row at a time. No new query, index or migration.

## Revisions after the Codex review

The critique (12 points) changed the design from closing items one by one to the row's own Done on the projected rows:

1. **Sync closed more than the archive did** (a synced `done` is applied row-wide by `applyItemAct`): the archive now acts on whole rows through `actRow`, and never on a row with a promise, so the other devices apply the same thing.
2. **Hidden items, `today.show`:** candidates are the projection's rows (the words' verdicts, mutes, trust, liveness); the gate is `archiveEnds` (dated items on, What matters shown, AI available).
3. **An item's own date isn't its row's place** (answered requests, merged rows): the row's group decides.
4. **Eligibility read outside the lock:** each row is re-read alone with the matcher (`actRow`'s `only`: no promise, none of its mail in the Inbox) and acted on at the revisions shown.
5. **One stale item blocked a slice:** one act per row.
6. **Undo tokens could be evicted:** snapshots live in the archive's journal entry.
7. **A failure between writes lost committed work; a failed Undo dropped its rest:** snapshots are collected as each commits and `changed()` runs in `finally`; `unarchived` consumes as it goes.
9. **Optimistic removal of a row that survives:** the app drops only single-member rows; merged rows wait for the backend.
12. **A projection per slice:** once per archive, after the slices, over the conversations read once before them.

Kept as they are: 8 (bulk Archive's partial Undo across RPCs, before this plan), 10 (a filter's Archive, out of scope above), 11 (due reminders already end on Archive; stated above).

## Revisions after the Codex code review

Twelve findings. Fixed, each with its test where it can be observed:

- **#3 A failed Undo dropped the item it failed on:** `unarchived` takes a row off the list only once its write answered; a retry goes on from it (test: a put-back that fails once, then the retry reopens it).
- **#9 What matters failing to read stopped the archive:** `itemThreads` is reported and taken as none (test: the mail still moves, with its Undo).
- **#10 Targets gathered after `leaveTop`:** gathered as the slice's mail commits, so a failure after it still finishes them with the partial Undo.
- **#11 A sweep's row writes outside the slicer:** each row's write and put-back yields its turn first.
- **#12 Two clock reads in `act`:** one read passed to `actRow`, as before the split.

Kept, as very rare or older than this plan (owner's rule on review rounds): #1 another device whose membership links a promise to the bill closes it with the synced Done (the same as Done today); #2 SQLite reusing a deleted wanted item's id under an Undo (every wanted Undo, plan 249); #4 two archives racing over one merged row's last Inbox member; #5 mail moved back to the Inbox in the moment between the check and the write; #6 a merged row's qualifying member settled in that same moment; #7 a merged row open in the reader kept in place as a held row when the backend ends it (as any row that leaves on its own); #8 a space showing a different reading of the same thing than the all-accounts projection.
