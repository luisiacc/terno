# 555: Batch D1 trips in incoming mail push webhooks

**Request (verbatim):** "Trim what costs money or makes users wait."

## What was wasted

Both incoming-mail push webhook handlers in [`apps/cloud/src/push/routes.ts`](../../apps/cloud/src/push/routes.ts) performed unnecessary sequential D1 round trips on every notification:

1. `gmail()` ran two sequential D1 reads for every matched lease: first `SELECT * FROM mail_leases WHERE route=? ...`, then `activeLeases()` reading `SELECT * FROM subscriptions WHERE account_id IN (...)`.
2. `graph()` ran the same two sequential D1 reads (`mail_leases` for the batch of routes, then `activeLeases()` for their accounts), plus `K` separate per-row `UPDATE mail_leases SET renew=1, ...` statements fired in `Promise.all` chunks of 6 whenever lifecycle renewals (`reauthorizationRequired` or `subscriptionRemoved`) arrived.

## Design

- **`gmail()`**: combine the lease lookup and its account's subscription lookup into a single `db.batch([...])`:
  - Statement 1: `SELECT * FROM mail_leases WHERE route=?1 AND kind='gmail' AND renew!=2 AND expires>?2`
  - Statement 2: `SELECT * FROM subscriptions WHERE account_id = (SELECT account_id FROM mail_leases WHERE route=?1 AND kind='gmail' AND renew!=2 AND expires>?2)`
  - Decide Pro directly with `choosePro(subs, c.now, { sandbox: sandboxTaken(c.env) })`. When no lease matches, the scalar subquery yields `NULL` and statement 2 scans zero rows.
