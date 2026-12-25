# 546. The categorizer's model is saved only when a save would change something

- **Status:** built 2026-12-25.
- **Builds on:** plan 02 (the model in memory, its snapshot written when idle), 325 (when a snapshot may be saved or adopted).

## The request

> Trim what costs money or makes users wait.

## What was wasted

`Categorizer.apply` marked the model dirty on any delta, so the next idle turn (every 10 minutes) serialized the whole model
and wrote it to the database. New mail the model files by itself sends one delta: `unbackground`, for
a thread that was never in the background. It changes nothing. A mailbox that only receives mail rewrote the same model again
and again, and the model grows with the mailbox.

(Not byte for byte: a snapshot also carries the scores cached while classifying, and a load ignores them.)

## Design

Each delta is judged before it is applied:

- `train` and `untrain` always mark the model dirty. The model may skip an example of older features, but the examples in the
  database moved, and the snapshot is saved with their fingerprint. That is also why the model's own version counter isn't used.
- `unbackground` does only for a thread that is in the background, `background` only for one that isn't.
- `dropCategory` and a rebuild mark it dirty as before.

**A delta that changes nothing still asks one question.** Two things made the saved model unfit for the next start without any
delta, and the needless save happened to repair both:

- Examples leave with their thread (deleted mail, by the database's cascade) or follow it into another (a merge). The
  fingerprint moves.
- A full re-check drops the snapshot (plan 325), and leaves the model unmarked when nothing else changed.

Without that repair the next start would rebuild the model instead of adopting it, and mail arriving meanwhile isn't
classified. So after such a delta `persist` compares the saved snapshot's fingerprint with the database's and saves only if
they differ, or if that can't be read. It reads the snapshot and writes nothing. No new timer, and nothing is saved later than before.

## Before and after

20 new messages filed automatically, `idle()` after each, on the tests' fixture mailbox (436 old messages, one category):

| | Snapshot writes | Bytes written |
| --- | --- | --- |
| Before | 20 | 707,840 |
| After | 0 | 0 |

To see the first row, put `categorizer.ts` back as it was and run the first test below: its failure prints both numbers.

## Tests (`categorize.test.ts`, "plan 546")

- 20 messages filed automatically write nothing, and the saved model scores as the one in memory.
- A thread leaving the background or joining it is saved once; the same delta again isn't.
- Training is always saved, an example the model skips included.
- After a filed thread was deleted, and after a re-check dropped the snapshot, the next message filed automatically renews it.

## Left out

- Saving less often: a phone app is usually ended without a stop, so its saved model would fall behind and the next start
  would rebuild it.
- A deleted thread's example stays in the model in memory until the weekly rebuild, and the renewed snapshot carries it, both
  as before.
- Reading only the saved fingerprint, without the model beside it: that takes a new store command in both stores, for a read.

## Revisions after the Codex code review

- A failed read of the saved snapshot forgot the question. It now counts as "no longer holds", so the model is saved; tested.
- Filters never caused these saves: the stores keep a filter's deltas to themselves. The text above said they did.
- The tests' fixture waited for the wrong thing. It is the opening of the mailbox that could put a saved model back.
- Not handled, both very rare and only in the browser's store, whose commands queue: training queued between the question and
  the save (the snapshot could be stamped with an example it lacks), and a merge queued just after the question (one rebuild
  more on the next start).
