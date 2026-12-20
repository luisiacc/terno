# Plan 519: unclear scheduling mail is read as it arrives

## The request

> yes go ahead, start with the stale line

This is item 4 of the test team's fourth round (`/tmp/terno-scratch/511/round4-Xwdx/report.md`): "Pop-in delay of 2.5–5 s on unclear mail (the 400 ms wait plus the model)." Maya, Sofia and Rhea reported it. The check asked for: read on arrival for the newest conversations, so the line is there when one is opened.

## What exists

- **Opening a conversation** (`packages/client/src/scheduling.ts`, `read`):
  1. `scheduling.read` without AI. The backend (`packages/backend/src/scheduling.ts`) reads the rules and says `unclear` when the AI would say more, which it decides only where AI may run.
  2. When it's unclear and `host.ai(accountId)` (`schedulingAiOffered`) holds, the client waits `SCHEDULING_DWELL_MS` (400 ms) while the conversation stays open.
  3. It reads again with `ai: true`. `SchedulingAi.read` asks the small model once per key: the account, the zone, the subject and a fingerprint of each message's text. It keeps 32 readings and runs at most two at a time; past that, the oldest is aborted.
  4. A later read with the same key takes the kept reading at once (`reading(key)`), and `unclear` is then false.
- **Live mail.** The backend's `changed` event carries `arrived`: the threads live mail just came to, never a first sync, a backfill or an undo. Since plan 515, the client listens to it for conversations on screen only.
- **When the client listens.** `listen()` runs on the first `watch`, so a window listens only once a conversation has been opened in it.

So an unclear email, opened, shows its line only after the 400 ms wait plus the model's 2–4 s.

## Design

1. **A live arrival is read early.** When `changed` says mail arrived to a thread no line watches, the client queues the thread for an early read. That read is the opening path without the wait:
   - `scheduling.read` without AI;
   - then, when `unclear`, the account is in the window's scope and `host.ai(accountId)` holds, `scheduling.read` with `early: true`.

   The backend's reading is kept under the same key, so opening the conversation finds it and the line shows at once, without "Reading the newest reply…".
2. **Only where opening would read it too.** Everything the backend's `read` refuses, it refuses here as well:
   - Calendar off;
   - Spam or Trash;
   - Promotions or Social (tab ≠ 0);
   - a list's mail;
   - more than five events;
   - no clock zone;
   - an account whose AI may not run;
   - mail the rules settle.

   The AI is asked only for unclear mail, as since plan 514.
3. **Bounded, and only while Calendar is on.**
   - The window follows arrivals only while `settings.calendarEnabled` is true. `engine.follow()` is called from the app, with nothing to open first.
   - The queue holds 4 threads; a fifth drops the oldest waiting one. They are read one at a time. There is no timer: each read starts when the previous one ends.
   - Turning Calendar off, or `stop()`, empties the queue. A thread that a line starts watching leaves the queue, because its own read covers it.
4. **An early read never delays the one on screen** (`SchedulingAi`):
   - An early read runs as a background task (`forTask("scheduling", { foreground: false })`). On the phone it waits for the front, like every other background task (plan 381).
   - It starts only while fewer than two reads are running. When it can't start, it is skipped, never queued: opening the conversation reads it as before.
   - A foreground read that finds two running aborts the oldest early read first, and otherwise the oldest read, as now.
   - A foreground read of a key an early read is already reading joins it. That read started earlier and is nearer its end.
   - An early read that fails is held for 60 s, as any failure is. An aborted early read isn't counted as failed.
5. **Who it's tied to.** The read is still tied to the window (`clientId`), so closing the window stops it. Each window that follows asks; the backend reads a key once however many ask.

## Tests

- **`packages/client/src/scheduling.test.ts`:**
  - an arrival to an unwatched thread, while following, reads without AI and then with `early`;
  - not following, or Calendar turned off: nothing;
  - a watched thread is read by its line, not queued;
  - AI not offered for the account, or the account out of scope: only the rules' read;
  - five arrivals at once: one read at a time, four threads, the oldest dropped;
  - `stop()` empties the queue.
- **`packages/backend/src/scheduling-ai.test.ts`:**
  - an early read uses a background task;
  - with two reads running it is skipped;
  - a foreground read aborts an early one before a foreground one;
  - a foreground read of the same key joins it.
- **`packages/backend/src/scheduling.test.ts`:** `early` reads the AI as `ai` does, and a later read without AI takes the kept reading.
- **`apps/web/e2e/scheduling.spec.ts`:** an unclear reply arrives to a conversation that isn't open, and the fake model is asked. Opening the conversation then shows the line with no "Reading the newest reply…" and an enabled Add.

## Performance and resources

