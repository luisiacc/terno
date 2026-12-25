# Plan 568: Trim idle scans and write transactions in `followups.look()`

- **Status:** built 2026-12-25.
- **Builds on:** plan 142 (Follow-ups), plan 204 (`followupWakeAt`), plan 267/280 (unknown followup kinds, `theirs`, retirement).

## The request (verbatim)

> Trim what costs money or makes users wait.

## What was wasted

Every `followups.look()` (`packages/backend/src/followups.ts`) — fired on boot, `followups.list`, every promise/today action, and up to once per second on mail changes via `touched()` while any follow-up is active — unconditionally performed:

1. `const before = await this.openRows()` → 1st `store.followups.active()` scan.
2. `await this.host.runBudgeted(waits...)` + `await this.retireOwed(before, now)` — always awaited both helpers (two async yields) even when there were no waits and nothing to retire.
3. `await store.followups.makeDue(now)` — on SQLite (`packages/db/src/followups.ts`), unconditionally entered `db.tx(...)` (`BEGIN IMMEDIATE` + `beforeCommit` search-outbox check + `COMMIT` + `afterCommit` body-capture check and `instant.notify()`) even when 0 rows existed or 0 rows were due, and scanned `followups` without matching the `followups_active` partial index predicate (`state IN ('open','due')`).
4. `const all = await this.openRows()` — unconditionally ran a 2nd `store.followups.active()` scan even when nothing changed and no awaits ran between `before` and `makeDue`.
5. `await this.arm(now, all)` → unconditionally ran `store.followups.nextDue()` (3rd `followups` scan), even when `all` already held every active known row.

## Design

1. **Skip idle write transactions in SQLite `makeFollowupsDue` (`packages/db/src/followups.ts`):**
   - Run a lightweight read check before `db.tx(...)`:
     `SELECT 1 FROM followups WHERE state IN ('open','due') AND state = 'open' AND ${KNOWN_SQL} AND ${COMES_DUE_SQL} AND ${WAKE} <= ? LIMIT 1`
   - Including `state IN ('open','due')` allows SQLite to satisfy the check via the partial index `followups_active` instead of scanning closed rows; including `${KNOWN_SQL}` guarantees overdue unknown-kind rows (plan 267/280) never trigger an empty write transaction.
   - If nothing matches, return `[]` immediately — 0 `BEGIN IMMEDIATE`/`COMMIT` write transactions and 0 `beforeCommit`/`afterCommit` hooks (`search_dirty`, `body_captures`, `instant.notify()`). Note: outside a transaction, `db.get(...)` still triggers `db.onCommitted` listeners (e.g. the WAL checkpoint wake) like any other read on `Db`.
   - If a row matches, enter `db.tx(...)` and re-select under the write lock with the same predicate before updating.
   - `nextFollowupDue` also adds `state IN ('open','due') AND` so it uses `followups_active` when called.
   - On IndexedDB (`packages/idb/src/store.ts`), `IdbMailStore.command` already checks `db.takeCommit()` and skips `persist(...)` (0 IndexedDB `readwrite` transactions) whenever `makeFollowupsDue` updates 0 rows.
2. **Filter unknown kinds BEFORE `LIMIT FOLLOWUPS_ACTIVE_MAX` in `activeFollowups` (`packages/db/src/followups.ts`, `packages/idb/src/followups.ts`):**
   - Previously both stores applied `LIMIT FOLLOWUPS_ACTIVE_MAX` before filtering out unknown kinds, so `rows.length < FOLLOWUPS_ACTIVE_MAX` could be falsely true if > 1,000 active rows existed and an unknown kind fell in the first 1,000.
   - Moving `${KNOWN_SQL}` into SQLite's `WHERE` clause (still using `INDEXED BY followups_active`) and `.filter(known)` before `.slice(0, FOLLOWUPS_ACTIVE_MAX)` on IndexedDB makes `rows.length < FOLLOWUPS_ACTIVE_MAX` an exact proof that every active known row is in hand.
3. **Race-safe steady-state fast path in `lookNow()` (`packages/backend/src/followups.ts`):**
   - Because `look()` only serializes against other `look()` calls (not concurrent writers like `sync.ingest`, `followups.finish`, `owed.finish`, `followups.act`, or sync acts), `before` is reused as `all` **only** when **zero awaits** run between `before = await this.openRows()` and `all = before`:
     - `waits.length === 0` (`closeAnswered` does not run),
     - `retiring.length === 0` (`retireOwed` does not run),
     - `before.length < FOLLOWUPS_ACTIVE_MAX` (every active known row is in `before`), and
     - `!before.some((r) => r.state === "open" && comesDue(r) && followupWakeAt(r) <= now)` (no row in `before` would transition in `makeDue(now)`).
   - Whenever any of those fails, `lookNow()` runs `closeAnswered` (if `waits.length`), `retireOwed` (if `retiring.length`), `store.followups.makeDue(now)`, and re-reads `all = await this.openRows()`.
