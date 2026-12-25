# Plan 571: skip idle pull writes and duplicate `heldAccounts()` read in `RecordsEngine`

- **Status:** built 2026-12-25.
- **Builds on:** plan 320 (records engine), plan 475 (calendar records engine), plan 487 (silent push wakes).

## Request (verbatim)

> Trim what costs money or makes users wait.

## What was wasted

Every idle device-sync pull in `RecordsEngine` (`packages/backend/src/sync/engine.ts`) — fired on window focus, system wake, startup, `beforeIngest` (every 30 s on new mail), `beforeBodyFilters`, silent push wakes (`pullDecisions`), and `pullDevices`, across both Mail and Calendar engines — performed two unnecessary store operations even when `page.records` was empty, `marks` was empty, every cursor already matched `this.state`, and `this.clock` had not moved:

1. **Unconditional `applyPage` write transaction (`applyPulled`):**
   `await this.host.store.applyPage(this.host.acct, { mirror: [], state: [...marks, ...cursors, this.clock.write()] }, this.host.now())` always ran.
   - On SQLite (`packages/db/src/sync-records.ts`), this opened a `BEGIN IMMEDIATE` write transaction, executed `N + 2` `INSERT ... ON CONFLICT DO UPDATE` writes to `sync_state` (`N` held mail accounts + `""` + `clock`), committed WAL frames, and ran commit hooks (`search_dirty` outbox flush, `body_captures`, `InstantSearch.notify()`, `checkpoint.wake()`).
   - On IndexedDB (`packages/idb/src/sync-records.ts`), `table.put(...)` dirtied all `N + 2` unchanged rows and forced a `readwrite` persistence transaction.
2. **Duplicate `heldAccounts()` read (`pullAll`):**
   `pullAll()` called `await this.host.heldAccounts()` and immediately called `await this.heldTokens()`, which called `await this.host.heldAccounts()` a second time back-to-back instead of reusing the snapshot.

## Design

1. **Monotonic clock state writes (`SyncStateWrite.ifNewer`) in both stores:**
   - Add optional `ifNewer?: boolean` to `SyncStateWrite` (`packages/store/src/sync-records.ts`).
   - On SQLite (`packages/db/src/sync-records.ts`), `writeState` uses `ON CONFLICT (acct, k) DO UPDATE SET v = excluded.v WHERE excluded.v > sync_state.v` when `w.ifNewer` is set.
   - On IndexedDB (`packages/idb/src/sync-records.ts`), `writeState` updates only when no row exists yet or `w.v > current`.
   - `SyncClock.write(o?: { restamp?: boolean })` (`packages/backend/src/sync/clock.ts`) sets `ifNewer: true` for all ordinary clock writes and omits it only for intentional `409 clock` restamps (`SyncClock.restamp`, and immediately via `writeState` after `restampAt` in `sendOnly` and `seedFamily`). Both SQLite (`OR sync_state.v NOT LIKE '"%"'`) and IndexedDB repair malformed non-string values rather than locking out future clocks, and `RecordsEngine.load()` clears a corrupted persisted `CLOCK_KEY` (one `parseHlc` rejects). This guarantees neither a delayed local `SyncChange` commit nor a slice `applyPage` racing a concurrent local edit can ever regress durable `sync_state.clock`.
2. **Track clock dirtiness on the instance (`private clockDirty = false`):**
   - `this.state.get(CLOCK_KEY)` is not kept updated by local writers (`changeOf`, `recordMaker`, `sendOnly`, `seedFamily`, `joinFamily`, `replayUnrecorded`, `restoreOwn`, `uploadUngated`, `uploadPast`, `SyncClock.restamp`), so comparing against `this.state.get(CLOCK_KEY)` would remain permanently true after the first local edit.
   - Comparing only against a pull-local `clockBefore` would lose clock durability if an earlier pull observed a remote HLC and then failed or aborted before persisting `CLOCK_KEY`, or if an uncommitted local `change()` had already advanced `this.clock` in memory ahead of durable storage.
   - Instead, `applyPulled` sets `this.clockDirty = true` whenever a page opened at least one valid record (`byKey.size > 0`).
   - A shared `writePageWithClock(mirror, state)` helper appends `this.clock.write()` when `this.clockDirty` is true, skips `applyPage` completely when both `mirror` and `writes` are empty, and after `await` sets `this.clockDirty = this.clock.last !== clockAtWrite`.
   - At the tail of `applyPulled`, only changed `marks` and changed `cursors` (`w.v === null ? this.state.has(w.k) : this.state.get(w.k) !== w.v`) are passed to `writePageWithClock([], ...)`. When `state` is empty and `this.clockDirty` is false, `applyPage` is skipped completely.
