# 556. Chunked writes in Google and Outlook calendar sync

- **Status:** built 2026-12-25.
- **Builds on:** plan 475 (Google and Outlook calendars mirrored into `CalendarStore`).

## The request

> Trim what costs money or makes users wait.

## What was wasted

In `packages/backend/src/calendar/google-sync.ts` and `packages/backend/src/calendar/graph-sync.ts`, syncing calendar events entered `host.write(...)`, called `store.writeEvents(...)`, and yielded via `host.yieldTurn()` once per event or occurrence. Each `store.writeEvents(...)` is its own SQLite WAL transaction (`db.tx()`) on desktop and its own disk-persisting IndexedDB `readwrite` transaction on web.

On an initial sync, a 410/delta reset, or Outlook's periodic full 3-year `calendarView` refresh of non-default calendars (`VIEW_EVERY_MS`), 100–2,000 events executed 100–2,000 separate write transactions and `host.write` lock acquisitions — and even unchanged Outlook events entered `host.write` and yielded one by one. Meanwhile `packages/backend/src/calendar/feeds.ts` already batched writes through `store.writeEvents(saves, removed)`.

## Design

- **No store interface or schema changes.** Extract `seriesSaves(...)` from `writeSeries(...)` and add `commitChunk(...)` in `packages/backend/src/calendar/family.ts` so chunked sync and single-family callers build event saves and expanded instances through the exact same code path.
- **Bounded chunks inside `google-sync.ts` and `graph-sync.ts`.** Each page (and Google's post-page orphan `waiting` pass) converts raw events lazily inside each chunk and runs inside one `host.write(...)`, one `store.writeEvents(saves, removes)` (skipped altogether when `saves` and `removes` are both empty), and one `host.yieldTurn()` per chunk.
- **Slicer safety caps.** Each chunk caps items processed (`CHUNK_ITEMS = 40`), generated instances (`CHUNK_INSTANCES = 500`), and RRULE expansions (`CHUNK_RRULES = 3`, bounding sparse rules that spend full step budgets while emitting few instances). Before running an RRULE expansion when a chunk already has `>= CHUNK_INSTANCES / 2` (250) instances or `>= CHUNK_RRULES` expansions, or before adding a family with `>= CHUNK_ITEMS` overrides/deletes to a non-empty chunk, the chunk breaks early so expensive families commit in isolation.
- **Per-chunk family cache in `graph-sync.ts`.** Within a single `host.write` chunk, `eventsByUid` results are cached per `uid` so updating up to 40 occurrences of a large stored series decodes the series once instead of 40 times. Any mutating collision on that `uid` breaks the chunk and discards the cache on commit.
- **Collision safety, delete-before-save ordering, and failure isolation.** `CalendarStore.writeEvents` always runs all deletes before all saves. Before consuming an item in a chunk:
  - In `google-sync.ts` (main pass and orphan pass), any item touching a `uid` or `remoteId` (including every stored member of a resolved family) already touched in the current chunk breaks the chunk so prior writes commit first.
  - In `graph-sync.ts`, distinct occurrences of the same recurring series (when no stored `rrule` master exists) share `uid` (`seriesMasterId`) but have distinct `(uid, recurrenceId)` and `remoteId` values, so they batch together cleanly. Any drop touching a pending `uid` or row `id`, any write colliding on `(uid, recurrenceId)` or a touched `id`, any write when a stored `rrule` master exists for that `uid`, any non-occurrence (master/single) write for a touched `uid`, or any rekeying (`before.uid !== e.uid || before.recurrenceId !== targetRecId`) breaks the chunk early and commits first. Rekeying includes the source row in the `held(...)` check and drops the old slot when moving within the same `uid`.
  - In `commitChunk(...)`, if a multi-op `store.writeEvents` call throws a deterministic validation (`RpcError`) or uniqueness-constraint error, each op in the chunk is replayed individually in order so valid preceding ops commit and the offending op throws (preserving the old cursor, matching unbatched sync). Transient storage failures are not replayed and remain atomic.
- **Unchanged items, holds, and cancellation.** Unchanged Graph events (`before.etag === e.etag`) still update `seen` and emit zero `store.writeEvents` calls. `host.held(...)` skips held items and sets `skipped = true` without dropping non-held neighbors in the same chunk. `host.live()` is checked before each chunk, during the chunk, before `store.writeEvents`, and inside the final sweep/cursor `host.write` callback; when it turns `false`, nothing more is written and the sync cursor (`syncToken` / `deltaLink` / `readAt`) is not advanced.

## Before and after

Synthetic fixtures on SQLite (`Backend` with `await backend.ready` before counting commits, `CHUNK_ITEMS = 40`, `CHUNK_INSTANCES = 500`):

| Scenario | Metric | Before | After |
| --- | --- | ---: | ---: |
| (a) Google initial sync (120 single events) | `store.writeEvents` calls | 120 | 3 |
| | `host.write` calls | 121 | 4 |
| | SQLite transactions (`BEGIN`/`COMMIT`) | 121 | 4 |
| | `host.yieldTurn` calls | 120 | 3 |
| (b) Graph initial sync (120 occurrences, 4 series × 30) | `store.writeEvents` calls | 120 | 3 |
| | `host.write` calls | 121 | 4 |
| | SQLite transactions (`BEGIN`/`COMMIT`) | 121 | 4 |
| | `host.yieldTurn` calls | 120 | 3 |
| (c) Graph non-default view poll (120 unchanged occurrences) | `store.writeEvents` calls | 0 | 0 |
| | `host.write` calls | 121 | 4 |
| | SQLite transactions (`BEGIN`/`COMMIT`) | 1 | 1 |
| | `host.yieldTurn` calls | 120 | 3 |

To reproduce the "After" counts, run `pnpm exec vitest run --project unit --maxWorkers=3 packages/backend/src/calendar/google-sync.test.ts packages/backend/src/calendar/graph-sync.test.ts` (the `plan 556` tests assert every column above). Reverting `google-sync.ts` and `graph-sync.ts` reproduces the "Before" counts.

## Tests

- `packages/backend/src/calendar/google-sync.test.ts` (`plan 556`):
  - 120-event initial sync batches into 3 `store.writeEvents` calls, 4 `host.write` calls, 4 SQLite transactions, and 3 `host.yieldTurn` calls.
  - Same-UID collisions within a page (cancel + recreate, create + cancel, duplicate master, master + moved/cancelled exceptions) match unbatched state.
  - Large recurring series (`RRULE:FREQ=DAILY;COUNT=600`) flush early when `CHUNK_INSTANCES` is reached.
  - `host.held(...)` skips held items without dropping non-held neighbors in the same chunk and keeps `syncToken` unadvanced; `host.live() === false` mid-page stops cleanly without advancing `syncToken`.
- `packages/backend/src/calendar/graph-sync.test.ts` (`plan 556`):
  - 120-occurrence initial sync (4 series × 30 occurrences) batches into 3 `store.writeEvents` calls, 4 `host.write` calls, 4 SQLite transactions, and 3 `host.yieldTurn` calls.
  - 120 unchanged occurrences in a periodic non-default `calendarView` poll execute 0 `store.writeEvents` calls, 4 `host.write` calls, 1 SQLite transaction, and 3 `host.yieldTurn` calls while preserving all 120 rows across the sweep.
  - Same-UID / same-slot collisions (including a stored `rrule` master, duplicate `(uid, recurrenceId)` with distinct Graph IDs, and `@removed` + recreate in the same page) produce identical rows and instances to unbatched sync.
  - Re-expanding a large stored recurring master (`FREQ=DAILY;COUNT=600`) flushes early when `CHUNK_INSTANCES` is reached.
  - `host.held(...)` skips held occurrences without dropping neighbors in the same chunk and keeps `deltaLink` unadvanced; `host.live() === false` mid-page stops cleanly without advancing `deltaLink`.

## Left out

- Changing `CalendarStore` / `CalendarRows` interfaces to add bulk reads (`eventsByUids`, `eventsByRemotes`): existing indexed SQLite prepared statements and in-memory IndexedDB lookups are already fast and don't justify store contract churn.
- Multi-row `cal_instances` `INSERT` statements: variable placeholder counts would thrash `Db`'s prepared-statement LRU cache.
- Batching calendar-list writes (`syncCalendarList`, `syncGraphCalendars`): calendar lists are small and change rarely.

## Revisions after the Codex review

- **Slicer bounds for RRULEs and large families:** Added `CHUNK_RRULES = 3` per chunk, pre-expansion break when `instancesInChunk >= CHUNK_INSTANCES / 2`, isolation of large-exception families and large family deletes (`itemsInChunk += Math.max(1, family.length)`), and lazy per-chunk `eventFromGoogle` / `eventFromGraph` conversion instead of whole-page eager conversion.
- **Graph per-chunk `familyCache`:** Cached `eventsByUid` within each `host.write` chunk so updating 40 occurrences of a large stored series decodes the series once instead of 40 times, and bounded newly decoded family rows per chunk (`CHUNK_DECODED_ROWS = 1000`) so updates spread across many distinct large series still yield within the slicer budget.
- **Recurring-to-single transitions and recurring family deletes:** Counted stored recurring masters (`hadRrule`) against `CHUNK_RRULES = 3` and added `dropped.length` to `itemsInChunk` (isolating large override drops) so replacing or deleting many stored recurring series cannot bulk-delete tens of thousands of `cal_instances` in one turn.
- **Indirect child remote-ID collision & orphan remote-ID guard:** Google's `delete` branch now checks every resolved family member's `remoteId` against `touchedRemotes`, and the orphan `waiting` pass tracks `touchedRemotes` identically to the main pass.
- **Deterministic batch failure isolation (`commitChunk`):** When a multi-op `store.writeEvents` fails with `RpcError` or a uniqueness constraint error (e.g., an oversized event body exceeding `detailBytes`), each op replays individually in order so valid preceding ops commit and the offending op throws without advancing the cursor; transient storage failures remain atomic.
- **Final sweep liveness & Graph rekey guards:** Rechecked `host.live()` inside the final sweep/cursor `host.write` callback (and before each write), included `before` in Graph's `held(...)` check on UID rekey, and dropped the old row when a Graph remote ID changes recurrence slot within the same UID.
- **Pre-existing `origin/main` findings left out of this perf PR:** Codex also noted seven pre-existing sync-semantics issues on `origin/main` (full-read master expansion around stale swept exceptions in `google-sync.ts`, held family exceptions arriving on another page not added to `seen`, pending deletes of individual Google exceptions not checked by remote ID, `waiting` not cleared on 410, `Resume` dropping `skipped` across 100-page Graph continuations, cancelled/invalid Google master consuming `exceptions`, and invalid later Graph representation leaving an earlier page's ID in `seen`). Those are unrelated to chunked writes and left for a dedicated correctness follow-up.
