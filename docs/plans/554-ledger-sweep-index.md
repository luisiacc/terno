# 554. Bound ledger sweep deletes with `created_at` on `ai_ledger_open`

- **Status:** built 2026-12-25.
- **Builds on:** plan 298 (Pro server) and plan 305 (AI usage dashboard).

## The request (verbatim)

> Trim what costs money or makes users wait.

## What was wasted

In `apps/cloud/src/relay/ledger.ts`, `sweep()` runs via `waitUntil` after each answered AI request and inline in `reserve()` before guard/stale-attempt refusals. Its third statement deletes finished ledger rows older than `LEDGER_KEEP_MS` (24 hours):

```sql
DELETE FROM ai_ledger
WHERE account_id = ?1
  AND state IN ('settled', 'released')
  AND COALESCE(settled_at, created_at) < ?2
```

`ai_ledger` already has `CREATE INDEX ai_ledger_open ON ai_ledger(account_id, state, created_at)` (`apps/cloud/migrations/0001_pro.sql`), and the two `UPDATE` statements in `sweep()` already bind `created_at < ?2`. Because the `DELETE` wrapped `settled_at` and `created_at` in `COALESCE(...)` without an explicit `created_at < ?2` predicate, SQLite planned only `SEARCH ai_ledger USING INDEX ai_ledger_open (account_id=? AND state=?)` and scanned every `settled` and `released` row for that account from the last 24 hours on every sweep — even when zero rows were due to delete.

## Design

Add `AND created_at < ?2` to `sweep()`'s `DELETE` while keeping `AND COALESCE(settled_at, created_at) < ?2`:

```sql
DELETE FROM ai_ledger
WHERE account_id = ?1
  AND state IN ('settled', 'released')
  AND created_at < ?2
  AND COALESCE(settled_at, created_at) < ?2
```

- **No migration.** `ai_ledger_open(account_id, state, created_at)` already exists in `0001_pro.sql`. SQLite uses multi-index-seek on `state IN ('settled', 'released')` followed by the `created_at < ?` range bound.
- **Safety across every writer in `apps/cloud`.** Every path in `apps/cloud/src/relay/ledger.ts` normally writes `settled_at >= created_at` (or `NULL`):
  - `reserve()` inserts `created_at = r.now` and `settled_at = NULL`, and on retry of a `released` row resets `created_at = r.now` and `settled_at = NULL`.
  - `settle()` and `release()` run after `reserve()` resolves and set `settled_at = Date.now()`.
  - `sweep()`'s two `UPDATE` statements match `created_at < now - LOST_AFTER_MS` and set `settled_at = now > created_at`.
  - When `settled_at >= created_at` (or `settled_at IS NULL`), `COALESCE(settled_at, created_at) < ?2` implies `created_at < ?2`, so the deleted set is identical.
  - **Backward wall-clock skew:** `settle()` and `release()` sample `Date.now()` independently of `reserve()`. If backward clock skew by Δ ms ever wrote `settled_at < cutoff <= created_at`, the old predicate deleted the row at `settled_at + LEDGER_KEEP_MS`, whereas the new predicate keeps it until a subsequent sweep runs past `created_at + LEDGER_KEEP_MS`. Without another sweep for that account in the meantime, a same-key retry is still rejected as `already_processed` (`reserve()` checks existing `settled` rows before sweeping). That is acceptable: it fails safe against duplicate upstream billing, never deletes early, and the next sweep past `created_at + LEDGER_KEEP_MS` removes the row.
- **Plan 305 Codex review #3 preserved.** Keeping `AND COALESCE(settled_at, created_at) < ?2` ensures a lost attempt created > 24 hours ago and updated just above in the same `db.batch(...)` (`settled_at = now`) is not deleted immediately: a lost `dispatched` attempt settles with `outcome = 'lost'` so its retry is refused as `already_processed`, while an unpaid lost `reserved` attempt transitions to `released` and remains retryable.
- **Triggers unaffected.** `ai_spend_delete` (`0004_usage_totals.sql`) fires only `WHEN OLD.state IN ('reserved', 'dispatched')`, and `ai_usage_*` triggers fire only on `INSERT`/`UPDATE`.

## Before and after