- **Per live arrival.** One rules read of the conversation (≤ 12 messages, 8 kB each, with a yield), only while Calendar is on. Live arrivals are a few a minute at most, and the queue caps a burst at four.
- **List and sync.** Nothing in the list or the sync path changes.
- **When idle.** No timer, and no work while no mail arrives.
- **AI spend.** One small-model call for each unclear conversation in Primary that arrives live in an account whose AI may run. Before this plan, a call was made only when such a conversation was opened. The calls are made on the user's chosen provider and limiter, as every background task's are.

## Out of scope

- **Mail whose body comes after its arrival** (IMAP fetches some later). Without words it isn't unclear, so the early read asks nothing, and opening it reads it as before.
- **A first sync's or a backfill's mail.** It isn't live; opening it reads it as before.
- **The phone.** It has no scheduling line yet.

## Revisions after the Codex review

Astra (gpt-6.3-astra) made 12 points. These revisions replace the Design above where they differ.

1. **One gated call.** An early read is a single `scheduling.read({ …, early: true })`. The backend reads the rules and, when the mail is unclear, the AI in the same pass. The two-call version repeated the HTML conversion, the event lookup and the parse. The window follows arrivals only while Calendar is on and `schedulingAiOffered` holds for some account. The backend's `mayAsk` stays the gate for each account.
2. **Only new mail from someone else** (the `arrived` list names every thread a live slice touched). The backend reads early only when:
   - the conversation is in the Inbox;
   - its newest message isn't the user's own and is unread;
   - the conversation's account is in the window's `accountIds`, a scope the backend now applies to the source account too (Astra's point 4);
   - none of its recent messages has a calendar part. Opening leaves invitation conversations to their card (`schedulingKey`), so an early read leaves them too (point 3).

   Otherwise it answers nothing, and no body is read.
3. **The key holds the events the AI is told of** (id, start, end, update). A window scoped to another space no longer takes a reading made with other events (point 5). This was missing since plan 514.
4. **Spend counts toward the monthly ceiling.** `scheduling` joins `BACKGROUND_TASKS`, so the early reads count toward the user's monthly ceiling and its guard. A read on open, which is foreground, counts as by hand, as other background tasks' foreground runs do (point 1).
5. **No early reads on a local model.** `modelFor("scheduling").local` skips them: a speculative read never takes a local server's single slot. This also leaves no admission wait for a read on open to inherit by joining a background read (point 6).
6. **A read that joins.**
   - A foreground read that joins an early one makes it unevictable.
   - When the read it joined ended with no reading and no failure (stopped, for example because the window that began it closed), it asks again itself (point 7).
7. **An early read's failure isn't kept.** A timeout or refusal in the background never stops the read on open for 60 s (point 8).
8. **The queue** (points 9 and 12):
   - waiting ids are deduplicated, and a burst is cut to its newest four before it's queued;
   - a thread that arrives again while it is being read is read once more after;
   - a refused call is skipped, and the queue goes on;
   - `follow()` returns an off that empties the queue. A generation number makes reads that are under way queue nothing more.
9. **Nothing of an early read is in `Entry`** or in the published state. The line's own read, its dwell and plan 515's hold are unchanged (point 10).

Not taken:
- **Cancelling an AI call already under way when Calendar is turned off** (point 9). At most one call finishes, and its reading is never shown.
- **Point 11's bound on HTML parsing.** It is the same as a read on open: 120 kB of HTML for each message, at most 12 messages.

## What the code review changed

Astra's code review made 7 findings, all fixed. Each fix has a regression test that fails without it, except where noted.

1. **A read on open that joins a guess is no longer held to it** (`SchedulingAi`). How a read runs, and what its failure means, is fixed when it is asked for. An early read joined by a read on open still runs as a background task. If it fails, nothing is kept against the key, and the read on open asks once more in the foreground.
2. **What gave way takes what waited on it.** A read evicted for a newer conversation (`left`) is not asked again by those that joined it. Before this, a joiner's retry pushed out another conversation's read.
3. **A joiner's own window counts.** A read on open that joins registers its own wait with the AI service. When its window closes, nothing is asked again for it. The test's service now stops only requests that are under way, as the real one does. The check itself can't fail alone, since the retry then joins the read that is still settling, but the behaviour is tested.
4. **The newest message of them all decides** (`Scheduling.news`). It is checked before Trash, Spam and codes are filtered out. If the newest is trashed or carries a code, an older unread message isn't treated as news.
5. **An invitation anywhere in the conversation leaves it to its card.** Every message is checked, as `schedulingKey` does. A conversation longer than 50 messages isn't read early; opening it reads it.
6. **Only where some account's AI is on.** The window follows arrivals only when `schedulingArrivalsOffered` holds, that is, some account's own switch is on. The backend checks the source account's switch before any body is read.
7. **The e2e waits for the early read to end** before the conversation is opened, so opening can't pass by joining a read still under way.
