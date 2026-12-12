# 413. What you finished stays finished on every device

## The request (owner, 2026-12-12)

> ok something happend here, in the phone, i have a lot of 'what matter' items, items that i had previously already
> resolved a while ago in 'whatmatters' but they are showing here again, we should sync that state so they are not
> repeated in the phone never, i believe maybe this is because i resolved those in the past, and i added the app today,
> but needs to also work when they are both live.

## What exists

- **Plan 320 §6, the `act` kind** (`packages/backend/src/sync/kinds/acts.ts`). One record per item, holding the
  person's state of it: open (with Later and Change…), done, removed or handed. Reply ready's used or dismissed is one
  too. Records are ungated, expire 120 days after their last write (`ACT_TTL_MS`), and are written only by the person's
  commands, in the command's own unit. The key is the message's stable key plus the item's identity frozen at
  extraction, with a fallback (kind and due day).
- **Not built, by plan 320's own list:** "the first upload of acts made before pairing (`localValues`)". The engine
  already has the path: `uploadUngated` (`packages/backend/src/sync/engine.ts`) sends each ungated kind's `localValues`
  once, in background slices. It resumes after a restart and never writes a key the account already holds. The `act`
  adapter has no `localValues`, so nothing finished before a device synced ever reaches another device. That includes:
  - everything finished before 1.1.0 (2026-12-08), when sync shipped;
  - everything finished on the desktop before the phone was added.
- **Waiting.** An act whose message or item isn't on a device yet waits in the mirror. The readers call `extracted`
  after their commit, and that applies only acts that have waited **under seven days** (`ACT_WAIT_MS`). After that the
  mirror's prune (30 days, 10,000 records) takes them. A new phone reads its backlog in the background, over days on
  iOS. So an act that arrived on its first day but whose message is read after a week is dropped, and the item shows
  open. That happens with both devices live too.
- **Order on a new device.** The phone's readers start on the backlog as soon as the mail is there. The first pull of
  records may come later, so a finished item can show open until its act lands.

## Design