- **`graph()`**:
  - Combine the matched leases lookup and their accounts' subscriptions lookup into a single `db.batch([...])`:
    - Statement 1: `SELECT * FROM mail_leases WHERE kind='outlook' AND renew!=2 AND +expires>?1 AND route IN (SELECT value FROM json_each(?2))`
    - Statement 2: `SELECT * FROM subscriptions WHERE account_id IN (SELECT account_id FROM mail_leases WHERE kind='outlook' AND renew!=2 AND +expires>?1 AND route IN (SELECT value FROM json_each(?2)))`
    - Unary `+expires>?1` disqualifies `mail_leases_expiry` (intended for `sweepMail`'s expired rows, not live leases), so analyzed SQLite always probes the `route` primary key.
  - Replace `activeLeases()` (which was only called by `gmail()` and `graph()`) with a pure in-memory helper `activeAccounts(c, subs)` that groups subscription rows by `account_id` and runs `choosePro` once per account.
  - Precompute per-row renewal statements and DO wakes in one pass, preserving both invariants:
    - **Pro-lapse renewal (plan 493):** `UPDATE mail_leases SET renew=1, subscription=? WHERE route=? AND subscription=? AND renew!=2` still runs for matched rows whose account is not currently Pro, while `shareObject(...).mail(...)` only runs for active Pro accounts.
    - **Ordering:** `if (renewUpdates.length) await db.batch(renewUpdates)` completes before the chunked-by-6 `shareObject(...).mail(...)` DO wake calls, so a phone woken to call `op: "hint"` sees `renew=1`.
    - **Partial DO failures:** each chunk of 6 wakes uses `Promise.allSettled` and continues to subsequent chunks before rethrowing the first error, so a transient DO failure in chunk 1 never strands later routes whose `subscription` column was already cleared in the renewal batch.
- **Query plans:** on analyzed databases with non-trivial table sizes (verified at 100+ live leases/subscriptions; at tiny single-page tables SQLite's cost model may choose a 1-page scan), `EXPLAIN QUERY PLAN` confirms `SEARCH mail_leases USING INDEX sqlite_autoindex_mail_leases_1` and `SEARCH subscriptions USING INDEX subscriptions_account` on all four statements, with no `mail_leases_expiry` range scan or table scan.

## Before and after

Counted in the real Worker under Miniflare with fixture accounts (`startWorker({ countTrips: true })` wraps `DB` and `SHARE`; each standalone statement or `db.batch(...)` counts as one D1 trip):

| Webhook scenario | D1 trips before | D1 trips after |
|---|---|---|
| `gmail` push (live Pro lease) | 2 | 1 |
| `gmail` push (lapsed Pro lease) | 2 | 1 |
| `gmail` push (unknown lease) | 1 | 1 |
| `graph` push (3 routes across 2 accounts, 0 renewals) | 2 | 1 |
| `graph` push (5 routes, 5 lifecycle renewals) | 7 (2 + 5) | 2 (1 read batch + 1 renew batch) |
| `graph` push (2 routes: 1 live + 1 lapsed, 2 renewals) | 4 (2 + 2) | 2 |

Reproduce: `cd apps/cloud && pnpm exec vitest run --config vitest.config.ts --maxWorkers=3 test/mail-wakes.test.ts`. Running those tests against unmodified `apps/cloud/src/push/routes.ts` fails on the four trip/ordering tests with the exact "before" counts above.

## Tests

Added in [`apps/cloud/test/mail-wakes.test.ts`](../../apps/cloud/test/mail-wakes.test.ts) with trip and call-order instrumentation in [`apps/cloud/test/harness.ts`](../../apps/cloud/test/harness.ts):

- `gmail()` takes 1 D1 trip for live Pro, lapsed Pro (no DO wake), and unknown leases (asserted together as `[1, 1, 1]`, vs `[2, 2, 1]` before).
- `graph()` takes 0 trips on empty/unparseable payloads, 1 trip on unknown routes (no DO wake), 1 trip for 3 matched routes across 2 accounts (including 2 routes on one account) with 0 renewals, and 2 trips for 5 routes with 5 lifecycle renewals.
- Ordering + Pro-lapse renewal: a batch with one live Pro route (`reauthorizationRequired`) and one lapsed Pro route (`subscriptionRemoved`) takes 2 D1 trips, executes strictly in `db:batch:read -> db:batch:update -> do:mail` order, updates both leases in D1, delivers the `hLive` hint and `renew: true` to the live account, and leaves the lapsed DO untouched.
- Partial DO failure across chunks: a 7-route `subscriptionRemoved` batch with a simulated failure on the first `SHARE.mail` call still delivers wakes to all remaining routes (including the 7th route in chunk 2) and propagates the 500 error.
- `EXPLAIN QUERY PLAN` runs on the actual read SQL captured from real `gmail()` and `graph()` requests after seeding 100 live accounts/subscriptions/leases and running `ANALYZE`, asserting index usage (`sqlite_autoindex_mail_leases_1` and `subscriptions_account`) and no `mail_leases_expiry` range scan or table scan.

## Left out

- `mailWakes` `"claim"` (`apps/cloud/src/push/routes.ts`): intentionally untouched because `count >= 64` must reject before `throttle()`, `throttle()` must reject before `INSERT`, and `"claim"` is rare (once per multi-day lease).
- No database migration, no billing/auth change, no deployment.

## Revisions after the Codex review

Codex reviewed the diff against `origin/main` and reported six findings; all six were addressed:

1. **Partial DO failure stranding later renewal wakes (Medium):** `graph()` now settles every chunk of 6 DO wakes with `Promise.allSettled` and propagates the first failure only after all chunks complete, so clearing removed subscription IDs in one batch cannot skip later chunks on a first-chunk DO error. Added a 7-route regression test with a simulated first-chunk failure.
2. **Analyzed SQLite planner choosing `mail_leases_expiry` (Low):** added unary `+expires>?1` in `LIVE_OUTLOOK_LEASE` so analyzed databases probe `mail_leases`'s `route` primary key instead of scanning all live leases via `mail_leases_expiry`; qualified the plan's query-plan guarantee for tiny single-page tables and verified on a 100-row analyzed database.
3. **Query-plan test using copied SQL (Low):** instrumented `COUNTED` to return the actual read SQL and bound parameters (`x-d1-queries`) executed by `gmail()` and `graph()`, and ran `EXPLAIN QUERY PLAN` directly on those captured statements.
4. **Ordering test verifying delivery (Low):** added an assertion that the live account's `op: "hint"` response contains `hLive` in addition to `renew: true`.
5. **Instrumentation header presence (Low):** `tripsOf`, `traceOf` and `queriesOf` now assert that their headers are non-null before parsing.
6. **Plan reproducibility and review section (Low):** the Gmail trip test now collects all three responses before asserting `[1, 1, 1]` so all three before-counts (`[2, 2, 1]`) are printed on unmodified code, and added this section.

Skipped as rare/inherent: if the Worker itself crashes or times out mid-request between `db.batch(renewUpdates)` and the DO wakes, the affected account's next foreground sync or `op: "hint"` still sees `renew=1` in D1 and repairs the lease (plan 491/493).
