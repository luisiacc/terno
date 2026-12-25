# 563. Batched summary-line reads for What matters and People

- **Status:** built 2026-12-25.
- **Builds on:** plan 132 (AI summaries & `sourceStamp`), plan 204 (`SUMMARY_LINES_MAX`), plan 211 (per-account AI gate), plan 281 (People's "Last time" via `summaryLine`).

## The request

> Trim what costs money or makes users wait.

## What was wasted

`TodayService.list()` (`packages/backend/src/today.ts`) fetches summary lines for up to `SUMMARY_LINES_MAX = 100` waiting rows by calling `this.summaryLine(id)` once per thread in `Promise.all(...)`. Each `summaryLine(threadId)` (also called by `PeopleService.person()` for the contact card's "Last time") executed:

1. `store.aiSummaries.get(threadId)` — up to 100 per-thread queries.
2. When `state === "ready"` and `bodyJson` was present, `store.aiSummaries.sources(threadId)` (`packages/db/src/ai-summaries.ts`, `packages/idb/src/ai-summaries.ts`), which ran:
   - `SELECT ... FROM threads WHERE id = ?`
   - A 22-column `SELECT ... FROM messages m LEFT JOIN body_heads h ...` with correlated subqueries (`ai_new_mail`, `OWN_SENDER_SQL`) and an `ORDER BY m.date, messageKey, m.id`
   - `SELECT id, lower(email) AS email FROM accounts` (repeated up to 100 times per `today.list`)
   - `correspondents` lookups and `repairAddresses(addressesOf(to_json/cc_json))` JSON parsing on every message.

Yet `summaryLine()` only needed `row.state === "ready"`, `row.bodyJson`, thread existence, `sources.stamp === row.sourceStamp`, and `this.b.gate.ai(accountId)`.

## Design

- **`MailStore["aiSummaries"].readyBodies(threadIds)` (`packages/store/src/mail-store.ts`, `packages/store/src/ai-summaries.ts`)**:
  - Returns `Promise<Map<number, ReadySummaryBody>>` (`{ accountId: number; bodyJson: string }`) containing only threads that still exist, have a `ready` summary with non-null `body_json` and `source_stamp`, and whose current live-source stamp (`sourceStamp(...)` over non-draft, non-trash messages) matches `source_stamp`.
  - Deduplicates input ids and returns an empty `Map` with 0 queries for `[]`.
  - **SQLite (`packages/db/src/ai-summaries.ts`, `packages/db/src/sql-store.ts`)**:
    - Filters input ids with `Number.isSafeInteger` and deduplicates before querying (0 queries for `[]`).
    - Query 1 drives from `json_each(?)` via `CROSS JOIN ai_summaries s ON s.thread_id = j.value WHERE s.state = 'ready' AND s.body_json IS NOT NULL AND s.source_stamp IS NOT NULL`, reading `threads.account_id` through a correlated scalar subquery `(SELECT t.account_id FROM threads t WHERE t.id = s.thread_id)` so SQLite uses primary-key lookups on both `ai_summaries` and `threads` even under stale 1-row `sqlite_stat1` statistics. Rows with `account_id === null` (missing thread) are excluded before Query 2; returns an empty `Map` immediately (1 query total) if 0 live ready rows match.
    - Query 2 runs only for matching live `thread_id`s: `FROM json_each(?) j CROSS JOIN messages m INDEXED BY messages_thread ON m.thread_id = j.value WHERE m.is_draft = 0 AND m.is_trash = 0`, reading `body_heads.capture_id` through a correlated scalar subquery `(SELECT h.capture_id FROM body_heads h WHERE h.message_id = m.id)` so `body_heads` also stays on `INTEGER PRIMARY KEY` under stale statistics. Groups rows by `thread_id` and compares `sourceStamp(byThread.get(id) ?? [])` against `source_stamp` (preserving exact 0-live-message stamp semantics).
  - **IndexedDB (`packages/idb/src/ai-summaries.ts`, `packages/idb/src/store.ts`)**:
    - Inside one `this.read(...)`, ignores non-safe-integer ids and looks up `ai_summaries.get(id)` and `threads.get(id)` per deduplicated id; only for ready rows does it read `messages.by("fk_thread_id", id)` (`!is_draft && !is_trash`) + `body_heads.get(m.id)` and verify `sourceStamp(...) === row.source_stamp`. Never scans `.all()`.
- **`TodayService` (`packages/backend/src/today.ts`)**:
  - Added `leadOfBodyJson(bodyJson)` wrapping `JSON.parse` in `try/catch` and applying `summaryLead(...)`, so malformed or empty `body_json` yields `undefined` instead of throwing.
  - **`list()`**: filters `lined` upfront with `this.b.gate.ai(t.accountId)` and deduplicates (`[...new Set(...)]`). Calls `store.aiSummaries.readyBodies(allowed)` once (0 calls when `allowed.length === 0`), re-checks `this.b.gate.ai(entry.accountId)` after the await, and maps each waiting row to its summary lead.
  - **`summaryLine(threadId)`**: reuses `readyBodies([threadId])`, `this.b.gate.ai(entry.accountId)`, and `leadOfBodyJson(entry.bodyJson)` so `PeopleService.person()` also avoids `aiSummaries.sources()`.

## Before and after

Measured on a synthetic SQLite fixture with 50 waiting threads (25 with ready summaries, 25 without) during `today.list([])`:

| Metric | Before | After |
|---|---:|---:|
| `store.aiSummaries.get` calls | 50 | 0 |
| `store.aiSummaries.sources` calls | 25 | 0 |
| `store.aiSummaries.readyBodies` calls | 0 | 1 |
| Summary-line SQL statements | 125 | 2 |
| Total SQL statements during `today.list` | 148 | 25 |

Reproduce the regression assertions and query-plan checks with:

```bash
pnpm exec vitest run --project unit --maxWorkers=3 \
  packages/db/src/ai-summaries.test.ts \
  packages/idb/src/idb.store.test.ts \
  packages/backend/src/today.test.ts \
  packages/db/src/store.conformance.test.ts \
  packages/idb/src/idb.conformance.test.ts \
  -t "plan 563"
```

## Tests

- `packages/store/src/conformance/ai-summaries.ts` (runs on SQLite and IndexedDB): verifies `readyBodies` returns matching ready summaries across multiple accounts, deduplicates input ids, excludes `pending`/`failed`/deleted/unknown threads, invalidates on new message, `bodyState` change, body replacement, and trashing all live messages, ignores draft and trashed messages in stamp calculation, and handles `[]`.
- `packages/db/src/ai-summaries.test.ts` (runs on Node SQLite and SQLite WASM): verifies 0 queries for `[]`, 1 query when no ready summaries match, 2 queries when ready summaries exist; verifies direct `body_tail_norm`, `body_heads.capture_id`, `body_json = NULL`, `source_stamp = NULL`, and missing-thread (`JOIN threads`) exclusions; verifies `EXPLAIN QUERY PLAN` uses `PRIMARY KEY` on `ai_summaries`, `INTEGER PRIMARY KEY` on `threads`, `INDEX messages_thread` on `messages`, and `INTEGER PRIMARY KEY` on `body_heads` both before and after `ANALYZE`.
- `packages/idb/src/idb.store.test.ts`: verifies IndexedDB `readyBodies` uses `messages.by("fk_thread_id", id)` only for threads with ready summaries, never scans `.all()` on `ai_summaries`, `messages`, or `threads`, and does 0 index lookups for `[]`.
- `packages/backend/src/today.test.ts`: verifies `today.list` with 30 ready waiting threads makes 0 `get`/`sources` calls and 1 `readyBodies` call (2 SQL statements inside `readyBodies`); verifies the 50-thread (25 ready / 25 without) fixture stays at bounded total SQL; verifies `gate.ai(accountId)` filtering (both mixed-account and all-off 0-call cases); verifies `summaryLine(threadId)` and `today.list` reuse `readyBodies`, enforce `gate.ai`, and handle invalid JSON without throwing.

## Left out

- **Other `aiSummaries.sources()` callers (`summaries.ts`, `writing.ts`)**: those genuinely need message metadata (senders, recipients, read flags, spam/trash flags, `markedAt`) for prompt construction or `viewOf`; left untouched.
- **`waitingPage`'s own `ai_summaries` check (`packages/db/src/today.ts`)**: already a single batched `json_each` query; left untouched.
- No database migration, no billing/auth changes, no deleting data, no copy changes.

## Revisions after the Codex review

Codex reviewed `git diff origin/main` against this plan and reported 1 High, 2 Medium, and 4 Low findings. Five were addressed with regression tests and two pre-existing rare mid-flight interleavings were left out:

1. **Stale SQLite `ANALYZE` statistics degrading joins to repeated scans (`packages/db/src/ai-summaries.ts`, High):** fixed by reading `threads.account_id` and `body_heads.capture_id` via correlated scalar subqueries instead of `CROSS JOIN threads` / `LEFT JOIN body_heads`, keeping primary-key searches on both Node SQLite and SQLite-WASM even when `sqlite_stat1` records 1 row before the mailbox grows. Added a 1-row-`ANALYZE` + growth + `resetStatements()` regression test with populated `body_heads` in `packages/db/src/ai-summaries.test.ts`.
2. **Disabling account AI during list assembly (`itemsOf`/`history`/`digestRow`) (`packages/backend/src/today.ts`, Medium — skipped):** pre-existing rare interleaving also present on `origin/main` (already applies to projected dated/promise items too; `today.list` already re-checks `gate.ai` before and after `readyBodies`).
3. **Enabling global `hideAi` while `readyBodies()` is in flight (`packages/backend/src/today.ts`, `packages/backend/src/people.ts`, Medium — skipped):** pre-existing rare interleaving also present on `origin/main`; avoiding extra `readSettings` reads on every `summaryLine` call keeps `people.person` lean.
4. **Malformed non-integer IDs diverging across SQLite vs IndexedDB (`packages/db/src/ai-summaries.ts`, `packages/idb/src/ai-summaries.ts`, Low):** fixed by filtering with `Number.isSafeInteger` in both stores and asserting parity on `[id, String(id), true, NaN, 1.5]` in store conformance.
5. **Conformance test did not independently prove `state === "ready"` filtering (`packages/store/src/conformance/ai-summaries.ts`, Low):** added `pending` and `failed` fixtures that retain both non-null `body_json` and a matching `source_stamp`.
6. **Positive zero-live-message and multi-message date-vs-ID order cases (`packages/store/src/conformance/ai-summaries.ts`, Low):** added a draft-only thread matching `sourceStamp([])` and a multi-message thread whose message dates run opposite to message IDs.
7. **Arbitrary `30 ms` sleep in SQL-count tests (`packages/backend/src/today.test.ts`, Low):** switched the 30-thread and 50-thread SQL-count tests to deterministic `setup({ provider: "none" })` + `setSetting(..., digest: true)` with no background scan or sleep.
