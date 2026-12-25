# Plan 570: Skip idle `ops` write transactions and full-history scans (SQLite + IndexedDB)

- **Status:** built 2026-12-25.
- **Builds on:** plan 20 (`ops` queue & network parking), plan 321 (`AWAITING_HOME`), plans 548/549/566/568 (idle sync tail quietness).

## The request (verbatim)

> Trim what costs money or makes users wait.

## What was wasted

Even after earlier idle-pass trims, routine `ops` queue maintenance still opened unnecessary SQLite write transactions and scanned the entire `ops` history on both SQLite and IndexedDB when 0 ops matched:

1. **SQLite (`packages/db/src/sql-store.ts`, `packages/db/src/repos.ts`):**
   - `resumeAuthOps`, `resumeNetworkOps`, `resumeHomeOps`, `claimReadyOps`, and `recoverOps` unconditionally entered `db.tx(...)` (`BEGIN IMMEDIATE` + `flushSearchOutbox` `search_dirty` check + `COMMIT` + `body_captures` check + `InstantSearch.notify()`), even when 0 ops matched. `resumeAuth` + `resumeNetwork` run on every 40 s idle sync pass per account; `claimReady` runs an empty final pass after every worker batch and on boot; `recoverOps` + `resumeNetwork(null)` + `claimReady` run on every boot.
   - `sql-store.ts` wrapped `resumeAuthOps`, `resumeNetworkOps`, and `resumeHomeOps` in an outer `this.db.tx(...)` before calling `repos.ts`.
   - None of the five queries used the `ops_ready` partial index (`CREATE INDEX ops_ready ON ops(state, next_attempt_at) WHERE state IN ('queued', 'running')`), because SQLite's partial-index prover does not imply `state IN ('queued', 'running')` from `state = 'queued'` or `state = 'running'`. Every call either ran `SCAN ops` (or `SCAN ops USING INDEX ops_seq` / `ops_account`), scanning every lifetime `succeeded` op.
2. **IndexedDB (`packages/idb/src/mail.ts`):**
   - `resumeAuthOps` scanned `ops.by("fk_account_id", accountId)`, visiting every lifetime `succeeded` op of the account on every 40 s sync pass (unlike `resumeHomeOps` and `resumeNetworkOps`, which already use `ops.by("state", "queued")`).
   - `recoverOps` iterated `ops.all()` across all lifetime ops of all accounts on boot instead of `ops.by("state", "running")`.

## Design

1. **SQLite pre-checks and `ops_ready` partial-index binding (`packages/db/src/repos.ts`, `packages/db/src/sql-store.ts`):**
   - Every pre-check AND every `UPDATE`/`SELECT` inside `db.tx(...)` for `resumeAuthOps`, `resumeHomeOps`, `resumeNetworkOps`, and `recoverOps` (plus the pre-check of `claimReadyOps`) includes both `INDEXED BY ops_ready` and `state IN ('queued', 'running')` so SQLite plans `SEARCH ops USING [COVERING] INDEX ops_ready` (verified on both `node:sqlite` and `@sqlite.org/sqlite-wasm` after `ANALYZE` with 1,000 `succeeded` ops).
   - `resumeAuthOps`, `resumeHomeOps`, and `resumeNetworkOps` run a read-only `SELECT 1 ... LIMIT 1` pre-check with the exact same predicate as their `UPDATE`, returning `[]` immediately when nothing matches, and open `db.tx(...)` inside `repos.ts` only when a matching op exists. The redundant outer `this.db.tx(...)` wrappers in `packages/db/src/sql-store.ts` are removed so all five methods follow the same pattern.
   - `claimReadyOps` returns `[]` immediately when `!(limit > 0)` and pre-checks `state IN ('queued', 'running') AND state = 'queued' AND next_attempt_at <= ?` (plus optional `account_id = ?`) through `ops_ready` before opening `db.tx(...)` or running `admissionParams()`. Its active `SELECT ... ORDER BY seq LIMIT ?` inside `db.tx(...)` intentionally keeps the sequence-ordered `ops_seq` / `ops_account` path so claiming a 25-op batch from a large backlog stops at `limit` without sorting every due op. The pre-check predicate is a strict superset of the inner `SELECT` (`NOT_BLOCKED`, `ADMITTED`), so no claimable op can ever be skipped. (`sql-store.ts` still calls `copyOpAdmission(admission)` before `claimReadyOps` to preserve input validation on empty queues.)
   - `recoverOps` pre-checks `state IN ('queued', 'running') AND state = 'running' LIMIT 1` through `ops_ready` before opening `db.tx(...)`, returning `{ requeued: 0, unknown: 0 }` when idle.
   - Inside `db.tx(...)`, each function re-evaluates its exact predicate under the write lock, so concurrent writes between pre-check and `BEGIN IMMEDIATE` remain race-safe. Note: outside a transaction, a read `db.get(...)` still runs `db.onCommitted` listeners like any other read on `Db`, while eliminating `BEGIN IMMEDIATE`/`COMMIT` and all `beforeCommit`/`afterCommit` hooks (`search_dirty`, `body_captures`, `InstantSearch.notify()`).
