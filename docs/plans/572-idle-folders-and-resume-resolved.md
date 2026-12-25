# Plan 572: Skip idle `replaceFolders` and `resumeResolved` write transactions

- **Status:** built 2026-12-25.
- **Builds on:** plan 68 (account folders), plan 107 (folder aliases & rebuilds), plan 569 (`Db.readTx`), plan 570 (`ops_ready` partial-index pre-checks & IDB `state` index).

## The request (verbatim)

> Trim what costs money or makes users wait.

## What was wasted

Two remaining routine sync paths still opened unconditional SQLite `BEGIN IMMEDIATE` write transactions — running `flushSearchOutbox` (`search_dirty`), `body_captures`, `InstantSearch.notify()`, and WAL checkpoint `onCommitted` wakes — even when zero rows changed:

1. **`replaceFolders` (`packages/db/src/folders.ts`, SQLite only):**
   - Runs on every 40 s idle IMAP sync pass (`packages/mail/src/imap.ts`) and every 15-minute Gmail/Outlook catalog refresh (`LABELS_EVERY_MS` in `packages/mail/src/gmail-api.ts`, `CATALOG_EVERY_MS` in `packages/mail/src/graph-api.ts`).
   - Entered `db.tx(...)` unconditionally even when `rebuild.length === 0` and zero folder or alias rows differed.
   - IndexedDB (`packages/idb/src/folders.ts`) was not changed because `IdbMailStore.command()` already performs zero transactions or persistence when zero rows change.
2. **`SqlImapLocations.resumeResolved` (`packages/db/src/sql-provider-store.ts`) and `IdbImapLocations.resumeResolved` (`packages/idb/src/provider-store.ts`):**
   - Completes Plan 570's `ops` sweep. `resumeResolved` runs on every `mappedMove()` (active `UID MOVE` / `UID COPY`) and on minimal-server authoritative IMAP passes (`packages/mail/src/imap.ts`).
   - On SQLite, `resumeResolved` unconditionally opened `this.db.tx(...)` and ran `SCAN ops` across all lifetime `succeeded` ops even when zero ops were parked at `AWAITING_IDENTITY` or resolvable.
   - On IndexedDB (conformance parity), `resumeResolved` scanned `ops.by("fk_account_id", this.accountId)` across every lifetime op of the account instead of using the `state` index (`ops.by("state", "queued")`).

## Design

1. **`replaceFolders` (`packages/db/src/folders.ts`):**
   - Pre-normalize and deduplicate `folders` first-wins (`if (next.has(f.key)) continue`) once in JS (`path`, `selectable`, `except`, `aliases`) so both the pre-check and write pass share identical normalized values without repeating `JSON.stringify` or alias sorting.
   - When `rebuild.length === 0 && !db.inTransaction && db.autocommit`, read `folders` and `folder_aliases` for `accountId` inside `db.readTx(...)` (Plan 569 `BEGIN DEFERRED`) and capture `const version = db.dataVersion()` *after* the `SELECT`s so the deferred snapshot is already pinned and zero `onCommitted` checkpoint wakes fire.
   - Compare `normalized` against the snapshot (`normalized.length === before.size`, `path_json`, `selectable`, `except_json`, `sameAliases`). If unchanged, return `{ changed: false, touched: [] }` immediately with **0** `BEGIN IMMEDIATE`, **0** commit hooks, **0** `InstantSearch.notify()`, and **0** `onCommitted` wakes.
   - If a difference is detected, enter `db.tx(...)`. When `db.dataVersion() === preRead.version` (no external WAL connection committed between `readTx` and `BEGIN IMMEDIATE`), reuse `before` and `aliasesBefore` with zero second read of the `folders` table — preserving the 10,000-folder rename performance budget. Only when `db.dataVersion() !== preRead.version` does it re-read `folders` and `folder_aliases` under the write lock.
   - When `rebuild.length > 0`, already nested inside an outer transaction (`db.inTransaction`), or not in autocommit (`!db.autocommit`), skip `readTx` and run inside `db.tx(...)` directly.
2. **`SqlImapLocations.resumeResolved` (`packages/db/src/sql-provider-store.ts`):**
   - Pre-check outside `this.db.tx(...)` with `SELECT 1 FROM ops INDEXED BY ops_ready WHERE ... LIMIT 1` using `state IN ('queued', 'running') AND state = 'queued' AND next_attempt_at = ? AND account_id = ?` plus the full `EXISTS (op_targets)` and `NOT EXISTS (held or unlocated target)` predicates. Even when unresolved `AWAITING_IDENTITY` ops exist, idle passes open **0** `BEGIN IMMEDIATE` transactions.
   - Only when a resolvable op matches does `resumeResolved` open `this.db.tx(...)` and run `UPDATE ops INDEXED BY ops_ready SET next_attempt_at = 0 WHERE ...` with the same predicate, re-evaluating safely under the write lock.
3. **`IdbImapLocations.resumeResolved` (`packages/idb/src/provider-store.ts`):**
   - Switch `T(this.c, "ops").by("fk_account_id", this.accountId)` to `T(this.c, "ops").by("state", "queued")` with `if (op.account_id !== this.accountId || op.next_attempt_at !== AWAITING_IDENTITY) continue;`.

