# 560. Calendar range SQL batching and column projection

- **Status:** built 2026-12-25.
- **Builds on:** plan 475 (`CalendarStore`, `cal_events`, `cal_instances`) and plan 267 (descriptive values validated in the store, not schema `CHECK` constraints).

## The request

> Trim what costs money or makes users wait.

## What was wasted

In `packages/store/src/calendar.ts` (`rangeRows`), every `calendar.range(fromMs, toMs, calendarIds)` read ran `rows.instancesIn(fromMs, toMs)` (2 SQLite queries across all calendars without filtering `calendar_id`), then looped over matching instances and called `rows.event(i.event_id)` once per distinct `event_id` (`2 + N` SQLite queries, or `3 + N` when reading default visible calendars).

Each `rows.event(id)` fetched all 24 columns of `cal_events` — including up to 64 KB of `detail_json` (notes, attendees, conferencing details, unmodelled provider fields) — even though `RangeHit` uses only 7 event columns (`title`, `location`, `status`, `my_answer`, `busy`, `rrule`, `recurrence_id`) plus `protection` from `detail_json` (absent on almost all events). When zero calendars were visible (or `calendarIds` was `[]`), `rangeRows` still executed both `instancesIn` queries.

## Design

- **Optional SQLite fast path on `CalendarRows`.** Add `RangeEventRow`, `RangeBatch`, and an optional `rangeBatch?(fromMs: number, toMs: number, calendarIds: readonly number[]): RangeBatch` method on `CalendarRows` in `packages/store/src/calendar.ts`. Implement it only in `packages/db/src/calendar.ts`; omit it in `packages/idb/src/calendar.ts` so IndexedDB keeps its in-memory `Map.get` path unchanged.
- **All domain logic stays in `rangeRows`.** Range validation, default visible calendar resolution, empty-set short-circuit (`if (shown.size === 0) return []`), exact half-open overlap guard, `known(EVENT_STATUSES, ...)`, `cancelled` exclusion, `known(EVENT_ANSWERS, ...)`, `calendarProtection(safeJson(...).protection)`, recurrence flag, and final sort remain in shared helpers inside `packages/store/src/calendar.ts`. Each distinct event is decoded once into an `EventView` (improving the fallback path for recurring series too), and absent or invalid `protection` values are omitted cleanly on both paths.
- **Two bounded partial-index instance arms + one batched distinct-event PK lookup.** In `packages/db/src/calendar.ts`, `rangeBatch` runs:
  1. Short arm (`cal_instances_short`): `WHERE long = 0 AND start_ms >= ? AND start_ms < ? AND (end_ms > ? OR (end_ms = start_ms AND start_ms >= ?)) AND calendar_id IN (SELECT value FROM json_each(?))`
  2. Long arm (`cal_instances_long`): `WHERE long = 1 AND end_ms > ? AND start_ms < ? AND calendar_id IN (SELECT value FROM json_each(?))`
  3. If any instances match, one batched event lookup for the deduplicated `event_id` set:
     `SELECT e.id, e.title, e.location, e.status, e.my_answer, e.busy, e.rrule, e.recurrence_id, CASE WHEN instr(CAST(e.detail_json AS BLOB), X'2270726f74656374696f6e223a') > 0 THEN e.detail_json END AS protection_json FROM json_each(?) j CROSS JOIN cal_events e ON e.id = j.value WHERE e.status IS NOT 'cancelled'`
  Fetching events once per distinct `event_id` avoids re-scanning or re-transferring event payloads for every occurrence of a recurring series. `EXPLAIN QUERY PLAN` verifies before and after `ANALYZE` that the short arm bounds both `start_ms` edges on `cal_instances_short`, the long arm bounds `end_ms` on `cal_instances_long`, and the event batch probes `cal_events` by `INTEGER PRIMARY KEY`.
- **Safe byte-level `detail_json` projection.** `X'2270726f74656374696f6e223a'` is the ASCII UTF-8 bytes of `"protection":` (ASCII bytes never occur inside multibyte UTF-8 sequences). Casting `e.detail_json` to `BLOB` uses SQLite's byte-level `memchr`/`memcmp` path instead of UTF-8 codepoint counting or SQLite JSON parsing: it returns `NULL` for untouched events (0 bytes transferred across SQLite→JS), never throws on malformed JSON, avoids JSON parser cost on large structured attendee lists, and delegates JSON parsing to JS `safeJson` + `calendarProtection` for 100% parity with the fallback path (including >1,000-depth JSON and keys containing `\u0000`).

## Before and after

### Counts (synthetic fixtures in `packages/db/src/calendar.test.ts`)

Fixture A: 1 visible calendar with 150 distinct non-recurring events across 30 days (each carrying a 10,000-byte `notes` payload in `detail_json`; 1 event also carries a valid `protection` object) plus 1 hidden calendar event in the same window.
Fixture B: 1 daily recurring series with 30 occurrences and a 20,000-byte `notes` payload plus `protection`.

| Scenario | Metric | Before | After |
| --- | --- | ---: | ---: |
| 150 distinct events, explicit `[cal.id]` | SQL statements | 152 | 3 |
| | `detail_json` / `protection_json` bytes from SQLite | 1,501,870 | 10,082 |
| 150 distinct events, default visible calendars (`undefined`) | SQL statements | 153 | 4 |
| | `detail_json` / `protection_json` bytes from SQLite | 1,501,870 | 10,082 |
| Empty date range, explicit `[cal.id]` | SQL statements | 2 | 2 |
| 30-occurrence protected recurring series (20 KB notes) | SQL statements | 3 | 3 |
| | `detail_json` / `protection_json` bytes from SQLite | 20,082 | 20,082 (fetched once, not 30×) |
| Empty explicit `calendarIds` (`[]`) | SQL statements | 2 | 0 |
| All calendars hidden (`undefined`) | SQL statements | 3 | 1 |