1. **Past acts go up once.** The `act` adapter gets `localValues(after, limit)`:
   - **What:** every item whose state is the person's by `stateOf` (done or removed by the person, handed, or open with
     a Later or a Change…), plus Reply ready used or dismissed. Keys are built as `items()` and `reply()` build them.
   - **Which:** items whose last change by the person is within `ACT_TTL_MS`.
   - **The value's time:** `at` is that change's time (`closedAt`, `changedAt`, or the Later's set time), not now.
   - **Order:** in the store's key order, as the engine pages. Each store gets an indexed query for these rows, so a
     page never sorts a table.
   - **Running:** `uploadUngated` already skips keys the mirror holds, resumes, and yields between pages. It runs once
     per device (`K.uploaded("act")`), so a desktop that already synced uploads its past acts on its first run after
     the update.
2. **Never over a newer act.** A past act is stamped at upload time, so its clock can beat a newer act another device
   made that this device hasn't pulled yet. So:
   - `uploadUngated` for `act` runs only after this device's first complete pull of the account.
   - When applying, an act whose `at` is older than the local row's own last change by the person leaves the row as
     it is. Every act's value already carries `at`, so this holds both ways.
3. **An act waits for its message, not for a week.** An act with no row here stays until this device's readers have
   read its message:
   - **Read, no match:** dropped (the row it named doesn't exist on this device).
   - **Not read yet:** kept while the act lives (`ACT_TTL_MS` by the act's `at`).
   - **Storage:** unbound `act` records are exempt from the mirror's 30-day prune. They get a count bound of their own,
     oldest `at` dropped first.
   - **Needs:** a per-message "read by the readers" fact, which each store has or gets (the plan's step 1 checks the
     readers' own per-message markers first and adds none if they're enough).
4. **A new device reads after it has pulled.** While a device syncs and hasn't finished its first pull for an account,
   the What matters readers hold that account's backlog (new mail is read as before). So a finished item never shows
   open while its act is on its way. The hold has a time bound (for example 2 minutes after the account connects) so an
   offline first launch still reads.

## Tests

- Both stores' conformance: the person's items in key order within the TTL; reader closings and mail closings not
  listed; Reply ready's.
- Two real backends (`sync/kinds/acts.test.ts`):
  - items finished before sync start, then the other device joins and gets them finished;
  - an act waiting past seven days, applied when its message is read;
  - an act dropped once its message is read with no match;
  - a past act never reopening or closing over a newer act from the other device, in either order;
  - the upload resuming after a restart.
- The reader's hold: a backlog read waits for the first pull; it's released by its time bound.
- Two Macs against the real Worker (`apps/cloud/test/share-acts.test.ts`): a Mac with past acts, a second joins, and
  its What matters shows them finished.
- Perf: the `localValues` page query at 50k items in both stores, and the upload's slices within the slicer's budget.

## Perf

- **Upload:** one indexed page query per slice, with the engine's existing yield. Bounded by 120 days of the person's
  acts (thousands at most). Over the account's existing records push.
- **Waiting:** a `has the readers read this message` lookup per waiting act when `extracted` runs (by primary key).

## Release

- **The desktop has to update.** The past acts are on the desktop; only an updated desktop uploads them. A desktop
  release and a TestFlight build ship together.

## Out of scope

- Acts older than 120 days (their records would expire anyway). Items that old are past What matters' own windows.
- Acts on items closed by mail or by the reader (each device closes those itself, as now).

## Revisions after the Codex review

Codex's diagnosis: the missing upload and the week's wait are real, but not the whole story. An act delivered on time can
still miss the phone's row: the identity differs (another prompt, a call cache miss after 35 days, a desktop row read
before v92 without its words as first read), or the reader commits between the pull's lookup and its mirror write.

1. **Only what the rows still prove goes up.** Upload done, removed and handed items with their close time
   (`closedAt`), and nothing else. A Later, a plain Reopen and Reply ready's transitions keep no reliable time, so
   they're left out. Closed rows are pruned after 90 days and Reply ready rows can be evicted, so the backfill recovers
   what survives, no more.
2. **A historical clock, not a fresh one.** Each past act is stamped at its `closedAt`, through the engine's own path
   for historical clocks (`replayUnrecorded`). Its expiry runs from that time too. So a newer act on any device wins by
   the ordinary rule, whichever is pushed first, and a stale upload can't beat a command committed meanwhile.
3. **Not skipped because a key exists.** The upload writes when the account lacks the key, or holds it under an older
   clock with another state. It reads the row again inside the commit and writes nothing if it changed.
4. **An older act never undoes a newer decision.** When applying, an act whose `at` is older than the row's own last
   decision by the person (`closedAt` of a person's close, or a recorded act's time) leaves the row as it is. The fold's
   winner is checked again inside What matters' matcher lock, for every row the act would change (members, and the
   requests a promise answers).
5. **No promise of no flash on a new device.** If the other device is asleep, nothing can tell the phone in time. What's
   promised is that the phone converges as soon as the acts arrive. The reader hold of design point 4 is dropped: its
   queues expire, prune and need wakes (Codex 6), for a race that's short in practice, since a pull takes seconds and
   the AI backlog takes minutes.
6. **No lost wake.** After a pull commits its unbound acts, it checks again for rows that appeared meanwhile and binds
   them, so a reader that committed between the lookup and the write still gets its act. A delayed bind applies only
   the clock it processed.
7. **No terminal "read, no match".** Unmatched acts wait while they live (by their `at`, up to `ACT_TTL_MS`). They are
   never dropped at a week, nor by a reader's run. That replaces design point 3's drop.
8. **Retention of their own.** Unbound acts get their own indexed expiry and count bound in both stores, apart from the
   mirror's shared 30-day and 10,000-record prune, so other kinds can't push a completion out. The same lifetime holds
   on immediate apply, delayed replay and an epoch's requeue.
9. **Identity, one more fallback.** When the message has exactly one item from the same source, an act lands on it
   whatever its kind or day, unless that item carries a newer decision (point 4). Two or more candidates still wait.
   Rows read before v92, whose words as first read are lost, can only match by these fallbacks.
10. **Paging by its own cursor.** `localValues` gets a source cursor (store order: source, then id) instead of the
    record key, so no candidate is skipped across pages. Identity lookups are batched, and a page has a work bound
    when every row in it is skipped.
11. **Decisions made while no engine ran** are recovered by the same upload (it reads the rows), as long as the rows
    survive. Nothing more is kept.

## Build notes

As built on 2026-12-12, on `t3/react-native-mobile-app`. Where this differs from the revisions above, the reason is
given.

### What each revision became

1. **Only what the rows prove.** A new store read, `today.decided({ source, since, after, limit })`, lists the rows the
   person closed, newest closing first, for dated, promise and wanted: Done or Remove (`closedReason = "user"`), and
   Hand to… (`"handed"`, done). One predicate, `decidedByPerson` (`packages/store/src/today.ts`), says which rows count.
   - SQLite: three partial indexes in v98 (`dated_decided`, `followups_decided`, `wanted_decided`, on
     `closed_at DESC, id DESC`), read `INDEXED BY` in `packages/db/src/today.ts`.
   - IndexedDB: three in-memory closing orders beside the history's (`closedOrders.decided`), so the database version
     doesn't change (`packages/idb/src/store.ts`, `today.ts`).
   - Later, Reopen and Reply ready aren't uploaded.
2. **A historical clock.** Each past act is stamped at its `closedAt` with this install's id, counter 0: the same stamping
   `replayUnrecorded` uses, through the same `changeOf(…, { hlc })`. Its expiry runs from then. One already expired by
   the server's time isn't sent.
3. **Not skipped because a key exists.** A record goes up when the mirror lacks the key, or holds it at an older clock
   with another state (`PastRecords.state`).
   - Deviation: "reads the row again inside the commit" is two guards, since the engine's commit is the store's
     `writeLocal` and has no hook into What matters' tables. First, `PastRecords.unchanged` reads each row again just
     before the commit and drops any whose revision moved. Then the mirror's newest-clock rule, inside the
     transaction, keeps a command's newer record and drops its push.
   - A test removes each guard on its own: each one makes it fail.
4. **An older act never undoes a newer decision.** `applyItemAct` takes an `ActGuard`: the act's clock and every act
   the fold saw. A row is left alone when its state was put by a newer act than this one, found among those records by
   state. Failing that, it's left alone when it was closed (or its day changed) after the act's clock, read as a clock
   with no install id.
   - Members, the requests a promise answers, and `later()`'s members are filtered the same way (`decidedAfter`).
   - The find and the apply run inside `links.exclusive`, What matters' matcher lock (`TodayService.applySyncedAct`).
     So a command committed meanwhile is in the fold.
   - Deviation: an act is compared in clock terms, not by its `at` against the row's `closedAt`, so two devices' clock
     skew can't flip the order for an act both recorded.
5. **No reader hold.** Dropped, as the revisions say. Nothing was built for it.
6. **No lost wake.** `extracted` counts landings before it looks. An act a pull leaves waiting notes the count at its
   look. After the pull writes its page, the engine calls `adapter.waited(records)`. Any record whose look came before
   a later landing is landed again.
   - A delayed bind binds only the clock it applied: `syncRecords.bindThread(…, { hlc })`, in both stores.
7. **No "read, no match".** The week's drop is gone. A waiting act lives 120 days from its clock.
8. **Retention of their own.** The shared prune now leaves acts out (`kind <> 'act'`). Acts get their own prune,
   `syncRecords.pruneWaitingActs({ before, max, limit })`, of the expired and then the oldest past
   `SYNC_ACTS_WAITING_MAX` (10,000).
   - Where it's stored: SQLite's `sync_local_acts_waiting` partial index (v98), and an `acts` order by clock in
     IndexedDB's memory sync index.
   - When it runs: in the thread prune's slices (`SyncThreads.pruneAlso`).
   - An expired act changes nothing on immediate apply, on a delayed landing, in a fold, or in an epoch's requeue
     (`reconcile` skips it).
9. **One more fallback.** `matchItem` takes a message's only item from the source, whatever its kind or day. Two or
   more candidates wait. Point 4's check still applies.
10. **Its own cursor.** `PastRecords.page(after, limit, since)` pages by `{ source, closedAt, id }` rather than by id.
    - Deviation: the closing order lets a later pass read only what was closed since it, and walks just the
      qualifying rows through the partial index.
    - Each page's message keys are one read (`SyncThreads.messageRefs`: one messages read, one shared-Message-ID read
      per IMAP account).
    - The cursor moves on even when every row in the page is skipped.
    - Pages are 100 (`PAST_PAGE`), not the engine's 500: the perf gate measured 500 holding the loop ~44 ms and 250
      ~28 ms. 100 holds it ~14 ms, within the slicer's 15 ms target.
