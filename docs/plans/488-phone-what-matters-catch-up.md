# 488. Keep completed items out of What matters during phone catch-up

## Request

> it also feels like the processing of the what matters is slower on the phone, like they were slowly creating the items in the phone, that i already saw and marked as done on desktop, and maybe its due to backgrounds queues, but if trying to create an item that was already taken care of, it shouldn't haveshown it either, the processing of what matter items in the phone i feel like its slower, like its not fetching email as frequently as it should

## What exists

Plan 487 signals decisions while the other device is open. Plan 420 lands an act that arrived before its row via a hook after the reader commits. The production hooks discard the promise. Dated and follow-ups can publish before that work finishes, and the words reader publishes even before asking. A concurrent today.list, count or notice can also read between the commit and the application. The tests await the hook themselves.

A phone returning to the front can have a records pull in progress and a backlog of mail to read (plan 381). Plan 239 puts live mail and its prerequisites ahead of scans, oldest first even across unrelated live mail. Plan 176 checks healthy Gmail and Graph accounts every five seconds for the first minute after focus. After that the poll is every 40 seconds (plan 451). IMAP uses push.

## Design

- Coordinate the reader's local commit and the application of waiting decisions in one shared helper. Only wrap results that can create items. Await the hook before publishing, notifying or moving to the next message. Protect the shared open-row reads in Today's projection from overlapping publication, including the words reader and the second read after linking. Never hold the matcher while waiting on an application that needs it. Reuse the existing matching, undo, stale-write and expiry rules. Leave unrelated rows from the same message intact.
- Give an outstanding records pull a bounded chance to finish before publishing a new item. No per-message network request. Never hold up unrelated list reads for a network wait or a model call. Offline, the existing catch-up still works.
- On the phone, prioritize recent live mail ahead of unrelated older live mail in the dated reader. Preserve oldest first across every connected chain of senders or threads (plan 239). Keep the pass linear, preserve the distinction between live mail and scans, and consider new arrivals between reads. No change to the model, its prompts, spend limits or provider quotas.
- Keep lightweight quick checks for eligible phone accounts every ten seconds after the initial five-second minute, while the app remains in front. Share the cadence with focus and code watches, obey connectivity and admission, leave IMAP on push and full passes on their existing interval. No new background wake. Desktop and web keep their timing.

## Tests and performance

Hold a real waiting decision while reading the feed and counts, test sibling items and failed or late reads, and exercise the actual reader hooks. Use fake clocks for mail checks and scripted providers for admission. Test order with a live backlog and a related chain. Run affected unit, performance, lint and type checks. Keep projection work bounded, avoid extra queries when unpaired and never poll for decisions.

## Out of scope

No change to background scheduling granted by iOS, no cross-device copying of message content, no guessing on ambiguous matches, schema or UI changes, release or deployment.

## Revisions after the Codex review

Guard the row reads themselves with a generation check, including follow-up snapshots and notices. Enter before finish and release in finally. Keep reconciliation outside, and queue follow-up refreshes without awaiting a look that can itself be waiting for publication. Share the bounded wait across an outstanding pull or deferred foreground start, before taking the guard. Recheck cancellation before writing.

Use the existing linear grouping for the phone's order, visiting groups by newest live message and comparing the recomputed order on a wake. Leave the store cursor unchanged. Wake dependent readers during a long drain in batches. Track phone accounts with the existing provider lifecycle and reschedule the one quick-check timer for the earliest eligible check when a watch or focus changes.

## Revisions after the Codex code review

All five findings reproduced in six failing regression cases before these changes.

- A backfill merged a queued bill and receipt without changing which unrelated message came next. The reader checks queued thread identities when it wakes. The merged pair is read in chronological order.
- A warm dated cache could lose a new notice between consuming the mark and announcing the row. Guard cache hits as well as misses and invalidate the cache at commit. A test with follow-ups off reads the feed and a notice during a waiting Done. The other item on the message still counts.
- The conversation's read now waits for both dated and words items. The RPC tests open each during extraction. Follow-ups also exposes one guarded read for its own lines, the feed, People and the agent.
- Each dependent pass may revisit every blocked reply. A phone drain can wake them early once, after its first live reading, and once at the end, regardless of backlog size.
- A mailbox that needs sign-in leaves the quick-check timer. With no other eligible mailbox the timer stops. Verification brings it back.

## Feed read during catch-up

The 50k feed gate missed its budgets. A separate copy of the backend from before this series (49319575d) missed them too. Profiling that copy traced about 11 ms per list or count to plan 470's pending-reply lookup even with zero pending sent messages. On SQLite check the existing mark count before joining messages. IndexedDB already looks up only the selected threads. Never cache that answer. A newly confirmed reply still leaves immediately. Exercise both states through the real commands and repeat the large-mailbox gates. The follow-up code review found that a bill alone paid for an unnecessary count. A regression test saw two queries on the list and badge. Only check the queue when a request could be hidden.
