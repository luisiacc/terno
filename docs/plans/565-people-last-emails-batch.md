# Plan 565: Batch `people.lastEmails` via `store.threads.lastDatesByEmail`

- **Status:** built 2026-12-25.
- **Builds on:** plan 281 (People), plan 287 (People filters).

## The request (verbatim)

> Trim what costs money or makes users wait.

## What was wasted

Loading or scrolling the People screen calls `people.lastEmails` (`packages/backend/src/people.ts`) for up to `PEOPLE_LAST_MAX = 60` visible addresses. Previously, `PeopleService.lastEmails` looped over `new Set(emails)` and called `store.threads.searchText({ query: email, place: "all", limit: 1, accountIds })` once per address. For 60 distinct addresses (30 matched, 30 unmatched), that paid:

1. **120 redundant scope queries**: `resolveQuery` → `loadScope` ran `SELECT id, email, display_name FROM accounts` and `SELECT id, name FROM categories` 60 times each.
2. **60 `bodyCommand` entries and 60–120 SQLite transactions** (plus 180 `search_state` queries and 120–360 commit-hook / `body_protocol` checks).
3. **60 unused `pendingBodies` queries**: `SELECT count(*) AS c FROM (SELECT 1 FROM messages WHERE body_state != 'full' LIMIT ?)` on SQLite (and a separate non-early `read()` waiting for `messages` on IndexedDB) — discarded on every iteration.
4. **30–60 full `SUMMARY_COLUMNS` hydrations**: even on the `InstantSearch` RAM fast path, every matched email ran `summariesInOrder` (20 columns plus `has_spam` and `thread_categories` correlated subqueries), and on the FTS5 fallback path all 60 emails ran `SUMMARY_COLUMNS` with `LIMIT 2` — solely to read `items[0]?.lastDate` and discard the rest.

## Design