Measured on Miniflare local D1 with all `apps/cloud/migrations/*.sql` applied, calling `sweep()` on synthetic accounts with 0, 50, or 500 finished rows (`settled`/`released`) from the last 24 hours and either 0 or 5 expired rows (`created_at` and `settled_at` past `LEDGER_KEEP_MS`):

- **`EXPLAIN QUERY PLAN` (before):**
  `SEARCH ai_ledger USING INDEX ai_ledger_open (account_id=? AND state=?)`
- **`EXPLAIN QUERY PLAN` (after):**
  `SEARCH ai_ledger USING INDEX ai_ledger_open (account_id=? AND state=? AND created_at<?)`

| Synthetic account state | `DELETE` `rows_read` before | `DELETE` `rows_read` after | Total `sweep()` `rows_read` before | Total `sweep()` `rows_read` after | Rows deleted |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0 recent, 0 due | 1 | 2 | 7 | 8 | 0 |
| 50 recent, 0 due | 53 | 4 | 59 | 10 | 0 |
| 500 recent, 0 due | 504 | 4 | 510 | 10 | 0 |
| 0 recent, 5 due | 14 | 14 | 20 | 20 | 5 |
| 50 recent, 5 due | 63 | 14 | 69 | 20 | 5 |
| 500 recent, 5 due | 514 | 14 | 520 | 20 | 5 |

The two preceding `UPDATE` statements in `sweep()` stay constant at 3 `rows_read` each in every scenario.

## Tests

- `apps/cloud/test/ledger.test.ts`:
  - `EXPLAIN QUERY PLAN` on `sweep()`'s actual prepared `DELETE` statement asserts `ai_ledger_open` with `account_id=?`, `state=?`, and `created_at<?` (fails without the fix).
  - With 200 recent `settled`/`released` rows and 0 or 5 due to delete, asserts `DELETE` `meta.rows_read` stays O(1) (4 with 0 due, 14 with 5 due, instead of 203 / 213 without the fix).
  - Correctness: deletes expired rows with `settled_at < cut` or `settled_at IS NULL`, checks both independent `<` boundary cases `(cut - 1, cut)` and `(cut, cut - 1)` (the latter exercising clock skew) plus deletion 1 ms later, preserves lost `dispatched`/`reserved` attempts updated in the same `sweep()`, and keeps `ai_spend` and `ai_usage_users` intact.
- Existing suites: `apps/cloud/test/relay.test.ts`, `apps/cloud/test/usage.test.ts`, `apps/cloud/test/review-2026-11-28.test.ts`, `apps/cloud/test/report.test.ts`.

## Left out

- No new index on `(account_id, state, settled_at)`. A lost attempt created > 24 hours ago and settled today remains in the `created_at < ?2` index slice for 24 hours and adds one row read per sweep during that window; lost attempts are rare enough that an extra index's write overhead on every ledger write isn't warranted.
- Other statements in `apps/cloud/src/relay/ledger.ts` already seek by primary key or `ai_ledger_open (account_id, state, created_at)` and are untouched.

## Revisions after the Codex review

Two rounds (no data-loss or billing issues):

1. Documented the backward wall-clock skew distinction in `ledger.ts` and the plan: when `settled_at < cutoff <= created_at`, deletion waits until a later sweep past `created_at + LEDGER_KEEP_MS` (failing safe toward `already_processed` if no sweep runs before a same-key retry).
2. Corrected sweep frequency wording (answered requests via `waitUntil` and inline before guard/stale-attempt refusals) and distinguished lost `dispatched` (settled) from unpaid lost `reserved` (released, retryable) attempts.
3. Added independent boundary rows `(cut - 1, cut)` and `(cut, cut - 1)` plus a `now + 1` follow-up sweep in `apps/cloud/test/ledger.test.ts` so changing either `<` to `<=` fails the test.
4. Made the query-plan check resilient to SQLite formatting, returned each sweep's `DELETE` metadata directly from `traceSweep`, and dropped unnecessary TypeScript casts.
5. Strengthened `apps/cloud/test/ledger.test.ts` (round 2): seeded a 200-row ledger fixture and ran `ANALYZE` before checking `EXPLAIN QUERY PLAN` on `sweep()`'s `DELETE`, and added a follow-up sweep at `now + LEDGER_KEEP_MS + 1` confirming freshly recovered lost attempts eventually expire while `ai_spend` and `ai_usage_users` remain intact.
