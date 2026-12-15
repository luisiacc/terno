# 420. What you finished stays finished on every device

> Numbered 413 on the phone branch (its commits say so); renumbered 420 when the branch was rebased onto main, which has its own 413.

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
  - `ai-acts.ts`, "plan 420: the rows the person closed…": order, ties, pages, `since`, reader and mail closings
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

## Revisions after Astra's code review

Codex (Astra) reviewed the series (`0de8a5acf`…`3ca685673`) on 2026-12-12 and found eight problems. Each is fixed in
`aac3df92a` (the perf gate in `8e95ace4f`), with a test in `packages/backend/src/sync/kinds/acts.test.ts` ("plan 420,
Astra's code review"). Each test was checked to fail with its fix taken out: twelve removals, one for each part of a fix.

1. **An older Reopen could undo a newer Done.**
   - The problem: device A records a Done at T1. Another device reopens at T2. A finishes the item again at T3 while
     syncing is off. The guard matched the T1 record to the row by state alone, so the T2 Reopen won. The upload also
     skipped A's T3 Done, because its key already held a Done.
   - The fix: a record explains a row only when it was made at the moment the row keeps (`putSo`). For a closing, that
     is `value.at === closedAt`; an applied act writes `closedAt: v.at`, and a command's own record now takes the row's
     `closedAt`. For a Change…, it is the record's `sched.changedAt`. A Later or a Reopen keeps no moment, so it still
     matches by state.
   - The upload compares state and moment together (`pastState`: `done@T3` is not `done@T1`).
   - Tests:
     - A Done made while syncing was off, after a recorded one, goes up, and the older Reopen never undoes it. Fails
       without the upload's moment.
     - A recorded act explains a row only when it was made at the row's moment. Fails without `putSo`'s moment.
2. **The lone-item fallback could finish an unrelated task.**
   - The fix: an act now carries `one: true` when its own device read the item as the only one from its source in its
     message. Recording, Hand to… and the past page all set it.
   - The fallback needs `one` and exactly one item of that source in the message here. A follow-up must also keep its
     role, so a wait never takes a promise of yours.
   - Acts recorded before this change have no `one`, so they never use the fallback. A missed match leaves an item open.
     That is the safe way to fail.
   - Test: three cases, each left open with its act waiting:
     - a promise and a wait on A, the promise alone on B;
     - a wait alone on A, a promise alone on B;
     - two bills on A, one item of another kind on B.
   - Revision 9's own test still lands.
3. **Remote completions went up again under another key.**
   - The problem: a Done applied here under the other device's wording was uploaded again under this device's wording.
   - The fix: the past page leaves out every row explained by an act already bound to its thread (`explained`). Such an
     act is on the row's message, says the same and was made at the row's closing, under any key. That costs one mirror
     read per thread in the page.
   - Test: one item matched by its kind and day, another by the lone item. After both devices flush, the server holds 2
     act records, not 4.
4. **A resumed upload missed what was decided while it was stopped.** A pass resumed after a quit now reads once more,
   from the stopped pass's start, before it marks itself done. A decision made in the gap sorts before the saved cursor,
   so the resumed pass alone would skip it.
   - Test: the app quits as the second page is read, and an item is finished before the next start. All four items
     reach B in the same run.
   - The old restart test now expects this second read from `NOW + DAY`, and still never from the start.
5. **A waiting act could stay unapplied forever.**
   - The problem: if the reader wrote the row while syncing was off, the landing found no engine. The record never came
     again from the server.
   - The fix: once a run, after the first pull and before the past upload, the engine sweeps each kind with a `land` hook.
     It hands over every record still waiting (unbound, with anchors), in slices of one `SliceSizer` across the sweep, a
     turn between slices. The sweep resumes from `landAfter:<kind>`.
   - The acts land through `landKeys`, the guarded path a reader's landing uses, on the same queue.
   - Test: an act arrives, syncing goes off, the reader writes the row, and the act lands at the next start.
   - Perf: the sweep of 5,000 acts left waiting at 50k+ threads takes about 750 ms. Its longest stall is 19.6 to
     22.6 ms, against 30 ms. Each slice stays under 12 ms; the rest is the slicer's 15 ms target plus the timer's grain.
6. **Linked rows could lose newer decisions.**
   - The fix: every list an act changes along with its own row goes through `linkedKept`: Done's members and the
     requests it answers, a Reopen's answered requests, Later's members, and Change…'s open members (`changeDay` checked
     none before).
   - `linkedKept` drops a row the person closed or moved after the act (as a clock, by this device's offset). It also
     drops a row that an act of its own decided after this one (`ActGuard.newer`).
   - `newer` looks for an act bound to that row's thread that lands on it, with a newer clock and another moment. Acts
     from one command share their moment, so they never block each other. Acts applied in the current page count too.
   - Test: three Macs, where only B links AG2 to AG1 and AG4 to AG3. C's older Done on AG1 and Change… on AG3 reach B
     after A's newer Laters on AG2 and AG4. AG2 stays open and put off. AG4 keeps its day and its Later.
   - Taking out `newer` fails the test. So does taking out only `changeDay`'s filter.
7. **Historical and live clocks used different time bases.**
   - A past decision's moment is kept on this device's clock. Its record now goes up at that moment plus the offset the
     pull just learned, which is how a live change's clock is made. Its expiry check uses the same wall time.
   - The guard turns a moment kept here into a clock the same way (`keptAt`, `ActGuard.offset`, `RecordsEngine.offset`).
   - When the server refuses a push as `409 clock`, only the records too far ahead are restamped (`hlcTooFar` at the
     server's time). The rest of the batch keeps its own clocks and expiry. If the check names none, all are restamped,
     as before.
   - Tests:
     - A Mac two minutes fast and one two minutes slow, each with the other Mac's Later pushed first and with the past
       Done pushed first: four cases, each ending on the decision that really came later. Without the upload's offset,
       three fail. Without the guard's offset, two fail.
     - A Done made while the clock was an hour ahead takes the server's time alone. A Done in the same push keeps its
       own clock and 120 days of expiry. Fails if the whole batch is restamped.
8. **The clock tests depended on the day they ran.** The tests' `ShareTransport` now gets the fixture's clock as its
   fourth argument, in `acts.test.ts` and `acts.perf.test.ts`. With the real `Date.now`, the learned offset is the gap
   between the run's date and the fixture's.
   - Taking the fixture clock out fails 4 tests: the existing "each at the time it was made" test, two skew cases and
     the far-ahead case.
   - Finding 7's tests are the explicit positive and negative skew cases.

### Results (2026-12-12, load 2–4)

- `pnpm typecheck` and `pnpm lint`: clean.
- Both conformance suites (`store.conformance.test.ts`, `idb.conformance.test.ts`): 2051 passed, 1 skipped. No store
  changed.
- `acts.test.ts`, `engine.test.ts`, `kinds/threads.test.ts`, `devices.test.ts`, `joining.test.ts`: 135 passed. The other
  sync suites (calls, keys, categories, choices, personal, signatures, pairing, scheduled-sync): 127 passed.
- `share-acts.test.ts` against the Worker: 2 passed.
- `acts.perf.test.ts`: the upload's longest stall was 15.5 to 20 ms, against 30 ms. It was 14.4 to 15.3 ms before, at a
  lower load. Each page now also reads the identities of its messages and the mirror of each thread. The sweep is
  described under finding 5.
- The phone's worker bundles don't include `@terno/backend`, so this series changes none of them. Running
  `pnpm --filter @terno/mobile workers` changed the bundle only through another agent's uncommitted i18n strings, so it
  was left as committed.

## Revisions after Astra's re-check

Codex (Astra) re-checked round one's fixes on 2026-12-12 and found five problems left. Each is fixed in `0b0e82ecd`, with a
test in `packages/backend/src/sync/kinds/acts.test.ts` ("plan 420, Astra's re-check"). Each part of each fix was taken out
on its own and its test failed: ten removals.

1. **A row closed through a link here went up as this device's own Done.**
   - The problem: B, two minutes slow, alone links X and Y. A finishes X, then puts Y off a minute later. B lands X's Done,
     which closes Y through the link at A's moment. B's past pass then uploaded Y's Done at that moment plus B's offset,
     two minutes later than it was made, so it beat A's newer Later. B itself also kept Y closed against that Later, because
     it weighed Y's closing as its own decision.
   - The fix: before another device's act changes rows along with its own, each linked row gets a local note of that act
     (`ACT_LINK_KIND`, `act.link`): its clock and the moment it leaves the row (`{ at, on: "closed" | "changed" }`).
     - Done, Remove and Hand to… note the members and the requests they settle. Change… notes the open members whose day
       it moves.
     - The note is a mirror row keyed by the row (`dated:12`) and bound to its thread. Its kind isn't in the registry, so
       no pull, upload, past pass or epoch requeue ever reads or sends it.
     - It's anchored to its message, so the shared prune takes it 30 days after its thread goes. It's written before the
       change: a note left without its change explains nothing, because its moment isn't the row's.
   - The past page leaves out a row a note explains (`explained`). The guard weighs a row a note explains by the note's
     clock (`ActGuard.notes` in `decidedSince`).
   - Test: B two minutes slow and alone linking AJ1 and AJ2, the case above. Both Macs end with AJ2 open and put off.
     Removing the note from the past page fails it; so do removing it from the guard and removing the closing's note.
2. **A linked row's day, changed by another device, was weighed on this device's clock.**
   - The problem: B, two minutes slow, links X and Y. A changes Y's day, then finishes X a minute later. `decidedAfter`
     added B's offset to A's `changedAt`, so Y looked decided after X's Done and stayed open.
   - The fix: the guard's `linked` (it replaces `newer`) gives each linked row the clock of the act that put it as it is,
     besides whether an act of its own is newer. That act is one of the row's own records, made at the moment the row keeps
     (`leftAt`), or a note (finding 1), or one applied in the current page. Only a decision nothing recorded is weighed by
     its moment plus this device's offset.
   - Test: the case above. B's AK2 closes with AK1's newer Done. Removing `put` fails it; so does removing the Change…'s
     note (AK2's Change… also moves AK1 on B, and AK1's own guard needs that note).
3. **The kind-and-day fallback ignored ambiguity on the act's device.**
   - The problem: A reads water and electricity bills due the same day. B reads only electricity. A's Done on water closed
     B's electricity.
   - The fix: an act carries `oneKind: true` when its device read only one item of that source, kind and day in the
     message (`lonely` counts both). The fallback needs it, or `one`, and exactly one such item here.
     - Acts recorded before this change have neither, so they never use the fallback; they wait. Acts shipped in 1.1.0 that
       relied on it now leave their item open: the safe side.
   - Test: the case above. B's electricity stays open and the act waits. Removing the check fails it.
4. **A resumed sweep skipped the keys before its cursor.**
   - The problem: a sweep stopped after saving its cursor. While syncing was off, a reader wrote the row of a waiting act
     whose key sorts before that cursor. The next sweep resumed after the cursor and finished without it.
   - The fix: the sweep's state is now `{ after, upto }` (`LandRun`; an earlier build's bare key reads as `after`). A sweep
     resumed at a cursor walks once more from the start to that cursor before it's done. A wrap resumed again does the same
     from its own cursor, so each start makes progress.
     - The wrap ends at the cursor's key found by equality, not by comparing keys, since the stores' key order isn't
       assumed to be JavaScript's. If that key is gone, the wrap walks to the end.
   - Test: an act waits, with 500 other waiting acts after it. The next start's sweep stops as it reads its second page.
     The reader writes the row while syncing is off, and the act lands at the start after. Removing the wrap fails it.
5. **The past pass's start was kept on this device's clock.**
   - The problem: a pass completed while the clock was two minutes fast. After the clock was corrected, a Done made a
     minute later sorted before the saved start, and every later pass missed it.
   - The fix: a pass's start (`run.started`, then `done`) is kept on the server's time. It's turned into this device's
     clock with the offset learned by the pull just made (`from - offset`) when a page is read.
   - Tests, two cases: a pass two minutes fast with the clock then corrected, and a pass on time with the clock then two
     minutes slow. Each Done made a minute later goes up. Keeping the start on the device's clock fails the first case.
     Leaving out the conversion fails the second.

### Results (2026-12-12, load 3–6)

- `pnpm typecheck` and `pnpm lint`: clean.
- Both conformance suites (`store.conformance.test.ts`, `idb.conformance.test.ts`): 2051 passed, 1 skipped. No store
  changed.
- `acts.test.ts`, `engine.test.ts`, `kinds/threads.test.ts`, `devices.test.ts`, `joining.test.ts`: 141 passed. The other
  sync suites (calls, keys, categories, choices, personal, signatures, pairing, scheduled-sync): 127 passed.
- `share-acts.test.ts` against the Worker: 2 passed.
- `acts.perf.test.ts`, run twice at load about 5: passed both times.
  - The upload's longest stall was 15.9 to 24.3 ms, against 30 ms.
  - The sweep took 819 to 1,030 ms. Its longest stall was 19.9 to 28.2 ms, with one run at 45.6 ms; the gate takes the
    best of three.
  - The sweep's work is unchanged unless it's resumed. Notes are read only for linked rows.
- The phone's worker bundles don't include this code (no `@terno/backend`), so none was regenerated.

## Two items of one message, worded otherwise (2026-12-15)

### The report (owner)

> i'm seeing this on the phnone, but here in this pc i have that pro accounts as well and i already moved those for later
> or marked them as done, they should not show on the app, we are not properly syncing this, lets please debug this

The phone's What matters showed two promises from one sent mail: "have more team members check drafts against the
product" and "get back to Sam Estrin after completing the things he mentioned". On the Mac (1.1.10), the first was Done
at 09:42:01 and the second put off to Dec 18 at 09:42:59. Both acts were recorded and pushed (outbox empty); the phone
still showed both open half an hour later.

### Diagnosis

- A copy of the Mac's database: both acts in `sync_local`, keyed `p:0:<hash>` and `p:1:<hash>`, `one: false`,
  `oneKind: false`, both `kind: "promise"`, `day: "2026-12-15"`.
- The phone read the mail itself, in other words (no shared reading: the Mac read it on Dec 11 at prompt 17, before the
  phone joined, so the phone's call missed the call cache). So the key's hash names nothing there.
- `matchItem`'s fallbacks can't help: the message has two promises of the same kind and day on both devices (`oneKind`
  false, `loose` two), and two items from the source (`one` false). The act waits, by design, for 120 days.
- Not the phone missing sync altogether: 203 of the Mac's 235 acts are `one: true` and land on the phone whatever the
  words. Items the Mac closed in the same thread on Dec 12 and 14 don't show there.
- Reproduced with two real backends in `acts.test.ts` ("two promises of one message, worded otherwise on each device"):
  red before the fix, both rows open on B.

### The fix

- An item's act carries its words as its device first read them (`words`, the identity's text, the hash's input), and
  the words of its message's other items from the same source **of its kind and day** (`others`, at most 12, 400
  characters each). The values are sealed like every record's. An older device reads past the fields; an act without
  them matches as before.
- `matchItem` gets a step after the kind-and-day match and before the lone item: when both devices read as many items
  of the act's kind and day (two or more here, `others` plus one there), `byWords` picks the one whose words are at
  least 0.6 alike the act's (Dice over lower-cased letter and digit words), at least 0.15 more alike than the next, and
  at least 0.15 more alike the act's words than any of `others`. Otherwise the act waits, as before.
  - Kind and day must agree, so a word match never takes another task ("Dispute the water bill" isn't paying it).
  - The counts must agree, so a missing sibling can't be mistaken for the act's item (the Mac reads water and
    electricity bills due the same day; the phone reads only the electricity: the water's Done waits).
  - The margin over `others` keeps a candidate that reads more like the act device's other item from being taken.
  - The owner's pair: two promises with no date, due 3 days after sending at the next 9:00 (`followupDue`, the same on
    both devices), worded 1.0 and 0.70 alike.
- Acts already on the server have no words, so these two items still wait after the update. One tap on the phone
  settles them.

### Revisions after the Codex review

Codex reviewed the first version, where `byWords` ran over every candidate in the act's role with `others` any sibling,
and found four ways a word match could take the wrong row. Each is fixed by the scoping above, with a case in the
`matchItem` test:

1. Two acts resolving to one row through different fallbacks (words, and the kind and day): words now choose only within
   the act's kind and day, among two or more, where the kind-and-day match never applies.
2. A paraphrased sibling ("Settle electricity charges") defeating the `others` check when the phone read only the
   electricity: the counts must agree. Fails without the count check.
3. Overlapping words across kinds and days ("Dispute the water bill", another day): the kind and day must agree.
4. A row added by a later reading moving an applied act to it: the counts no longer agree, so the act names no row
   (the row it closed stays as it is).

The margins are load-bearing too: taking out either check, or the step itself, fails a test.

### Tests

- `acts.test.ts`: the owner's two promises, Done on one and Later on the other, reach B worded otherwise. Fails without
  the words step.
- `matchItem` cases: each item found by its words, and each of the four ways above waiting.
- `readAct`: words read back only whole and within bounds.

### Codex's re-check

Findings 1–3 fixed; 4 partly. Two points left, both taken as very rare (the review's round cap) and not built:

- A word match taking a row that another device's act names exactly, when the reader on one device swapped two
  items' days (water on Tuesday there, Wednesday here) and kept the other's words and place. Needs the AI to swap dates
  between two items of one message.
- An act matched by words stops matching when a later reading adds another item of that kind and day to the same message
  (its clock then leaves the fold). The kind-and-day and lone-item fallbacks already behave so. A lasting binding of
  each applied act to its row would close it.