No database migration, no billing/auth change, no deleting data, and no UI copy change.

## Before and after

Measured on synthetic local fixtures (`SqlMailStore` with `instantSearch: true`, 50 folders for `replaceFolders`, and 500 `succeeded` ops + `ANALYZE` for `resumeResolved`):

| Engine / Workload | Metric | Before | After |
| --- | --- | ---: | ---: |
| SQLite — `replaceFolders` (50 unchanged folders × 10 idle passes) | `BEGIN IMMEDIATE` write txns | 10 | 0 |
| | `BEGIN DEFERRED` read txns (`readTx`) | 0 | 10 |
| | `search_dirty` outbox checks | 10 | 0 |
| | `body_captures` commit-hook checks | 10 | 0 |
| | `InstantSearch.notify()` wakeups | 10 | 0 |
| | `onCommitted` listener invocations | 20 | 0 |
| SQLite — `replaceFolders` (1-folder rename, uncontended) | `folders` table `SELECT` reads | 1 | 1 |
| SQLite — `SqlImapLocations.resumeResolved` (500 `succeeded` ops, 0 resolvable) | `BEGIN IMMEDIATE` write txns | 1 | 0 |
| | `search_dirty` outbox checks | 1 | 0 |
| | `body_captures` commit-hook checks | 1 | 0 |
| | `InstantSearch.notify()` wakeups | 1 | 0 |
| | `ops` query plan | `SCAN ops` | `SEARCH ops USING INDEX ops_ready` |
| IndexedDB — `IdbImapLocations.resumeResolved` (500 `succeeded` ops, 0 resolvable) | `ops` rows visited (`fk_account_id` → `state='queued'`) | 500 | 0 |

Reproduce the regression assertions on both `node:sqlite` (`unit`) and `@sqlite.org/sqlite-wasm` (`db-wasm`):

```bash
pnpm exec vitest run --project unit --maxWorkers=3 packages/db/src/repos.test.ts packages/idb/src/idb.store.test.ts -t "plan 572"
pnpm exec vitest run --project db-wasm --maxWorkers=3 packages/db/src/repos.test.ts -t "plan 572"
```

## Tests