2. **IndexedDB `state` index usage (`packages/idb/src/mail.ts`):**
   - `resumeAuthOps` switches from `ops.by("fk_account_id", accountId)` to `ops.by("state", "queued")` with `o.next_attempt_at !== AWAITING_AUTH || o.account_id !== accountId` (matching `resumeHomeOps` and `resumeNetworkOps`, backed by `state: ["state"]` in `packages/idb/src/schema.ts`).
   - `recoverOps` switches from `ops.all()` to `ops.by("state", "running")`. `Table.by()` returns a fresh snapshot array, so mutating `o.state` to `"unknown"` during iteration is safe.

No database migration, no billing/auth change, no deleting data, and no UI copy change.

## Before and after

Measured on synthetic local fixtures seeded with **500 `succeeded` ops** and **0 `queued`/`running` ops** (`ANALYZE`d for SQLite, `SqlMailStore` with `instantSearch: true`):

| Engine / Workload | Metric | Before | After |
| --- | --- | ---: | ---: |
| SQLite — idle sync tail (`resumeAuth` + `resumeNetwork`) | `BEGIN IMMEDIATE` write txns | 2 | 0 |
| | `search_dirty` outbox checks | 2 | 0 |
| | `body_captures` commit-hook checks | 2 | 0 |
| | `InstantSearch.notify()` wakeups | 2 | 0 |
| | `ops` rows scanned (`SCAN ops` → `INDEX ops_ready`) | 1,000 | 0 |
| SQLite — worker tail (`claimReady`) | `BEGIN IMMEDIATE` write txns | 1 | 0 |
| | `search_dirty` outbox checks | 1 | 0 |
| | `body_captures` commit-hook checks | 1 | 0 |
| | `InstantSearch.notify()` wakeups | 1 | 0 |
| | `ops` rows scanned (`SCAN ops USING INDEX ops_seq` → `COVERING INDEX ops_ready`) | 500 | 0 |
| SQLite — boot (`recover` + `resumeNetwork(null)` + `claimReady`) | `BEGIN IMMEDIATE` write txns | 3 | 0 |
| | `search_dirty` outbox checks | 3 | 0 |
| | `body_captures` commit-hook checks | 3 | 0 |
| | `InstantSearch.notify()` wakeups | 3 | 0 |
| | `ops` rows scanned (3× `SCAN ops` + `SCAN ops` + `ops_seq` → `COVERING INDEX ops_ready`) | 2,500 | 0 |
| SQLite — all 5 idle ops calls (`resumeAuth`, `resumeNetwork`, `resumeHome`, `claimReady`, `recover`) | `BEGIN IMMEDIATE` write txns | 5 | 0 |
| | `InstantSearch.notify()` wakeups | 5 | 0 |
| | `ops` rows scanned | 3,500 | 0 |
| SQLite — full `syncAccount` (1 acct × 10 steady-state idle passes, `idle-tail-homes-import.test.ts`) | `db.get`/`all`/`run` statements | 144 | 104 |
| IndexedDB — `resumeAuth` (500 `succeeded` ops) | `ops` rows visited (`fk_account_id` → `state='queued'`) | 500 | 0 |
| IndexedDB — `recover` (500 `succeeded` ops) | `ops` rows visited (`all()` → `state='running'`) | 500 | 0 |

Reproduce the assertions directly with:

```bash
pnpm exec vitest run --project unit --maxWorkers=3 packages/db/src/repos.test.ts packages/idb/src/idb.store.test.ts -t "plan 570"
pnpm exec vitest run --project db-wasm --maxWorkers=3 packages/db/src/repos.test.ts -t "plan 570"
```

## Tests