To reproduce the "After" counts, run `pnpm exec vitest run --project unit --maxWorkers=3 packages/db/src/calendar.test.ts` (the first test asserts every number above).

### Elapsed time (median ms, in-memory SQLite, apples-to-apples full `rangeRows`)

| Workload | Driver | Before (`origin/main`) | After (`rangeBatch`) |
| --- | --- | ---: | ---: |
| 150 singles, 10 KB notes (1 protected) | `node:sqlite` | 1.08 ms | 0.94 ms |
| 150 singles, 20 KB notes (1 protected) | `node:sqlite` | 1.47 ms | 1.43 ms |
| 150 singles, 10 KB notes (1 protected) | `wasm-memory` | 3.30 ms | 2.75 ms |
| 60k-instance month (`seedCalendarLoad`, standard) | `node:sqlite` | 6.90 ms | 3.97 ms |
| 60k-instance month (40 daily series × 20 KB notes, unprotected) | `node:sqlite` | 8.05 ms | 4.28 ms |
| 60k-instance month (40 daily series × 20 KB notes, protected) | `node:sqlite` | 20.97 ms | 4.67 ms |
| 60k-instance month (575 singles × 450 attendees, ~43 KB structured JSON) | `node:sqlite` | 26.11 ms | 22.92 ms |

Note: on `wasm-memory` with 150 single events each carrying a 20 KB `detail_json` payload, `CAST(... AS BLOB)` inside WASM adds a buffer copy (~3.92 ms vs ~3.08 ms on `origin/main`); on standard 10 KB payloads and all `node:sqlite` workloads (including recurring series and large structured attendee lists), `rangeBatch` is faster.

## Tests

- `packages/db/src/calendar.test.ts` (runs under both `--project unit` on `node:sqlite` and `--project db-wasm` on SQLite-WASM):
  - Asserts exact statement counts (3 / 4 / 2 / 0 / 1) and exact `detail_json` bytes transferred (10,082 B for 150 events with 1 protected; 20,082 B once for a 30-occurrence 20 KB protected recurring series).
  - Asserts `EXPLAIN QUERY PLAN` bounds both `start_ms` edges on `cal_instances_short`, bounds `end_ms` on `cal_instances_long`, and probes `cal_events` via `INTEGER PRIMARY KEY`, both before and after `ANALYZE`.
  - Asserts exact parity (values and object keys) between `rangeBatch` and the fallback `instancesIn` + `event` path across zero-length boundary instances, 24h short vs long instances, cancelled events, unknown `status`/`my_answer` (plan 267), malformed JSON, >1,000-depth nested JSON, NUL-containing keys (`"protection\u0000x"`), UTF-8 multibyte text, stringified/invalid `protection` shapes (`Object.hasOwn` checked explicitly), recurring masters/overrides, duplicate/hidden `calendarIds`, and reversed-input sort tie-breakers (`eventId`, `occurrenceKey`).
- `packages/db/src/calendar.perf.test.ts`:
  - Extended the 60k-instance SQLite perf gate to also verify 20 KB unprotected series, 20 KB protected series, and 200-attendee structured single events stay within budget.
- `packages/store/src/conformance/calendar.ts`:
  - Added conformance coverage across SQLite and IndexedDB for zero-length boundary instances, `protection`, cancelled events, empty `calendarIds`, and all-hidden calendars.

## Left out

- No IndexedDB changes: `packages/idb/src/calendar.ts` reads from an in-memory map (`Map.get`) with no serialization boundary.
- No schema or index changes (`cal_instances_short` and `cal_instances_long` already bound both arms).

## Revisions after the Codex review

- **Round 1 — Batched distinct-event read instead of per-occurrence `JOIN` + UTF-8 `instr()`:** Codex measured that joining per occurrence with SQL `instr()` re-scanned and re-transferred `detail_json` once per occurrence on recurring series (regressing the 60k-instance month with 20 KB notes on 40 daily series from 7.5 ms / 20.3 ms to 26.3 ms / 44.8 ms, and regressing 150 singles from 0.96 ms to 1.25 ms). Switched to two filtered partial-index instance reads plus one batched `json_each` PK lookup per distinct `event_id`, tightened `EXPLAIN QUERY PLAN` bounds (both lower and upper `start_ms` on `cal_instances_short`, `end_ms` on `cal_instances_long`, PK lookup on `cal_events`), added explicit `Object.hasOwn` protection assertions, and added a reversed-input tie-breaker sort test.
- **Round 2 — Byte-level `BLOB` `instr()` instead of `json_valid()` + `-> '$.protection'`:** Codex found that SQLite JSON parsing regressed 575 visible singles with 450 attendees (~43 KB structured JSON each) from 20.9 ms to 28.1 ms, and diverged from JS `JSON.parse` on >1,000-depth nested arrays and NUL-containing keys (`"protection\u0000x"`). Switching the projection to `instr(CAST(e.detail_json AS BLOB), X'2270726f74656374696f6e223a') > 0` eliminated both JSON-parser discrepancies, cut the 450-attendee structured workload to 22.9 ms (faster than `origin/main`'s 26.1 ms), and kept 99.3% `detail_json` byte reduction (10,082 B vs 1,501,870 B). Added regression tests for >1,000-depth JSON, `"protection\u0000x"`, and structured attendee lists in `calendar.perf.test.ts`, and corrected the exact byte count figures in the plan and test comments.