11. **Decisions made while no engine ran.** Deviation: the upload runs once every engine run, not once ever. It reads
    from where the last pass began (`past:act` in `sync_state`: `{ done }`, or `{ run: { from, started, after } }`
    while one is under way). So a Done made while syncing was off goes with the next run. A first run (an updated
    desktop) reads the whole 120 days.

Found by the tests and fixed:
- A run stopped while a page was read moved its cursor past rows it never made into records. The pass now returns
  before the mark when halted.
- `Map.groupBy` isn't in the ES2023 lib (or Hermes), so the grouping is written out.

### Files

- Store contract: `packages/store/src/today.ts` (`DecidedItem`, `decidedByPerson`, `decided`) and
  `packages/store/src/sync-records.ts` (`SYNC_ACT_KIND`, `SYNC_ACTS_WAITING_MAX`, `bindThread`'s clock,
  `pruneWaitingActs`).
- SQLite:
  - `packages/db/src/migrations.ts` (v98, shape only: four partial indexes)
  - `packages/db/src/today.ts`
  - `packages/db/src/sync-records.ts`
  - `packages/db/src/sql-store.ts`
- IndexedDB:
  - `packages/idb/src/mail.ts`
  - `packages/idb/src/store.ts`
  - `packages/idb/src/today.ts`
  - `packages/idb/src/sync-records.ts`