- **Store contract (`packages/store/src/mail-store.ts`)**: add `threads.lastDatesByEmail(emails: readonly string[], o: { accountIds?: readonly number[]; now: number }): Promise<Record<string, number>>`, returning `email -> lastDate` for matched emails (`place: "all"` — Spam and Trash excluded unless named in the query) and omitting unmatched emails, with exact parity to `searchText({ query: email, place: "all", limit: 1, accountIds, now })`.
- **`InstantSearchEngine.lastDate(threadId)` (`packages/store/src/instant/engine.ts`)**: O(1) accessor reading `this.thrDate[t]` when the thread exists at the engine's current revision (`T_EXISTS`). Verified against `recomputeThreads` (`packages/db/src/ingest.ts`, `packages/idb/src/mail.ts`), `THREAD_DOC` / `threadDoc`, compaction, and snapshot serialization: whenever `InstantSearch.at(revision)` returns a current engine, `thrDate` equals `threads.last_date` identically.
- **SQLite (`packages/db/src/sql-store.ts`)**:
  1. Deduplicate `emails`; return `{}` immediately with 0 SQL statements when empty.
  2. Inside one `bodyCommand` and initial `db.tx` (updated to `db.readTx` / `BEGIN DEFERRED` in plan 569), capture `revision`, call `loadScope(this.db)` **once**, resolve every email with `parseSearch(email, now)` + `resolveSearch(..., { place: "all", accountIds }, scope)`, and discard `impossible` queries immediately so they never enter FTS5 or segmented-body preparation.
  3. **InstantSearch fast path**: when `this.instant?.at(revision)` is current and `instantCovers(entry.search)` holds, run `ram.search({ search: entry.search, limit: 1 }, revision)` and read `ram.lastDate(tid)` directly in RAM — 0 `SUMMARY_COLUMNS`, 0 `pendingBodies`, and 0 FTS5 queries for ordinary address/header queries. Extracted `prepareReadyPhrase` with a **per-query** prepared phrase cache (never shared across different queries' candidate populations) so `ReadyPhraseRequired` on segmented `body_heads` behaves identically to `searchPage`, including `STALE` rejection on concurrent writes.
  4. **Fallback path** (when `InstantSearch` is not ready or `!instantCovers`, e.g. `is:bulk`): run `runSearch<{ last_date: number }>(this.db, entry.search, undefined, "t.last_date", 1)` in bounded slices of 10 queries (`FALLBACK_SLICE = 10`), yielding via `yieldTo()` between slices so SQLite's transaction is never held across all 60 lookups (historically `BEGIN IMMEDIATE`; switched to `db.readTx()` / `BEGIN DEFERRED` in plan 569) and segmented-body `prepareBodyMatches` memory stays bounded per slice. Each slice rechecks `this.instant?.at(revision)` and immediately drains remaining covered queries from RAM if `InstantSearch` catches up mid-batch; a concurrent write between slices triggers a clean restart (up to 2 times) so mixed batches stay revision-consistent. Slices without `field === "text"` terms skip `prepareBodyMatches` / `body_protocol` entirely.
- **IndexedDB (`packages/idb/src/store.ts`)**:
  1. Deduplicate `emails`; return `{}` immediately with 0 table reads when empty.
  2. Inside one `bodyCommand` and one `this.early(...)` read, load `accounts` and `categories` **once**, resolve all emails (discarding `impossible` queries), and answer covered queries via `ram.search({ search, limit: 1 }, revision)` + `ram.lastDate(tid)` — 0 `summariesInOrder`, 0 `pendingBodies`, 0 `scan`, 0 non-early `read()`.
  3. For remaining queries (when `InstantSearch` is not ready or `!instantCovers`), recheck `this.instant?.at(revision)` between scans so catching up mid-batch immediately switches all remaining covered queries to RAM; run `this.scan({ search, limit: 1 }, (ids, at) => ..., undefined, 0)` (capping `scanPage`'s final thread walk at 1 match, 0 `summariesInOrder`, 0 `pendingBodies`), and restart cleanly (up to 2 times) if a concurrent write changes the revision mid-batch.
- **Backend (`packages/backend/src/people.ts`)**: update `PeopleService.lastEmails` to deduplicate `emails`, short-circuit on empty input, call `store.threads.lastDatesByEmail` once, and fill `0` for omitted (unmatched) addresses using `Object.hasOwn` / `Object.defineProperty` (safe for prototype property names).

No database migration, no billing/auth change, no deleting data, and no copy change.

## Before and after

Measured on a synthetic SQLite fixture via `client.call("people.lastEmails", { emails })` with 60 distinct addresses (30 matched, 30 unmatched), instrumenting `sqlDb(backend.store)` (`get`, `all`, `run`, `exec`) plus `db.tx` transaction-control statements (`BEGIN IMMEDIATE` / `COMMIT`):

| Mode | Metric | Before | After |
|---|---|---:|---:|
| `InstantSearch` ready | `loadScope` (`accounts` + `categories`) | 120 | 2 |
| `InstantSearch` ready | `pendingBodies` queries | 60 | 0 |
| `InstantSearch` ready | `SUMMARY_COLUMNS` queries | 30 | 0 |
| `InstantSearch` ready | `search_state` queries | 180 | 1 |
| `InstantSearch` ready | Store wrapper SQL (`get`/`all`/`run`/`exec`) | 510 | 5 |
| `InstantSearch` ready | Store SQL incl. `BEGIN IMMEDIATE`/`COMMIT` | 630 | 7 |
| `InstantSearch` ready | Total wrapper SQL (`people.lastEmails` RPC) | 518 | 13 |
| `InstantSearch` off (FTS5) | `loadScope` (`accounts` + `categories`) | 120 | 2 |
| `InstantSearch` off (FTS5) | `pendingBodies` queries | 60 | 0 |
| `InstantSearch` off (FTS5) | `SUMMARY_COLUMNS` queries | 60 | 0 |
| `InstantSearch` off (FTS5) | `search_state` queries | 180 | 6 |
| `InstantSearch` off (FTS5) | `body_protocol` queries | 120 | 0 |
| `InstantSearch` off (FTS5) | Store wrapper SQL (`get`/`all`/`run`/`exec`) | 840 | 140 |
| `InstantSearch` off (FTS5) | Store SQL incl. `BEGIN IMMEDIATE`/`COMMIT` | 1,080 | 152 |
| `InstantSearch` off (FTS5) | Total wrapper SQL (`people.lastEmails` RPC) | 851 | 151 |

Note: the RPC totals above are historical measurements from plan 565 (before plan 569 switched `lastDatesByEmail` to `db.readTx()` / `BEGIN DEFERRED`, eliminating the `BEGIN IMMEDIATE` lock and commit-hook checks). They include 8 (`InstantSearch` ready) and 11 (`InstantSearch` off) statements from `today.offered()` (`settings`, `secrets`, and initial `accounts` check). In FTS5 fallback mode, the 60 queries ran across 6 bounded slices of 10 (`6 × BEGIN IMMEDIATE/COMMIT` = 12 tx-control statements, 6 `search_state`, 12 commit-hook checks, 2 `loadScope`, 120 FTS statements) so the transaction was released and `InstantSearch` readiness was rechecked every 10 queries.

Reproduce the regression assertions with:

```bash
pnpm exec vitest run --project unit --maxWorkers=3 \
  packages/backend/src/people.test.ts \
  packages/db/src/instant-store.test.ts \
  packages/idb/src/idb.store.test.ts \
  packages/db/src/store.conformance.test.ts \
  packages/idb/src/idb.conformance.test.ts \
  -t "plan 565"
```

## Tests

- `packages/store/src/conformance/search-state.ts` (runs on SQLite, IndexedDB exact scan, and IndexedDB instant index caught up via `packages/idb/src/idb.conformance.test.ts`): verifies `lastDatesByEmail` returns identical `Record<string, number>` to `searchText({ query: email, place: "all", limit: 1, accountIds, now })` across empty input, normal emails, duplicates, unmatched emails, spam/trash exclusion by default and explicit `in:spam`/`in:trash` overrides, `accountIds` filtering, spaces, quotes, negation (`-foo`), `from:x`, `account:nonexistent`, `is:bulk` (mixed instant + fallback), and both matched and unmatched prototype property names (`constructor`, `__proto__`, `toString`). In caught-up IDB instant mode, `indexAnswers` asserts `scan` is never called for covered batches.
- `packages/db/src/instant-store.test.ts`: verifies 60-email batching (30 matched, 30 unmatched) for both `instantSearch: true` and `instantSearch: false` (2 scope queries, 0 `pendingBodies`, 0 `SUMMARY_COLUMNS`, 0 `body_protocol`, 0 SQL queries on `[]`, ≤ 5 statements / 0 FTS queries when instant is ready, ≤ 140 statements across 6 bounded slices when off); instant-ready parity across mixed `is:bulk`, operators, `accountIds`, spam/trash, and matched prototype keys; per-query `ReadyPhraseRequired` candidate cache isolation across forward and reverse batch orders; discarding impossible queries before segmented-body preparation (0 `body_parts` / `body_captures` / `body_protocol` reads); mid-batch fallback-to-RAM switch when `InstantSearch` catches up; and `STALE` rejection on concurrent writes during phrase preparation.
- `packages/idb/src/idb.store.test.ts`: verifies IndexedDB `lastDatesByEmail` loads `accounts` and `categories` once, makes 0 `pendingBodies` (`messages.count`) and 0 summary-hydration (`messages.by`) calls, makes 0 `scan` calls and 1 `early` read when instant is ready, switches remaining addresses to RAM mid-batch once `InstantSearch` catches up (1 scan instead of 60), and restarts cleanly on concurrent writes during a mixed `is:bulk` scan so dates never mix incompatible revisions.
- `packages/backend/src/people.test.ts`: verifies `people.lastEmails` calls `store.threads.lastDatesByEmail` once and `store.threads.searchText` 0 times, matches expected dates/zeros across 60 emails in both `instantSearch: true` and `instantSearch: false` modes with 2 `loadScope` queries, 0 `pendingBodies`, and 0 `SUMMARY_COLUMNS`, deduplicates inputs, short-circuits on empty `filter.accounts`, and handles matched and zero-filled prototype keys (`constructor`, `__proto__`, `toString`).

## Left out

- Changing `PeopleService.person` / `wroteIn`: those fetch full `ThreadSummary` rows (up to 20 per person) for a single opened person page, not 60 date-only lookups.
- Optimizing `today.offered()`'s per-call settings/secrets checks: separate concern outside `lastEmails`.
- Cross-email single-pass FTS5 OR-union when `InstantSearch` is off: complex for arbitrary query strings (`-foo`, `from:x`, `is:bulk`) and unnecessary since `InstantSearch` is the primary steady-state path.

## Revisions after the Codex review

Codex (`gpt-6.3-astra`) reviewed the diff against `origin/main` and reported 1 High, 4 Medium, and 3 Low findings. All 8 were addressed with regression tests:

1. **Per-query `ReadyPhraseRequired` phrase cache (`packages/db/src/sql-store.ts`, High):** replaced the batch-shared `phrases` map with a per-query `entryPhrases` map reset whenever advancing to a new query, so candidate-scoped phrase IDs from one query (e.g. `subject:filter "alpha beta"`) can never poison a subsequent query (`"alpha beta"`). Added forward/reverse order regression test in `packages/db/src/instant-store.test.ts`.
2. **IndexedDB mid-batch InstantSearch catch-up (`packages/idb/src/store.ts`, Medium):** rechecked `this.instant?.at(revision)` inside `early` between scans so once `InstantSearch` catches up during an initial scan, all remaining covered addresses drain from RAM in one `early` read instead of scanning the rest of the batch. Added a 60-address regression test in `packages/idb/src/idb.store.test.ts` verifying 1 scan instead of 60.
3. **IndexedDB revision consistency across mixed RAM + scan batches (`packages/idb/src/store.ts`, Medium):** tracked `batchRev` across `early` and every `scan` result and restarted the batch (up to 2 retries) when a concurrent write advances the revision after earlier queries were answered. Added a concurrent-write regression test (`["is:bulk", "user@rev.test"]`) in `packages/idb/src/idb.store.test.ts`.
4. **Discard impossible queries before fallback & bound segmented-body preparation (`packages/db/src/sql-store.ts`, Medium):** filtered `search.impossible` immediately upon resolution before entering fallback or collecting `bodyTests`, and bounded fallback + `prepareBodyMatches` to slices of 10 queries (`FALLBACK_SLICE = 10`) so peak match-matrix memory stays bounded. Added a 60-query impossible segmented-body regression test in `packages/db/src/instant-store.test.ts`.
5. **Bounded SQLite fallback transactions (`packages/db/src/sql-store.ts`, Medium):** executed FTS5 fallback in slices of 10 queries with `yieldTo()` between slices (releasing `BEGIN IMMEDIATE` and switching remaining covered queries to RAM if `InstantSearch` catches up mid-batch). Added a mid-batch fallback-to-RAM test and bounded fallback statement assertion in `packages/db/src/instant-store.test.ts`.
6. **Plan measurement accuracy (`docs/plans/565-people-last-emails-batch.md`, Low):** reported both `Db`-wrapper counts and transaction-control-inclusive counts (`BEGIN IMMEDIATE`/`COMMIT`), qualified the zero-FTS statement for ordinary address/header queries, and clarified that IndexedDB `limit = 0` caps `scanPage`'s final thread walk.
7. **Test coverage gaps (`search-state.ts`, `instant-store.test.ts`, `idb.store.test.ts`, `people.test.ts`, Low):** added SQLite instant-ready parity coverage across mixed `is:bulk`/operators/`accountIds`/spam-trash/matched prototype keys, matched and zero-filled prototype keys in `people.test.ts`, `messages.by` instrumentation in `idb.store.test.ts`, and `body_protocol` + total statement assertions in `instant-store.test.ts`.
8. **Store contract comment (`packages/store/src/mail-store.ts`, Low):** clarified that `place: "all"` excludes Spam and Trash unless explicitly named in the query (e.g. `in:spam`, `in:trash`), matching `searchText`.