3. **Reuse the `heldAccounts()` snapshot in `pullAll()`:**
   - Give `heldTokens(accounts?: readonly MailAccountRef[])` an optional parameter and pass `held` from `pullAll()`, removing the second `this.host.heldAccounts()` call and guaranteeing `named` and `addrs` come from the same snapshot.

No billing, auth, database migration, data deletion, or copy changes.

## Before and after

Measured on a synthetic local SQLite (`SqlMailStore`) fixture (`packages/backend/src/sync/engine.test.ts`), across 10 consecutive steady-state idle `pull()` calls with 3 held mail accounts after initial cursor sync and a local edit advancing the clock:

| Metric (10 steady-state idle pulls, 3 held mail accounts) | Before | After |
| --- | ---: | ---: |
| `store.syncRecords.applyPage` calls | 10 | 0 |
| `host.heldAccounts` calls | 20 | 10 |
| SQLite `BEGIN IMMEDIATE` write transactions (`db.tx`) | 10 | 0 |
| `sync_state` write statements (`db.run`) | 50 | 0 |

Reproduce with:

```bash
pnpm exec vitest run --project unit --maxWorkers=3 packages/backend/src/sync/engine.test.ts -t "plan 571"
```

## Tests

- `packages/store/src/conformance/sync-records.ts` (run on both SQLite and IndexedDB):
  - `ifNewer: true` state writes never regress a newer stored value across `applyPage` or `writeLocal`, advance on newer values and survive reopen, while unconditional restamp writes still step back.
- `packages/backend/src/sync/engine.test.ts`:
  - 10 consecutive steady-state idle `pull()` calls with 3 held accounts after initial cursor sync and a local edit: asserts `applyPage === 0`, `heldAccounts === 10`, SQLite `BEGIN IMMEDIATE` write transactions `=== 0`, and `sync_state` write statements `=== 0`.
  - Failed pull mid-`applyPulled` after `clock.observe` advanced the HLC: asserts `clockDirty` persists `CLOCK_KEY` on the very next (even empty) pull, survives engine restart, and returns to 0 `applyPage` calls on the pull after that.
  - Fresh engine first pull writes initial `"cursor:" = "0"`, and pulls with new records, seed marks, or cursor advances still persist via `applyPage` before returning to 0 idle writes.
  - Concurrent local edit advancing the clock while a slice `applyPage` is in flight: asserts `sync_state.clock` is already the newer local clock immediately after the slice (zero temporary regression even when interrupted before the tail) and survives restart.
  - Uncommitted local `change()` ahead of a remote record: asserts pulling the remote record still persists `CLOCK_KEY` and a restarted `recordMaker()` write wins mirror comparison and enqueues.
  - Delayed local `SyncChange` prepared before a remote pull and committed during `settle()` or after the pull: asserts durable `sync_state.clock` never regresses and subsequent idle pulls do 0 `applyPage` calls.
  - Remote-only pull interrupted before the tail: asserts the slice already persisted `CLOCK_KEY`, and after finishing the pull subsequent idle pulls do 0 `applyPage` calls.
- Existing sync suites verified: `engine.test.ts`, `devices.test.ts`, `calls.test.ts`, `kinds/calendar.test.ts`, `scheduled-sync.test.ts`, plus SQLite and IndexedDB sync-records conformance suites.

## What was left out

