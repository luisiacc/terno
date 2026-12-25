# 545. The search index file, written after an hour on the desktop, not 5 minutes

- **Status:** built 2026-12-25.
- **Builds on:** plan 03 (instant search) and its [reconciliation](03-04-reconciliation.md) (snapshots, the search log).

## The request

> Trim what costs money or makes users wait.

## What was wasted

The instant index lives in memory. Its snapshot (`<db>.search`) is one file holding the whole index, 34 MiB at 51k messages, so
saving it costs the same for one new message as for thousands. It was written 5 minutes after the first unsaved change, so a
desktop with mail trickling in wrote the whole file about ten times an hour, all day.

The file is only read at startup, and it doesn't have to be fresh: the search log in SQLite holds the ids of every change since,
and a start replays them. A quit writes the file anyway. The 5 minutes only bounded the replay after a crash.

## Design

- `nodeStore` (the desktop, and the dev host) passes `snapshotEvery: { changes: 5000, ms: 1 hour }`. `instantSearch: false`
  stays off.
- **Unchanged:** the 5,000-change limit, the write right after a build, and the write on quit.
- **The service's default stays 5 minutes.** The phone and the web are ended without a chance to write, so they keep it.
- **A failed write is still tried again after 5 minutes.** `snapshotEvery.ms` was also the retry delay, so a full disk would
  have gone from 5 minutes to an hour. The retry has its own constant now, and one function (`snapshotDueAt`) says when
  the next write is due, for the check and for the timer. Before, the timer always slept the time limit, even when the change
  count already made the write due (after a build): with an hour there, the shorter retry would not have woken.

### After a crash

The next start restores the last file and replays what came since; FTS5 answers with the same results until that is done. In
normal use that is about an hour of changes or 5,000, whichever came first. Those limits say when a write is due; they don't
bound the replay. An import catches up before it saves, and a file that couldn't be written stays old, so either can leave
more, as before. The log keeps 32 MiB of ids, a few bytes for each change, so an hour of mail doesn't outgrow it; a file the
log no longer reaches is rebuilt, as before.

## Before and after

One new message a minute for a simulated hour, on a fake clock, in a 300-conversation demo mailbox:

| | Before | After |
|---|---|---|
| Whole-file writes in the hour | 10 | 1 |
| Bytes written (233 kB index) | 2,402,408 | 245,944 |
| The same writes at 34 MiB a file (51k messages, plan 03's measurement; computed) | ~340 MiB | ~34 MiB |

What a crash leaves to replay, on the same mailbox (each message is two changes, itself and its conversation):

| Messages since the last file | Changes replayed | Replay |
|---|---|---|
| 5 (one a minute, the old limit) | 10 | 17–104 ms |
| 60 (one a minute, the new limit) | 120 | 265–465 ms |
| 2,400 (near the 5,000-change limit, which didn't change) | 4,800 | 2.5–2.8 s |

The counts are the evidence. The times come from a very busy machine and only show the order of size.

## Tests

- `packages/backend/src/search-snapshot.test.ts`, the desktop's own options on a fake clock: no write before the hour and one
  after it, one on quit, one within the hour past 5,000 changes, and `instantSearch: false` stays off. A crash at minute 55
  leaves the old file; the next start replays new mail, moves to Trash and new bodies, and answers as FTS5 does.
- `packages/store/src/instant/service.test.ts`: a failed write is tried again after 5 minutes when the limit is an hour.

## Left out

- Writing only what changed (a delta file): far more code for what is left, one write an hour.
- Autocomplete's snapshots, which have their own limits (plan 18).

## Revisions after the Codex review

- The plan called an hour and 5,000 changes the most a crash could leave. They are when a write is due, and it says so now.
- The crash test used the service's 5-minute default and passed without the change. It now runs with the desktop's options and
  crashes at minute 55.
