# Plan 569: Read-only SQLite transactions (`Db.readTx`)

- **Status:** built 2026-12-25.
- **Builds on:** plan 360 (thread open & batch body selection), plan 565 (`lastDatesByEmail`).

## The request (verbatim)

> Trim what costs money or makes users wait.

## What was wasted

`Db` (`packages/db/src/sqlite.ts`) only exposed `db.tx()`, which unconditionally starts every top-level transaction with `BEGIN IMMEDIATE` (acquiring SQLite's RESERVED write lock), runs every `beforeCommit` hook (`flushSearchOutbox` -> `SELECT 1 FROM search_dirty LIMIT 1`), runs `COMMIT`, runs every `afterCommit` hook (`SELECT 1 FROM body_captures WHERE owned=0 AND ready=1 LIMIT 1` and `InstantSearch.notify()`, which sets `pending = true`, wakes the settle loop, and reads `search_state`), and fires `onCommitted` listeners (waking the WAL checkpoint worker).

Pure-read hot paths executed inside `db.tx()` anyway to get a consistent snapshot:
- Every conversation open (`threads.get` -> `withBodySelection` in `packages/db/src/body-parts.ts`).
- Every search keystroke (`searchPage` in `packages/db/src/sql-store.ts`, plus `withBodyMatches` on the FTS5 fallback — paying **two** `BEGIN IMMEDIATE` write-lock transactions and commit-hook cycles per FTS5 search).
- `prepareReadyPhrase` and `lastDatesByEmail` in `packages/db/src/sql-store.ts`.
- Read-only callers of `withBodySelection` and `withBodyMatches`: `autocomplete` sent-body reads, `askMatching`, `categorize.countScope` / `resolveScope`, `filters.preview` / `matchWindow` / `matchMessages`, `folderExport.body`, `hydrateBody`, and `debug.snapshot`.

## Design

1. **`Db.readTx<T>(fn: () => T): T` and write guards (`packages/db/src/sqlite.ts`):**
   - Track `private txMode: "none" | "write" | "read" = "none"`.
   - At top level (`txDepth === 0`), `readTx` runs `BEGIN DEFERRED`, sets `txMode = "read"`, increments `txDepth`, executes `fn()` (rejecting `Promise` return values), runs `COMMIT` (or `ROLLBACK` on throw when open and still in a transaction), resets `txDepth` and `txMode` in `finally`, and fires **zero** `beforeCommit`, `afterCommit`, or `committed` hooks.
   - When nested (`txDepth > 0`, inside either an outer `tx()` or an outer `readTx()`), `readTx` runs `fn()` inline (still rejecting `Promise` return values) without opening a savepoint or altering `txMode`.
   - Guard against silent deferred-to-write upgrades while a top-level `readTx` is active: `tx()`, `run()`, and `exec()` all throw immediately when `txMode === "read"`, and `PRAGMA query_only = ON` (restored to `OFF` in `finally`) blocks statement-level writes (`db.prepare(...).run()`, cached statement handles, and DML `RETURNING` through `get`/`all`), causing `readTx` to roll back cleanly and restore `txDepth = 0` and `txMode = "none"`.
   - Observe rejected `Promise` returns (`result.catch(() => {})`) before throwing the synchronous-callback error in both `tx()` and `readTx()` so an async caller mistake never emits an `unhandledRejection`.
   - In `tx()`, set `txMode = "write"` at `depth === 0` after `BEGIN IMMEDIATE` succeeds and reset `txMode = "none"` in `finally`.
2. **Invert writing callers of `withBodyMatches` (`packages/db/src/sql-store.ts`):**
   - `sync.ingest` and `sync.setBody` previously nested `this.db.tx(...)` inside `withBodyMatches(...)`. Invert both to `this.db.tx(() => withBodyMatches(this.db, matches, () => { ... }))` so `withBodyMatches`'s `db.readTx` runs inline inside the outer `BEGIN IMMEDIATE` write transaction (also removing a redundant `SAVEPOINT sp1`), preserving all write commit hooks (`flushSearchOutbox`, `body_captures`, `InstantSearch.notify()`, `onCommitted`).
   - Audited every other caller of `withBodySelection` and `withBodyMatches` across `packages/` and `apps/`: all are strictly read-only.
3. **Switch pure-read callers from `db.tx` to `db.readTx`:**
   - `packages/db/src/body-parts.ts`: `withBodySelection`, `withBodyMatches`.
   - `packages/db/src/sql-store.ts`: `prepareReadyPhrase` (2 blocks), `searchPage`, `lastDatesByEmail`.

No database migration, no billing/auth change, no deleting data, and no copy change.

## Before and after

Measured on a synthetic 20-thread SQLite fixture (`packages/db/src/read-tx.test.ts`), instrumenting `conn.exec`, `db.get`, and `InstantSearch.notify()` across 10 calls of each workload:

| Workload | Metric | Before | After |
|---|---|---:|---:|
| 10× `threads.get` (`InstantSearch` on) | `BEGIN IMMEDIATE` | 10 | 0 |
| 10× `threads.get` (`InstantSearch` on) | `BEGIN DEFERRED` | 0 | 10 |
| 10× `threads.get` (`InstantSearch` on) | `flushSearchOutbox` (`search_dirty`) | 10 | 0 |
| 10× `threads.get` (`InstantSearch` on) | `body_captures` afterCommit | 10 | 0 |
| 10× `threads.get` (`InstantSearch` on) | `InstantSearch.notify()` | 10 | 0 |
| 10× `threads.searchText` (`InstantSearch` ready) | `BEGIN IMMEDIATE` | 10 | 0 |
| 10× `threads.searchText` (`InstantSearch` ready) | `BEGIN DEFERRED` | 0 | 10 |
| 10× `threads.searchText` (`InstantSearch` ready) | `flushSearchOutbox` (`search_dirty`) | 10 | 0 |
| 10× `threads.searchText` (`InstantSearch` ready) | `body_captures` afterCommit | 10 | 0 |
| 10× `threads.searchText` (`InstantSearch` ready) | `InstantSearch.notify()` | 10 | 0 |
| 10× `threads.searchText` (FTS5 fallback, `InstantSearch` on / `is:bulk`) | `BEGIN IMMEDIATE` | 20 | 0 |
| 10× `threads.searchText` (FTS5 fallback, `InstantSearch` on / `is:bulk`) | `BEGIN DEFERRED` | 0 | 20 |
| 10× `threads.searchText` (FTS5 fallback, `InstantSearch` on / `is:bulk`) | `flushSearchOutbox` (`search_dirty`) | 20 | 0 |
| 10× `threads.searchText` (FTS5 fallback, `InstantSearch` on / `is:bulk`) | `body_captures` afterCommit | 20 | 0 |
| 10× `threads.searchText` (FTS5 fallback, `InstantSearch` on / `is:bulk`) | `InstantSearch.notify()` | 20 | 0 |
| 10× `threads.searchText` (FTS5 fallback, `InstantSearch` off) | `BEGIN IMMEDIATE` | 20 | 0 |
| 10× `threads.searchText` (FTS5 fallback, `InstantSearch` off) | `BEGIN DEFERRED` | 0 | 20 |
| 10× `threads.searchText` (FTS5 fallback, `InstantSearch` off) | `flushSearchOutbox` (`search_dirty`) | 20 | 0 |
| 10× `threads.searchText` (FTS5 fallback, `InstantSearch` off) | `body_captures` afterCommit | 20 | 0 |
| 10× `threads.searchText` (FTS5 fallback, `InstantSearch` off) | `InstantSearch.notify()` | 0 | 0 |

Reproduce the regression assertions on both `node:sqlite` (`unit`) and `SQLite-WASM` (`db-wasm`):

```bash
pnpm exec vitest run --project unit --maxWorkers=3 packages/db/src/read-tx.test.ts
pnpm exec vitest run --project db-wasm --maxWorkers=3 packages/db/src/read-tx.test.ts
```

## Tests

- `packages/db/src/read-tx.test.ts` (runs on both `unit` and `db-wasm`):
  1. `Db.readTx` mechanics: 0-query, read queries (`inTransaction === true`, `autocommit === false`), nested `readTx`, `readTx` inside outer `tx()` preserving write capability and outer commit hooks, `readonly: true` connections, clean `ROLLBACK` on throw (0-query and after `SELECT`), and Promise rejection (including rejected `Promise` callbacks in both `readTx` and `tx` without emitting `unhandledRejection`).
  2. Write guards: `db.readTx` throws on `db.tx()`, `db.run()`, `db.exec()`, cached/fresh `db.prepare(...).run()`, and DML `RETURNING` / bare DML through `db.get`/`db.all` (including inside nested `readTx`), rolls back cleanly with `PRAGMA query_only` restored to `OFF`, 0 rows written, 0 hooks fired, and subsequent `db.tx()` working.
  3. Read-path counts: 10× `threads.get`, 10× `threads.searchText` (`InstantSearch` ready, FTS5 fallback with `InstantSearch` on, FTS5 fallback with `InstantSearch` off), and `threads.lastDatesByEmail` all execute 0 `BEGIN IMMEDIATE`, 0 `search_dirty`, 0 `body_captures` afterCommit checks, and 0 `InstantSearch.notify()` wakeups.
  4. Write-path parity: inline-body `sync.ingest` and `sync.setBody` isolate the exact single publication `BEGIN IMMEDIATE` (0 extra `withBodyMatches` savepoints, 1 `flushSearchOutbox`, 1 `body_captures`, 1 `InstantSearch.notify()`) and verify `InstantSearch` indexes the updated body token; segmented-body `sync.ingest` and `sync.setBody` with an enabled body filter exercise `withBodyMatches` + `terno_part_match`; and an injected `beforeCommit` failure verifies atomic publication rollback.
  5. Native WAL two-connection snapshot isolation (`node-sqlite`): commits from a second connection between `isCurrentStamp` and `bodyReadReferences` inside `threads.get`'s `readTx`, proving the first read stays internally consistent on the pinned deferred snapshot and the next read observes the external commit.
- Existing suites verified:
  - `unit` (`node:sqlite`): `sqlite.test.ts`, `body-capture.test.ts`, `exact-body-parts.int.test.ts`, `exact-body-revision.int.test.ts`, `exact-body-search.int.test.ts`, `thread-read-cache.test.ts`, `instant-store.test.ts`, `search.test.ts`, `s48-ready-search.int.test.ts`, and `store.conformance.test.ts -t "search|body|drafts"`.
  - `db-wasm` (`SQLite-WASM`, where `vitest.config.ts` excludes `sqlite.test.ts` and `instant-store.test.ts`): `read-tx.test.ts`, `body-capture.test.ts`, `exact-body-parts.int.test.ts`, `exact-body-revision.int.test.ts`, `exact-body-search.int.test.ts`, `thread-read-cache.test.ts`, `search.test.ts`, `s48-ready-search.int.test.ts`, and `store.conformance.test.ts -t "search|body|drafts"`.

## Left out

- Changing `Db.ran()` for standalone `db.get`/`db.all` outside transactions (kept untouched so `RETURNING` standalone writes continue to wake the checkpoint worker).
- Collapsing the two `readTx` calls on FTS5 fallback inside `searchPage` (separate control-flow change; both are now cheap `BEGIN DEFERRED` reads with zero commit hooks).
- Auditing write-path `db.tx` calls outside pure-read snapshots.

## Revisions after the Codex review

Codex (`gpt-6.3-astra`) reviewed the diff against `origin/main` and reported 0 High, 3 Medium (1 pre-existing), and 4 Low findings:

1. **Statement-level write bypasses inside `readTx` (`packages/db/src/sqlite.ts`, Medium):** enabled `PRAGMA query_only = ON` inside top-level `readTx()` (restored to `OFF` in `finally`), blocking `db.prepare(...).run()`, pre-prepared cached handles, and DML `RETURNING` / bare DML through `db.get`/`db.all` at SQLite's engine level. Added regression tests covering all bypasses in `packages/db/src/read-tx.test.ts`.
2. **Unhandled rejection on rejected async callbacks (`packages/db/src/sqlite.ts`, Medium):** attached `result.catch(() => {})` before throwing the synchronous-callback error in `Db.tx()` and both paths of `Db.readTx()`. Added regression test verifying 0 `unhandledRejection` events in `packages/db/src/read-tx.test.ts`.
3. **`lastDatesByEmail` mixed revisions after exhausting `MAX_RESTARTS` (`packages/db/src/sql-store.ts`, Medium, pre-existing on `origin/main`):** pre-existing Plan 565 retry-budget interleaving (requires 3 consecutive writes interleaving with fallback slices); left out of Plan 569's scope and tracked here rather than widening this change.
4. **Isolating publication tx & verifying `setBody` body search (`packages/db/src/read-tx.test.ts`, Low):** added inline-body `sync.ingest` and `sync.setBody` assertions checking exact `1` `BEGIN IMMEDIATE` / `0` savepoints / `1` hook count, searched for the new body token (`"freshunique"` / `"inlinebodytoken"`), and added an injected `beforeCommit` rollback test.
5. **Native WAL two-connection deferred-snapshot concurrency test (`packages/db/src/read-tx.test.ts`, Low):** added a two-connection WAL test committing externally between `isCurrentStamp` and `bodyReadReferences` inside `threads.get`.
6. **Clarifying `onCommitted` vs transaction commit hooks (`packages/db/src/read-tx.test.ts`, Low):** narrowed test wording to transaction commit hooks and documented that standalone reads still trigger `Db.ran()` -> `onCommitted`.
7. **Docstrings & plan accuracy (`packages/db/src/sqlite.ts`, `docs/plans/569-sqlite-read-tx.md`, `360`, `565`, Low):** updated `onBeforeCommit`/`onCommit`/`onCommitted` docstrings to scope them to write transactions (`tx()`), separated `unit` vs `db-wasm` verification matrices in Plan 569, updated Plan 360 line 56, and qualified Plan 565's historical pre-569 measurements.