- Skipping `writeState` or `applyPage` in non-idle paths (`updatePush`, `settleFamilies`, `uploadUngated`, `uploadPast`, `landWaiting`, `reconcile`).
- Skipping `records/pull` network requests themselves (governed separately by wake/focus/freshness triggers).
- Store-level deduplication for unchanged cursors inside `packages/db/src/sync-records.ts` or `packages/idb/src/sync-records.ts` (skipping `applyPage` in the engine avoids opening the transaction altogether on both engines).

## Revisions after the Codex review

Round 1 (`gpt-6.3-astra`) found 2 High clock-durability regressions and 1 Medium test gap. All 3 were fixed with regression tests:

1. **Uncommitted local `change()` hiding a remote clock advance (`engine.ts`, High):** a discarded `change()` could move `this.clock` ahead of durable storage in memory so a subsequent remote `observe()` left `this.clock.last` unchanged and `clockDirty` false. Fixed by setting `this.clockDirty = true` whenever a pull opens at least one valid record (`byKey.size > 0`), so any nonempty page persists `CLOCK_KEY` (and retries on the next pull if interrupted). Added regression test in `engine.test.ts`.
2. **Delayed local commit regressing durable `sync_state.clock` (`sync-records.ts` in store/db/idb, `clock.ts`, `engine.ts`, High):** an older `SyncChange` prepared before a pull and committed during `settle()` or after the pull overwrote `sync_state.clock` unconditionally, which idle pulls no longer accidentally repaired. Fixed by adding `SyncStateWrite.ifNewer?: boolean`, enforcing monotonic updates in SQLite and IndexedDB `writeState`, and using `ifNewer: true` for all ordinary `SyncClock.write()` calls while omitting it for intentional `409 clock` restamps (`SyncClock.restamp`, `sendOnly`, `seedFamily`). Added conformance tests (SQLite + IndexedDB) and engine regression tests.
3. **Slice-vs-local-edit race temporarily regressing durable clock + remote-only slice durability coverage (`engine.test.ts`, Medium):** `ifNewer: true` eliminates the temporary regression during slice commits completely; strengthened the concurrency test to assert durable `sync_state.clock` immediately after the slice before interrupting the pull, and added a remote-only pull test interrupted before the tail to verify slice-level clock persistence.

### Round 2

Codex (`gpt-6.3-astra`) verified all 3 Round 1 fixes (0 High issues) and identified 2 Medium and 4 Low findings. All 6 were fixed:

1. **Failed `seedFamily()` retry losing `409 clock` correction (`engine.ts`, Medium):** `seedFamily()` previously wrote the restamped clock only on `res.ok`, so an `alreadySeeded` or transient failure on retry left the refused future clock on disk under `ifNewer`. Fixed by calling `await this.writeState([this.clock.write({ restamp: true })])` immediately after `restampAt` in both `seedFamily()` and `sendOnly()`. Added regression tests covering `local`, `mirror`, `alreadySeeded`, and transient failure outcomes across restart.
2. **Restamp persistence regression coverage (`engine.test.ts`, Medium):** added explicit durable-clock + restart assertions for `drain()` outbox restamps, `sendOnly()`, and `seedFamily()` (`local`, `mirror`, `alreadySeeded`, and transient failure).
3. **Invalid persisted clocks locking out `ifNewer` (`packages/db/src/sync-records.ts`, `packages/idb/src/sync-records.ts`, `engine.ts`, Low):** allowed `ifNewer` to replace malformed non-quoted values (`sync_state.v NOT LIKE '"%"'` in SQLite; non-quoted check in IndexedDB), cleared corrupted `CLOCK_KEY` values (`!parseHlc(last)`) on `RecordsEngine.load()`, and added conformance + engine regression tests.
4. **Idle benchmark stale-cache condition (`engine.test.ts`, Low):** added `queueLocal()` after the catch-up pull so `this.state.get("clock")` is stale relative to `this.clock.last` during the 10 idle pulls.
5. **Duplicated clock reconciliation (`engine.ts`, Low):** extracted `writePageWithClock(mirror, state)` shared by slice writes and the `applyPulled` tail.
6. **Drafting comment (`engine.test.ts`, Low):** removed the stray comment.
