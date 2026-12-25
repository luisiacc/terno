# 558. Quiet dated readings skip Today cascades on non-waiting mail

- **Status:** built 2026-12-25.
- **Builds on:** plan 210 (iteration 2: `dated_nothing_asked` takes a waiting conversation out of Needs you), plan 249 (`verdictsChanged`), plan 273 (`looked`).

## The request

> Trim what costs money or makes users wait.

## What was wasted

In `DatedWorker.consider` (`packages/backend/src/dated.ts`), every finished reading that found nothing asked (`readNothingAsked(write)` — the common case during scans and live mail) called `this.host.changed()` -> `TodayService.changed()`.

`TodayService.changed()` incremented `datedGeneration` (invalidating `datedCache` and `wantedCache`), incremented `revision` (invalidating People's grouping), broadcast `"todayChanged"` to all renderers, called `countsChanged()`, and re-armed `armClock()` — even when the thread was not waiting in the Inbox (`waiting_since` NULL, archived out of Inbox, or past `waitingCutoff(now)`), so What matters had not changed at all.

Even for a waiting Inbox conversation, within Today's projection `dated_nothing_asked` is only read by `needsRows` (`waitingPage` / `waitingAmong`); neither `datedCache`, `wantedCache`, nor `armClock()` reads `dated_nothing_asked`. (Route repairs in `packages/db/src/routes.ts` and `packages/idb/src/routes.ts` also read `dated_nothing_asked`, independently of `todayChanged`.)

## Design

- Keep `DatedFinishOutcome` and the store contract (`packages/store`, `packages/db`, `packages/idb`) unchanged.
- In `TodayService` (`packages/backend/src/today.ts`), add `waitingChanged()` beside `changed()` (mirroring `verdictsChanged()` and `remindersChanged()`): it increments `revision`, emits `"todayChanged"`, and calls `countsChanged()`, without bumping `datedGeneration` or re-arming `armClock()`.
- On `DatedHost` (`packages/backend/src/dated.ts`, wired in `packages/backend/src/core.ts`), add optional `waitingChanged?(): void`.
- In `DatedWorker.consider()`, after `outcome === "written"`:
  - If any dated item, settlement, move, promise move, or replacement was written (`itemsChanged`), call `this.host.changed()` as before.
  - Otherwise, only when `fromScan || readNothingAsked(write)` (live marks are newly inserted messages and have no prior `dated_nothing_asked` row to delete), check `affectsWaiting(src.threadId, now)` via `store.threads.summaries([threadId])`: notify `waitingChanged` (falling back to `changed` when absent) only when `t?.inInbox && t.waitingSince != null && t.waitingSince >= waitingCutoff(now)` (strictly a superset of `needsRows`'s predicate in both SQLite and IndexedDB, covering both new `dated_nothing_asked` writes and scan re-reads that delete a prior row).
  - If `store.threads.summaries` throws after a committed write, `affectsWaiting` returns `true` so Today is notified rather than failing a consumed mark or missing a Needs you update.
- `this.host.looked?.(mark.messageId)` (plan 273) continues to run unconditionally in `walk()`.

## Before and after

20 non-waiting "nothing asked" emails + 2 waiting Inbox "nothing asked" emails processed by `DatedWorker` + `TodayService` on a real `SqlMailStore` (warm `datedCache`, `today.start()` active, 4 s clock spacing so all 22 drain in one pass):

| Metric | Before | After |
| --- | --- | --- |
| `todayChanged` broadcasts | 22 | 2 |
| `countsChanged` calls | 22 | 2 |
| `datedGeneration` invalidations | 22 | 0 |
| `armClock` calls | 22 | 0 |
| Total SQL statements (`Db.all`/`get`/`run`/`exec`) | 2,023 | 1,737 |

Reproduce: run `PRINT_558=1 pnpm exec vitest run --project unit --maxWorkers=1 packages/backend/src/dated.test.ts -t "reproducible SQL measurement"` (reverting `packages/backend/src/dated.ts`, `packages/backend/src/today.ts`, and `packages/backend/src/core.ts` gives the Before row).

## Tests (`packages/backend/src/dated.test.ts`, "plan 558")

- 20 non-waiting quiet readings + 1 archived waiting + 1 past-`waitingCutoff` waiting fire 0 `todayChanged`/`countsChanged`/`armClock` calls, leave `datedGeneration` and `revision` intact, still record `dated_nothing_asked`, and still invoke `attention.readerLooked`.
- 20 non-waiting + 2 waiting Inbox quiet readings (instrumented SQL harness) trigger exactly 2 `todayChanged`/`countsChanged` calls, 0 `datedGeneration` invalidations, and 0 `armClock` calls, removing both waiting threads from Needs you.
- Quiet readings on waiting Inbox threads (including at `waitingSince === waitingCutoff(now)`) fire `todayChanged`/`countsChanged`, remove the threads from Needs you, and leave both `datedCache` (`dated.active`) and `wantedCache` (`wanted.active` with a show rule) warm across subsequent `today.list` and `counts.get` reads.
- Truncated live reading (`!readWhole`, `fromScan === false`) on a waiting Inbox thread fires 0 `todayChanged`/`countsChanged` cascades and skips `threads.summaries`.
- Re-reading a waiting Inbox thread where a prior `dated_nothing_asked` row is deleted (scan finds a past-due request: `rows = []`, `asked = true`) fires `todayChanged` so the thread returns to Needs you.
- A dated item or settlement on a non-waiting thread still fires full `today.changed()` (bumping `datedGeneration` and re-arming `armClock`).
- If `store.threads.summaries` rejects after `finish`, `DatedWorker` finishes cleanly and falls back to notifying Today.
- Updated the existing plan 210 test fixture (`dated.test.ts`) to set `waiting_since` before `await read()`, matching the waiting-conversation behavior it asserts.

## Left out

- Changing `DatedFinishOutcome` or adding a narrow waiting-state store command: `store.threads.summaries([threadId])` keeps `packages/store`, `packages/db`, and `packages/idb` untouched, trading a per-thread summary lookup (including spam-message check and category aggregation on SQLite, or thread message materialization on IDB) to avoid store-contract churn across both engines.
- Narrowing further by checking `needsYou` / `waiting_acts` / muted senders in `DatedWorker`: waiting Inbox threads are rare relative to all mail, and keeping `affectsWaiting` a strict superset of `needsRows` prevents drift between stores and the worker.

## Revisions after the Codex code review

- Gated the itemless waiting lookup with `fromScan || readNothingAsked(write)` so truncated or rejected live readings (`fromScan === false`, no prior `dated_nothing_asked` row) skip both `threads.summaries` and Today refreshes; added a regression test.
- Moved `dated.active()` assertions after `today.list` and `counts.get`, and added a show rule + `wanted.active()` assertion to verify both `datedCache` and `wantedCache` stay warm.
- Replaced fixed 250 ms sleeps in the new tests with `changed`-event synchronization and `await backend.dated.settled()`.
- Qualified the `dated_nothing_asked` reader note in this plan to mention route repairs (`packages/db/src/routes.ts`, `packages/idb/src/routes.ts`) and moved SQL statement instrumentation directly into the reproducible `dated.test.ts` measurement test.
- Kept `store.threads.summaries([threadId])` (Finding 1) intentionally to uphold the zero store-contract change constraint, documented under Left out.