4. **Compute `due` in memory in `arm(now, active)` when complete (`packages/backend/src/followups.ts`):**
   - When `active.length < FOLLOWUPS_ACTIVE_MAX`, compute `due` directly from `active` via `nextDueIn(active)`: minimum `followupWakeAt(r)` over `r.state === "open" && comesDue(r)`, returning `null` when none — matching `nextFollowupDue` in both stores identically (including `deferredUntil` snoozes and tentative `kind === "theirs" && firm === false` rows).
   - When `active.length >= FOLLOWUPS_ACTIVE_MAX`, fall back to `await store.followups.nextDue()`.
   - Remove the unused default `= []` on `arm`'s `active` parameter so no future caller can accidentally omit `active` and skip `nextDue()`.

No database migration, no billing/auth change, no deleting data, and no copy change.

## Before and after

Measured on a synthetic SQLite fixture (`Backend` with 1 account, follow-ups enabled, 10 active non-due firm `theirs` promises) after warming up steady state, instrumenting `store.followups.{active,makeDue,nextDue}` and `sqlDb(backend.store)` (`tx`, `get`, `all`, `run`, `exec`):

| Workload | Metric | Before | After |
|---|---|---:|---:|
| 1 steady-state `followups.look()` (10 active non-due owed promises) | `followups.active()` calls | 2 | 1 |
| | `followups.makeDue()` calls | 1 | 0 |
| | `followups.nextDue()` calls | 1 | 0 |
| | SQLite `BEGIN IMMEDIATE` write tx | 1 | 0 |
| | Follow-ups + tx-hook SQL (wrapper / incl. tx-control) | 6 / 8 | 1 / 1 |
| | Total SQL statements incl. `inTrashOrSpam` (wrapper / incl. tx-control) | 9 / 11 | 4 / 4 |
| 10 consecutive `touched()` looks (10 active non-due owed promises) | `followups.active()` calls | 20 | 10 |
| | `followups.makeDue()` calls | 10 | 0 |
| | `followups.nextDue()` calls | 10 | 0 |
| | SQLite `BEGIN IMMEDIATE` write tx | 10 | 0 |
| | Follow-ups + tx-hook SQL (wrapper / incl. tx-control) | 60 / 80 | 10 / 10 |
| | Total SQL statements incl. `inTrashOrSpam` (wrapper / incl. tx-control) | 96 / 116* | 40 / 40 |
| Direct idle `store.followups.makeDue(now)` on SQLite (0 due rows) | SQLite `BEGIN IMMEDIATE` write tx | 1 | 0 |
| | Total SQL statements (wrapper / incl. tx-control) | 3 / 5 | 1 / 1 |

*Total SQL includes `inTrashOrSpam` slices executed through `runBudgeted` (`SliceSizer`), which adapts chunk count to wall-clock time (typically 3 slices for 10 threads = 30 slices over 10 looks, or 36 on a busy tick). The follow-ups + tx-hook delta is strictly deterministic: 6/8 → 1/1 per look and 60/80 → 10/10 across 10 looks.

Reproduce the regression assertions with:

```bash
pnpm exec vitest run --project unit --maxWorkers=3 \
  packages/db/src/owed.test.ts \
  packages/idb/src/idb.store.test.ts \
  packages/backend/src/followups.test.ts \
  -t "plan 568"
```

## Tests

- `packages/db/src/owed.test.ts`:
  - `makeFollowupsDue` opens 0 `db.tx` write transactions when the table is empty or contains only overdue unknown-kind, tentative `theirs`, future, or snoozed rows; enters `db.tx` once when known rows are due and 0 times on a repeat idle call.
  - Unknown-kind rows with the earliest `due_at` values do not consume `FOLLOWUPS_ACTIVE_MAX` slots in `activeFollowups`.
- `packages/idb/src/idb.store.test.ts`:
  - Unknown-kind rows with the earliest `due_at` values do not consume `FOLLOWUPS_ACTIVE_MAX` slots in `IdbMailStore.followups.active()`, and idle `store.followups.makeDue(now)` opens 0 IndexedDB `readwrite` transactions.
- `packages/backend/src/followups.test.ts`:
  - Steady-state `followups.look()` and 10 consecutive `touched()` looks with 10 open non-due owed promises run 1 `active()` per look, 0 `makeDue`, 0 `nextDue`, and 0 SQLite `BEGIN IMMEDIATE` (`db.tx`) transactions while keeping `nextAt` exact.
  - Fast-path `arm()` parity with `nextDue()` for snoozed promises (`deferredUntil`) and tentative `theirs` (`firm: false`), plus `retireOwed` awaiting and triggering `makeDue` + `openRows()` re-read that observes concurrent writes mid-flight.
  - When `waits.length > 0` (`closeAnswered` awaits), `lookNow()` re-reads `openRows()` and sees a concurrent followup written mid-flight.
  - When a row IS due, or at `FOLLOWUPS_ACTIVE_MAX` active rows, `makeDue()` and `nextDue()` (at cap) run and arm the timer accurately.