- `packages/db/src/repos.test.ts` (runs on both `--project unit` and `--project db-wasm`):
  1. `replaceFolders` across 50 unchanged folders × 10 idle passes (plus duplicate-key first-wins parity): asserts 0 `BEGIN IMMEDIATE`, 10 `BEGIN DEFERRED`, 0 `search_dirty`, 0 `body_captures`, 0 `InstantSearch.notify()`, and 0 `onCommitted` listener invocations.
  2. `replaceFolders` on a 1-folder rename: asserts 1 `folders` table read and 1 `folder_aliases` read when `dataVersion` is unchanged; on `node-sqlite` WAL, commits external changes both between `readTx` and `db.tx` (diverging and already-matching) and mid-`readTx` (after `SELECT folders`, before `dataVersion()`) to prove the pinned snapshot and locked re-read under `db.tx()`.
  3. `replaceFolders` with non-empty `rebuild` or nested inside an outer `db.tx()`: spies on `db.readTx` (0 calls) and verifies rebuild/folder updates plus first-wins deduplication in the IMAP rebuild loop (a shadowed duplicate's alias does not queue a rebuild).
  4. `replaceFolders` with pre-existing `PRAGMA query_only = ON`: preserves `query_only = 1` across unchanged and changed calls and still refuses writes.
  5. `SqlImapLocations.resumeResolved` with 500 `succeeded` ops + `ANALYZE`: asserts 0 `BEGIN IMMEDIATE` / 0 commit hooks / 0 `InstantSearch.notify()` both when idle and when only unresolvable parked ops exist (held message, unlocated message, targetless op, other-account op); verifies re-evaluation under `db.tx()` if a hold returns between pre-check and `tx`; verifies resuming once the hold clears; verifies `EXPLAIN QUERY PLAN` uses `INDEX ops_ready` (never `SCAN ops` or `ops_account`) for both pre-check and active `UPDATE`.
- `packages/idb/src/idb.store.test.ts`:
  - Seeds 500 `succeeded` ops through `store.command` (flushing persistence first) and verifies idle `IdbImapLocations.resumeResolved` queries `ops.by("state", "queued")` with 0 calls to `ops.by("fk_account_id", ...)` / `ops.all()`, 0 rows visited, and 0 `readwrite` IndexedDB transactions, and resumes only the target account's unheld located op when active.
- Existing suites verified:
  - `unit`: `read-tx.test.ts`, `sqlite.test.ts`, `repos.test.ts`, `folder-unread.test.ts`, `folder-move.test.ts`, `folders-upgrade.test.ts`, `message-folders.test.ts`, `imap-identity.test.ts`, `idb.store.test.ts`, `folder-walks.test.ts`, `store.conformance.test.ts`, `idb.conformance.test.ts` (`-t "folders|identity|resume"`), `packages/backend/src/folders.test.ts`, `packages/backend/src/idle-tail-homes-import.test.ts`.
  - `db-wasm`: `read-tx.test.ts`, `repos.test.ts`, `folder-move.test.ts`, `folders-upgrade.test.ts`, `message-folders.test.ts`, `imap-identity.test.ts`, and `store.conformance.test.ts -t "folders|identity|resume"`.
  - `perf`: `packages/db/src/perf.perf.test.ts -t "lists an account's own folders"` — `rename one folder of 10,000 (20 levels deep)`: p50 22.65 ms, max 25.24 ms (budget 32 ms).

## Left out

- `packages/idb/src/folders.ts`: already skips persistence and IDB transactions when `command()` records zero row mutations (including its pre-existing raw-input rebuild loop, kept out of scope for Plan 572).
- Changing `IdbImapLocations.resumeResolved` to skip `this.command(...)` when idle: `command()` already performs zero writes when no row is updated.
- Switching `SqlImapLocations.resumeResolved`'s single-statement `db.get(...)` pre-check into `db.readTx(...)`: consistent with Plan 570's five `ops` pre-checks in `packages/db/src/repos.ts` (note: like any standalone `db.get(...)` on `Db`, it still triggers one `onCommitted` listener invocation while eliminating `BEGIN IMMEDIATE`, `search_dirty`, `body_captures`, and `InstantSearch.notify()`), and `resumeResolved` runs after a preceding write (`mappedMove` or authoritative IMAP sync) rather than on a write-free tick.
- Choosing between `ops.by("state", "queued")` and `ops.by("fk_account_id", ...)` in IDB when another account has thousands of queued ops: kept aligned with Plan 570's `ops.by("state", "queued")` across `resumeAuthOps` / `resumeHomeOps` / `resumeNetworkOps` without adding a schema index.

## Revisions after the Codex review

Codex (`gpt-6.3-astra`) reviewed the diff against `origin/main` and Plan 572 and reported **0 High, 3 Medium, and 5 Low** findings:

1. **Preserving pre-existing `PRAGMA query_only = ON` in `Db.readTx` (`packages/db/src/sqlite.ts`, Medium):** `Db.readTx` previously cleared `PRAGMA query_only = OFF` unconditionally in `finally`, which caused `replaceFolders` on a `query_only = ON` connection to leave the connection writable and succeed on write. Updated `Db.readTx` to read `PRAGMA query_only` inside the deferred transaction and only toggle `ON`/`OFF` when it was not already enabled. Added a regression test in `packages/db/src/repos.test.ts` (passes on both `unit` and `db-wasm`).
2. **`PRAGMA query_only` statement-cache expiration trade-off (Medium, documented):** `Db.readTx` inherits Plan 569's `PRAGMA query_only` toggle, which expires SQLite's compiled statements when enabled/disabled (an in-memory microbenchmark with no WAL contention or `InstantSearch` showed ~38 µs overhead on Node for five follow-up cached queries). Kept Plan 569's write-guard invariant intact; the win is eliminating `BEGIN IMMEDIATE` write-lock contention, `flushSearchOutbox`, `body_captures`, `InstantSearch.notify()`, and `onCommitted` callbacks on idle sync passes.
3. **Deduplicating the IMAP rebuild loop in `replaceFolders` (`packages/db/src/folders.ts`, Medium):** switched the IMAP rebuild loop from raw `folders` to deduplicated `normalized` so a shadowed duplicate key with aliases cannot queue a rebuild job that erases carried memberships. Added a regression test in `packages/db/src/repos.test.ts` (`packages/idb/src/folders.ts` was left untouched per scope).
4. **IDB `ops.by("state", "queued")` cross-account queued backlog trade-off (Low, documented):** noted in "Left out"; matches Plan 570's uniform `state` index pattern without adding an IDB schema index.
5. **Flushing seeded IDB ops before idle measurement (`packages/idb/src/idb.store.test.ts`, Low):** seeded the 500 `succeeded` ops via `store.command(...)` before spying, and added an explicit assertion of `0` `readwrite` IndexedDB transactions during idle `resumeResolved()`.
6. **Mid-`readTx` WAL commit interleaving (`packages/db/src/repos.test.ts`, Low):** added a test committing an external WAL write inside `readTx` between `SELECT ... FROM folders` and `db.dataVersion()`, proving the deferred snapshot stays pinned and `db.tx()` re-reads under the write lock.
7. **Direct `db.readTx` spy for nested/rebuild bypasses (`packages/db/src/repos.test.ts`, Low):** added `vi.spyOn(db, "readTx")` asserting 0 calls when `rebuild.length > 0` or nested inside an outer `db.tx()`.
8. **Metric labeling and `resumeResolved` `onCommitted` note (`docs/plans/572-idle-folders-and-resume-resolved.md`, Low):** relabeled `onCommitted checkpoint wakes` to `onCommitted listener invocations` and noted that `resumeResolved`'s standalone `db.get(...)` pre-check still triggers one `onCommitted` callback.