- Engine: `packages/backend/src/sync/kinds.ts` (`PastRecords`, `PastValue`, `KindAdapter.past` and `.waited`) and
  `packages/backend/src/sync/engine.ts` (`uploadPast`, `waited` after a page's write, `reconcile`'s expiry).
- Acts: `packages/backend/src/sync/kinds/acts.ts`, `packages/backend/src/sync/threads.ts` (`messageRefs`,
  `pruneAlso`), `packages/backend/src/today.ts` (`applySyncedAct(find)`), `packages/backend/src/core.ts`, and
  `packages/backend/src/sync/testing/acts.ts`.
- Phone: `apps/mobile/src/host/worker-bundles.ts`, regenerated.

### Tests

- Conformance, both stores:
  - `ai-acts.ts`, "plan 413: the rows the person closed…": order, ties, pages, `since`, reader and mail closings
    left out, words as first read, a reopen leaves the list, promises (`replied` left out), wanted.
  - `sync-records.ts`: a bind that names a clock; acts' own bound by clock, apart from the shared prune.
- Two real backends, `packages/backend/src/sync/kinds/acts.test.ts`. The week test became "…while it lives: a week on
  still, never past 120 days". New:
  - Done, Remove and a promise's Done made before syncing reach the other Mac finished, at their own clocks, with
    120 days' expiry from then.
  - Either order, a recorded Later newer than a past Done, three items across two keys.
  - A Reopen committed while its page uploads.
  - Resuming after a quit mid-pass, then an incremental pass from the last pass's start.
  - Revision 6's lost wake.
  - Revision 9's lone item, and two that wait.
  - Each was checked to fail with its fix removed. Removing the upload fails four. Removing `waited`, the fallback,
    the incremental `from`, `decidedSince`, the historical clock or `unchanged` fails its own.
- Against the real Worker, `apps/cloud/test/share-acts.test.ts`: a Done made while nothing recorded it goes up with
  the Mac's next run, and the IndexedDB Mac shows it finished. It fails without the upload.
- Perf:
  - `dated-perf.ts` (both stores' `workloads.perf.test.ts`): at 20,000 decided rows, SQLite cold 1.1 ms and a page of
    500 0.86 / 0.87 ms; IndexedDB cold 3.5 ms and 0.26 / 0.09 ms (budget 10 ms, cold 20).
  - New `packages/backend/src/sync/acts.perf.test.ts`: 4,700+ decisions at 50k+ threads, longest stall 14.4–15.3 ms
    against 30 ms (the slicer's 15 ms target doubled for the timer's grain).
  - `migrations.perf.test.ts`: v98 11 ms at 57,000 threads.

### Results (2026-12-12, load 2–10 during the gates)

- `pnpm typecheck` and `pnpm lint`: clean.
- Both conformance suites (`store.conformance.test.ts`, `idb.conformance.test.ts`): 2051 passed, 1 skipped.
- `acts.test.ts`, `engine.test.ts`, `kinds/threads.test.ts`, `devices.test.ts`, `joining.test.ts`: 123 passed.
- Migration tests (`migrations`, `migrations-shipped`, `migration-rule`): 103 passed.
- `share-acts.test.ts` against the Worker: 2 passed.
- Perf gates above: passed.

### For the owner

- **A desktop release.** The past acts are on the desktop, and only an updated desktop sends them, on its first run
  after the update.
- **A TestFlight build** with these workers. The phone then lands them and keeps unmatched ones for 120 days.
- **A desktop that synced before** sends everything decided within 120 days that its rows still show, on that first
  run.