- Store conformance (`packages/db/src/store.conformance.test.ts`, `packages/idb/src/idb.conformance.test.ts` `-t "followup|Follow-ups|Owed"`): all follow-ups and owed tests pass on both engines.

## Left out

- Changing `shown()` / `inTrashOrSpam` slicing or caching `away`: separate concern; `inTrashOrSpam` is already read-only over `threads` primary keys.
- Changing `admitFollowup` admission counting for unknown kinds: separate concern outside `look()`.
- Changing `IdbMailStore.followups.makeDue` from `this.command` to `this.early`: `this.command` already skips `persist()` when 0 rows change and preserves queue serialization with concurrent commands.

## Revisions after the Codex review

Codex (`gpt-6.3-astra`) reviewed the diff and reported 2 High, 1 Medium, and 5 Low findings. All 8 were addressed:

1. **Restrict `claimFollowupNotice` to currently due, on-top rows (`packages/db/src/followups.ts`, `packages/idb/src/followups.ts`, High):** a concurrent `Later` reopening an unannounced due promise (or `endTop` marking it `seen`) between `openRows()` materializing and `claimNotice()` could previously claim and notify it because both stores checked `state IN ('open','due')` / `live(r)`. Restricted both stores atomically to `state = 'due' AND inbox_state = 'onTop'`. Added conformance tests in `packages/store/src/conformance/followups.ts` and a concurrent-Later backend test in `packages/backend/src/followups.test.ts`.
2. **Queue `followups.look()` when synced dated acts mutate linked promises (`packages/backend/src/today.ts`, High):** `applySyncedAct` previously called `followups.look()` only for `source === "promise"`, missing linked promises reopened, rescheduled, or closed by a synced act on a `dated` item (`acts.ts`), which could leave `arm()`'s timer unarmed when `arm()` computes `due` from `all`. Updated `applySyncedAct` to trigger `followups.look()` for both `"promise"` and `"dated"` acts, with a regression test in `packages/backend/src/followups.test.ts`.
3. **Check `this.isActive` before claiming a notice (`packages/backend/src/followups.ts`, Medium):** stopping the worker while `announce()` awaited `summaries()` left `this.active === true`, claiming `notifiedAt` and then dropping delivery because `this.stopped === true`. Checked `!this.isActive` before `claimNotice()`, with a regression test in `packages/backend/src/followups.test.ts`.
4. **Deterministic steady-state test (`packages/backend/src/followups.test.ts`, Low):** replaced the 100 ms real sleep with fake timers draining any trailing 200 ms `emitCounts()` refresh deterministically.
5. **Cap fallback test verifies `nextDue()` result is used (`packages/backend/src/followups.test.ts`, Low):** gave the store an earlier wake (`+2 days`) than the mocked 1,000-row active list (`+4 days`) so ignoring `nextDue()` fails the test.
6. **Partial-index regression coverage (`packages/db/src/owed.test.ts`, Low):** added `EXPLAIN QUERY PLAN` assertions against the actual SQL queries executed by `activeFollowups`, `nextFollowupDue`, and `makeFollowupsDue`, verifying all use `INDEX followups_active`.
7. **Plan accuracy (`docs/plans/568-followups-look-trim.md`, Low):** noted that `db.get(...)` outside a transaction still triggers `db.onCommitted` listeners while eliminating `BEGIN IMMEDIATE`/`COMMIT` and `beforeCommit`/`afterCommit` hooks, and noted that the original path always awaited both helpers.
8. **Tracked plan & review record (`docs/plans/568-followups-look-trim.md`, Low):** committed the plan with this review section on the branch.

### Round 2

Codex (`gpt-6.3-astra`) verified all 8 Round 1 fixes (0 High findings) and identified 2 Medium regressions plus 1 pre-existing Medium shutdown window. All 3 were fixed with regression tests:

1. **Require a live summary before `claimNotice` (`packages/backend/src/followups.ts`, Medium):** if a thread merged while `active()` resolved, `announce()`'s `fresh` filter previously allowed `!t`, claiming `notifiedAt` on the surviving row and then dropping delivery because `shown` required `t`. Now `fresh` requires `!!t && !t.inTrash && !t.inSpam && !away.has(r.threadId) && this.host.inFeed(t.accountId)` before claiming, so the next look notifies on the merged thread. Added regression test in `packages/backend/src/followups.test.ts`.
2. **Queue `followups.look()` when a confirmed handoff creates a wait even if `done.handed === false` (`packages/backend/src/core.ts`, Medium):** when the original handed item changed before confirmation, `handoffConfirmed` still creates an `awaiting` row while returning `false`; if AI declined the message, no look ran to arm the timer. Added `else if (sending && handoffOfTarget(op.target_json))` to queue `followups.look()`, with a regression test in `packages/backend/src/hand-to.test.ts`.
3. **Move `accounts.list()` before `claimNotice` (`packages/backend/src/followups.ts`, Medium — pre-existing):** moved `await store.accounts.list()` before the `!this.isActive` check and `claimNotice()`, eliminating the remaining post-claim shutdown window. Added regression test in `packages/backend/src/followups.test.ts`.