- `packages/db/src/repos.test.ts` (both `--project unit` / `node:sqlite` and `--project db-wasm` / `@sqlite.org/sqlite-wasm`):
  - Asserts 0 `BEGIN IMMEDIATE`, 0 `search_dirty`, 0 `body_captures`, and 0 `InstantSearch.notify()` across idle sync tail, worker tail, boot sequence, all 5 ops calls, non-matching queued ops (future backoff / other account), and `claimReady` with `limit <= 0`.
  - Seeds 1,000 `succeeded` ops + `ANALYZE`, captures all SQL queries from all 5 functions in both idle (pre-check) and active (`db.tx` write/select) paths, and verifies all 5 pre-checks plus the inner queries of `resumeAuthOps`/`resumeHomeOps`/`resumeNetworkOps`/`recoverOps` use `SEARCH ops USING [COVERING] INDEX ops_ready` (never `SCAN ops` or `ops_account`), while `claimReadyOps`'s active `ORDER BY seq LIMIT ?` avoids `TEMP B-TREE`.
  - Verifies on a dense 5,000-op due backlog that `claimReadyOps` preserves `ops_seq` / `ops_account` sequence-ordered claiming without a temporary B-tree sort.
  - Verifies all 5 functions re-evaluate under `db.tx(...)` when a matching op changes state between the pre-check and acquiring the write lock.
  - Verifies end-to-end correctness for parked `AWAITING_AUTH`, `AWAITING_NETWORK`, `AWAITING_HOME` (including clearing `last_error`), ready `queued` ops, and crashed `running` send + non-send ops.
- `packages/idb/src/idb.store.test.ts`:
  - Seeds 500 `succeeded` ops and verifies idle `resumeAuth` calls `ops.by("state", "queued")` (0 calls to `fk_account_id` or `all()`, 0 rows visited) and idle `recover` calls `ops.by("state", "running")` (0 calls to `all()`, 0 rows visited), plus active correctness for parked auth/home/network ops, crashed running send + non-send ops, and `claimReady`.
- `packages/backend/src/idle-tail-homes-import.test.ts`: updated expected full `syncAccount` SQL count from `144 * accountCount` to `104 * accountCount`.
- Existing suites verified: `packages/db/src/store.conformance.test.ts`, `packages/idb/src/idb.conformance.test.ts` (`-t "ops|op queue|resume|recover|claim|operation"`), `packages/idb/src/ops-scale.test.ts`, `packages/backend/src/resign-in.test.ts`, `packages/backend/src/network.test.ts`, plus `db-wasm` full `packages/db/src/repos.test.ts`.

## Left out

- `nextOpAttemptAt`, `listRecentOps`, and `messagesWithPendingOps`: outside the 5 target functions; `nextOpAttemptAt` is read-only and does not open a write transaction.
- Skipping `db.tx` inside `claimReadyOps` when due queued ops exist but are all blocked by `NOT_BLOCKED` or rejected by `ADMITTED`: rare active-queue case; keeping the pre-check simple avoids running `admissionParams()` inside `repos.ts` on every idle pass (while `sql-store.ts` still validates `admission` via `copyOpAdmission`).
- Database migrations, auth/credential logic, billing, or data deletion (none touched).

## Revisions after the Codex review

Codex (`gpt-6.3-astra`) reviewed the diff against `origin/main` and the plan and reported **0 High, 1 Medium, and 3 Low** findings. All 4 were addressed:

1. **Active `claimReadyOps` scanning all due ops with a temp B-tree sort (`packages/db/src/repos.ts`, Medium):** forcing `INDEXED BY ops_ready` on the inner `SELECT ... ORDER BY seq LIMIT ?` prevented SQLite from using `ops_seq` / `ops_account`, causing a 5,000-op backlog to examine all 5,000 candidates + temp B-tree sort per 25-op batch instead of 25. Kept `INDEXED BY ops_ready` on the idle pre-check and restored the sequence-ordered inner `SELECT`, with a 5,000-op dense-backlog regression test in `packages/db/src/repos.test.ts`.
2. **Plan wording for `admission` serialization (`docs/plans/570-idle-ops-tx-and-idb-index.md`, Low):** clarified that `sql-store.ts` still runs `copyOpAdmission(admission)` before `claimReadyOps` to preserve input validation on empty queues, while the pre-check skips `admissionParams()` inside `repos.ts`.
3. **Missing regression coverage for state changes between pre-check and `db.tx()` (`packages/db/src/repos.test.ts`, Low):** added a deterministic test mutating a matching op immediately before `db.tx()` for all 5 functions and verifying each locked query respects the updated state.
4. **WASM SQLite engine name (`docs/plans/570-idle-ops-tx-and-idb-index.md`, Low):** corrected `wa-sqlite` to `@sqlite.org/sqlite-wasm` to match `packages/db/src/test/wasm-setup.ts`.
