# 564. Calendar alert scheduling without per-event N+1 reads

- **Status:** built 2026-12-25.
- **Builds on:** plan 475 (`CalendarService.alertMoments`, `CalendarService.wantsBackground`, `CalendarStore`) and plan 560 (batched `CalendarRows.rangeBatch` and byte-level `BLOB` `instr` projection).

## The request

> Trim what costs money or makes users wait.

## What was wasted

In `packages/backend/src/calendar/service.ts`, both reminder scans:
- `alertMoments()` (49-day range `[from, until + 28d]`, called on startup, every calendar change/sync, wake/focus, alert timer, and mobile hand-off), and
- `wantsBackground()` (29-day range `[now, now + 1d + 28d]`, called every ~15 minutes per connected provider account)

called `store.calendar.range(...)` and then looped over the returned hits calling `await store.calendar.event(h.eventId)` once per distinct `eventId`. Every lookup executed a separate SQLite `SELECT` reading all 24 columns of `cal_events` (including up to 64 KB of `detail_json`) and running `JSON.parse` on `start_json`, `end_json`, and `detail_json` — solely to pass the event to `reminderLeads()`, which reads only `allDay`, `detail.alerts`, `detail.demoSample`, and `detail.protection`.

## Design

Extend `CalendarStore.range`, `rangeRows`, and `CalendarRows.rangeBatch` with an optional 4th argument `options?: RangeOptions` (`{ alerts?: boolean }`) — zero new store methods and zero extra database queries:

- **Shared normalization (`packages/store/src/calendar.ts`).** Export `calendarAlerts(value)` (matching `service.ts`'s `alertsOf` filter: non-negative integer minute leads) and `RangeOptions`. In `rangeRows`, when `options?.alerts === true`, parse `detail_json` at most once per distinct `event_id` via `safeJson` and populate `alerts?: readonly number[]` and `demoSample?: boolean` (only when truthy) alongside `protection` on `RangeHit`. When `options?.alerts` is omitted or false, `RangeHit` omits both keys and behaves identically to plan 560.
- **SQLite fast path (`packages/db/src/calendar.ts`).** Keep the UI query `RANGE_EVENTS_SQL` completely untouched so normal calendar renders never copy `alerts` or `demoSample` payloads. Add a second prepared query `RANGE_EVENTS_ALERTS_SQL` used only when `options?.alerts` is true, extending the byte-level `BLOB` `instr` check to `"alerts":` (`X'22616c65727473223a'`) and `"demoSample":` (`X'2264656d6f53616d706c65223a'`) for non-declined events (`e.my_answer IS NOT 'declined'`) alongside `"protection":` (`X'2270726f74656374696f6e223a'`). Declined events with alerts transfer 0 `detail_json` bytes. No SQLite JSON parsing is used, so malformed `detail_json`, >1,000-depth JSON, and NUL-containing keys match JS `safeJson` identically and never throw.
- **IndexedDB & sync wrapper parity.** IndexedDB (`packages/idb/src/calendar.ts`) uses `rangeRows`'s fallback path and gets identical `alerts`/`demoSample`/`protection` decoding (including skipping alert/demoSample projection for declined events) automatically. `CalendarSync.track()` (`packages/backend/src/sync/kinds/calendar.ts`) forwards `options` through `range()`.
- **Backend reminder scans (`packages/backend/src/calendar/service.ts`).** Update `reminderLeads` to accept `Pick<RangeHit, "allDay" | "alerts" | "demoSample" | "protection">` and reuse `calendarAlerts` across `service.ts`. Both `alertMoments()` and `wantsBackground()` pass `{ alerts: true }` to `range()`, cache `reminderLeads(h)` per distinct `eventId` for dense recurring series, and make zero `store.calendar.event()` calls. `wantsBackground()` checks `[now, until)` (next 24h) before `[until, until + 28d)` so imminent reminders exit early without copying payloads for the remaining 28 lead days. `CalendarService.range()` continues to call `this.cal.range()` without `{ alerts: true }` and explicitly constructs `CalendarInstance`, so `alerts` and `demoSample` never leak over RPC.

## Before and after

Synthetic fixture (`packages/backend/src/calendar/service.test.ts`): 1 visible Google mirror calendar with 100 distinct non-recurring events placed in `[NOW + 2d, NOW + 27d)` (inside both `wantsBackground`'s 29-day window and `alertMoments`'s 49-day window), each carrying a 10,000-byte `notes` payload in `detail_json`: 20 with `alerts: [15]`, 1 with `demoSample: true` + `alerts: [10]`, 1 with departure `protection`, and 78 notes-only events.

| Caller | Metric | Before (`origin/main`) | After (plan 564) |
| --- | --- | ---: | ---: |
| `alertMoments()` (49-day range) | `store.calendar.event` calls | 100 | 0 |
| | Total SQL statements | 105 | 5 |
| | `detail_json` bytes from SQLite | 1,011,662 | 220,645 |
| `wantsBackground()` (29-day cold scan, no qualifying alert) | `store.calendar.event` calls | 100 | 0 |
| | Total SQL statements | 105 | 7 |
| | `detail_json` bytes from SQLite | 1,011,662 | 220,645 |
| `wantsBackground()` (imminent alert at `NOW + 2h` + 100 later events) | `store.calendar.event` calls | 1 | 0 |
| | Total SQL statements (warm outbox) | 5 | 4 |
| | `detail_json` bytes from SQLite | 20,107 | 10,026 |
| Declined-only calendar (20 declined events with alerts + 10 KB notes) | `detail_json` bytes from SQLite (`alertMoments` / `wantsBackground`) | 0 / 0 | 0 / 0 |

To reproduce the "After" counts, run:
`pnpm exec vitest run --project unit --maxWorkers=3 -t "avoid per-event" packages/backend/src/calendar/service.test.ts`

## Tests

- `packages/db/src/calendar.test.ts` (`--project unit` and `--project db-wasm`): verifies `{ alerts: true }` transfers `detail_json` only for non-declined events with `alerts`/`demoSample` and any event with `protection` (once per recurring series), leaves normal UI `range()` (both `undefined` and explicit `{ alerts: false }`) untouched, probes `cal_events` via `INTEGER PRIMARY KEY` before and after `ANALYZE`, and matches the fallback path in values and keys across custom/invalid/empty alerts, truthy non-boolean `demoSample`-only rows, `demoSample: false`, declined events, malformed JSON, >1,000-depth JSON, and NUL-containing keys.
- `packages/store/src/conformance/calendar.ts` (SQLite + IndexedDB): verifies `range(..., { alerts: true })` returns normalized `alerts`, `demoSample`, and `protection` (and skips alert/demoSample on declined events), and default `range()` omits `alerts` and `demoSample`.
- `packages/backend/src/calendar/service.test.ts`: verifies `alertMoments()` and `wantsBackground()` make 0 `store.calendar.event` calls (5 / 7 SQL statements total, 220,645 `detail_json` bytes on the 100-event cold scan; 4 SQL statements with cached outbox and 10,026 bytes on imminent early exit; 0 bytes on declined-only calendars), verifies `CalendarService.range()` RPC does not leak `alerts` or `demoSample`, and verifies independent `wantsBackground` and `alertMoments` parity across suppressed-only, 28-day max-lead boundary (`40,320` vs `40,321` min), departure-only, custom, muted, default, all-day, `demoSample` true/false, declined, and malformed `detail_json` events.

## Left out

- No schema changes, migrations, or new store methods.
- Events saved via `CalendarService.save` or feeds with `alerts: []` still carry `"alerts":[]` in `detail_json`; omitting empty `alerts` on write is left out to keep the change minimal.
- Conditional parity edge cases that cannot be created through normal Terno writes (`saveEventRows` uses compact `JSON.stringify`, validates `eventTimeOf` on every write, and keeps `cal_events.all_day` and `cal_instances.all_day` aligned): non-canonical whitespace/escaped keys like `{"alerts" :[15]}` or `{"\u0061lerts":[15]}`, mismatched event/instance `all_day`, and manually corrupted `start_json`/`end_json`.

## Revisions after the Codex review

- **Staged 24h-first window in `wantsBackground()` (Finding 1):** Codex measured that reading the full 29-day range up front regressed early-exit when an imminent alert qualified first (copying up to 1,002,600 B instead of 10,026 B when all 100 events had alerts). `wantsBackground()` now checks `[now, until)` first and falls back to `[until, until + ALERT_LEAD_MAX_MS)` only when nothing in the next 24h qualifies, preserving early-exit (10,026 B / 4 SQL statements with cached outbox) while keeping cold scans at 7 statements / 220,645 B. Added an imminent early-exit regression test.
- **Skip alert/demoSample projection for declined events (Finding 2):** Codex showed 100 declined events with alerts transferred 1,002,600 B after vs 0 B before. Updated `RANGE_EVENTS_ALERTS_SQL`, `rangeRows`'s `decode`, and the fallback `needsDetail` guard to skip `alerts`/`demoSample` projection when `my_answer = 'declined'` while preserving `protection`. Added regression tests in `packages/db/src/calendar.test.ts`, conformance, and `packages/backend/src/calendar/service.test.ts`.
- **Restore per-event `reminderLeads` cache (Finding 3):** Restored `Map<number, number[]>` lead caching in `alertMoments()` and `wantsBackground()` so dense recurring series do not re-filter leads on every occurrence.
- **Strengthened parity and marker tests (Findings 7–8):** Split `service.test.ts` parity into independent stages (suppressed-only, `40,320` vs `40,321` min max-lead boundary at `NOW + 28d + 2h`, departure-only, and full `alertMoments`), added a truthy non-boolean `demoSample`-only row in `calendar.test.ts` and conformance, and added explicit `{ alerts: false }` byte-count assertions in `calendar.test.ts`.
- **Skipped rare non-canonical/corrupt-DB edge cases (Findings 4–6):** Documented in "Left out" above (non-canonical JSON spacing/escapes, mismatched `all_day` between event and instance rows, and corrupt `start_json`/`end_json`), none of which can be written by `saveEventRows`.
