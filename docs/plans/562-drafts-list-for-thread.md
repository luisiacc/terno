# 562. Thread-scoped draft lookup for Reply Ready and mobile reader

- **Status:** built 2026-12-25.
- **Builds on:** plan 94 (Send Later), plan 144 (prepared replies), plan 215 (Reply Ready cache guard), plan 425 (mobile event scoping), plan 449 (mobile scheduled sends), plan 559 (`readFeatureFlags`).

## The request

> Trim what costs money or makes users wait.

## What was wasted

Opening any conversation triggered two full-table draft scans and a duplicate thread-summary read:

1. **`ReplyService.eligible()` (`packages/backend/src/replies.ts`)**, called on every thread open when Reply Ready is enabled (and twice on `"ready"` cache hits per plan 215):
   - Called `store.threads.summaries([threadId])` twice in two lines — once inside `notMuted(threadId)` and again immediately after.
   - Called `store.drafts.list()`, scanning every row in `drafts` with four `LEFT JOIN`s and copying every draft's full `body_text`, `body_html`, and `attachments_json` just to check `.some((d) => d.thread_id === threadId)`.
2. **Mobile Reader (`apps/mobile/src/screens/reader.tsx`)**, called on every thread open and again on `markRead` / thread change:
   - Called `drafts.list({})`, reading and serializing every unscheduled draft in the mailbox across the RPC bridge only to filter `.filter((d) => d.threadId === threadId)` on the client.

## Design

- **`MailStore["drafts"].listForThread(threadId, options?)` & `list(options?)` (`packages/store/src/mail-store.ts`)**:
  - Added optional `{ unscheduled?: boolean }` to both `list` and `listForThread` so `drafts.list` filters out scheduled drafts in the same atomic store snapshot as the draft read (eliminating both the extra `store.scheduled.list()` query and the race where a concurrent send/edit could resurrect a sent draft or stale revision).
  - **SQLite (`packages/db/src/repos.ts`, `packages/db/src/sql-store.ts`)**: `listDraftsForThread(db, threadId, options)` runs `projectDrafts(db, ...)` with `WHERE d.thread_id = ?` (plus `AND NOT EXISTS (SELECT 1 FROM scheduled_sends s WHERE s.draft_id = d.id)` when `unscheduled` is set) and `ORDER BY d.updated_at DESC, d.id DESC`, then filters `d.thread_id === threadId`. Uses the existing `drafts_thread` index (`SEARCH d USING INDEX drafts_thread (thread_id=?)`) while preserving orphan-draft normalization and matching IndexedDB tie-breaking on equal timestamps.
  - **IndexedDB (`packages/idb/src/mail.ts`, `packages/idb/src/store.ts`)**: `listDraftsForThread(c, threadId, options)` reads through the existing `fk_thread_id` secondary index (`T(c, "drafts").by("fk_thread_id", threadId)`), filters `!T(c, "scheduled_sends").has(d.id)` when `unscheduled` is set, runs the same `projectDraft` normalization inside `this.read(...)`, and filters `d.thread_id === threadId` after normalization.
- **`ReplyService.eligible()` (`packages/backend/src/replies.ts`)**:
  - Reads `readPrefs(store)` before `store.threads.summaries([threadId])` so marking a thread Done while preferences load cannot leave a stale `waitingSince` during plan 215's cache-hit recheck; fetches `summary` once and evaluates `notMuted(summary.accountId, prefs)` synchronously.
  - Replaces `store.drafts.list()` with `store.drafts.listForThread(threadId)` and checks `length > 0`.
  - Keeps the second `eligible()` race guard on `"ready"` cache hits (plan 215 Codex review 2 #4) intact, now lightweight.
- **`drafts.list` RPC (`packages/core/src/rpc/contract.ts`, `packages/backend/src/handlers.ts`)**:
  - Accepts optional `{ threadId?: number }` (strict object).
  - Calls `store.drafts.list({ unscheduled: true })` or `store.drafts.listForThread(threadId, { unscheduled: true })` in one atomic snapshot (0 calls to `store.scheduled.list()`).
- **Mobile Reader (`apps/mobile/src/lib/reader-drafts.ts`, `apps/mobile/src/screens/reader.tsx`)**:
  - Extracted `useReaderDrafts(threadId, active, scheduledSnap)` owning `composer.touched`, `heldBackKey(scheduledSnap)`, and `useRpc("drafts.list", active ? { threadId } : null, ["drafts", threadsChanged([threadId])], touched + heldBack)`.
  - Preserves both `"drafts"` and `threadsChanged([threadId])` subscriptions (sending a draft or deleting/orphaning its source message emits `"changed"`, never `"drafts"`), composer close refreshes, scheduled-cancel refreshes, and `scheduled.list`.

## Before and after

Measured on a synthetic SQLite fixture with 50 reply drafts (10 KiB `body_text` each: 1 on the opened thread, 49 on other threads):

| Path | Metric | Before | After |
|---|---|---:|---:|
| `ai.prepareReply` (`replies.eligible`) | `store.threads.summaries` calls | 2 | 1 |
| `ai.prepareReply` (`replies.eligible`) | `store.drafts.list` / `listForThread` calls | 1 / 0 | 0 / 1 |
| `ai.prepareReply` (`replies.eligible`) | SQLite draft rows read | 50 | 1 |
| `ai.prepareReply` (`replies.eligible`) | Draft body bytes read | 512,000 | 10,240 |
| `ai.prepareReply` (`replies.eligible`) | SQLite `drafts` plan | `SCAN d` | `SEARCH d USING INDEX drafts_thread (thread_id=?)` |
| Mobile reader `drafts.list` | SQLite draft rows read | 50 | 1 |
| Mobile reader `drafts.list` | `store.scheduled.list` calls | 1 | 0 |
| Mobile reader `drafts.list` | Drafts returned over RPC | 50 | 1 |
| Mobile reader `drafts.list` | JSON bytes serialized over RPC | 539,414 | 10,786 |

Reproduce the unit-level counts and query plan assertions with:

```bash
pnpm exec vitest run --project unit --maxWorkers=3 \
  packages/db/src/store.conformance.test.ts \
  packages/idb/src/idb.conformance.test.ts \
  packages/db/src/repos.test.ts \
  packages/idb/src/idb.store.test.ts \
  packages/backend/src/replies.test.ts \
  packages/backend/src/drafts-list.test.ts \
  apps/mobile/src/lib/reader-drafts.test.tsx \
  -t "plan 562"
```

## Tests

- `packages/store/src/conformance/store.ts` (runs on SQLite and IndexedDB): verifies `drafts.listForThread(threadId)` and `{ unscheduled: true }` match `drafts.list()`, including orphan normalization when another message keeps the thread alive, retained `reply_context_json`, populated `presentation_thread_id` before/after source deletion, deterministic `id DESC` tie-breaking on equal timestamps, and empty results for unknown threads.
- `packages/db/src/repos.test.ts`: verifies `EXPLAIN QUERY PLAN` for `listDraftsForThread` (with and without `{ unscheduled: true }`) uses `SEARCH d USING INDEX drafts_thread (thread_id=?)`.
- `packages/idb/src/idb.store.test.ts`: verifies IndexedDB `drafts.listForThread` uses `by("fk_thread_id", threadId)` and never calls `drafts.all()`.
- `packages/backend/src/replies.test.ts`: verifies `ai.prepareReply` calls `store.threads.summaries` once and `store.drafts.listForThread` (0 calls to `store.drafts.list`), reads 1 draft row / 10 KiB across 50 drafts, does not suppress Reply Ready for an orphaned reply draft, and does not return a stale cached reply if the thread is marked Done while preferences load during the cache-hit recheck.
- `packages/backend/src/drafts-list.test.ts`: verifies `drafts.list({ threadId })` returns only unscheduled drafts for that thread in one snapshot (0 calls to `store.drafts.list()` and `store.scheduled.list()`), rejects unknown/invalid params, strips `checks` for MCP callers, prevents concurrent send/edit resurrection, and reads/serializes only 1 draft across 50 drafts.
- `apps/mobile/src/lib/reader-drafts.test.tsx`: mounts `useReaderDrafts` with real `useRpc`, `composer`, and `heldBackKey`, verifying `{ threadId }` params, `"drafts"` + `threadsChanged([threadId])` + composer close + scheduled-cancel refreshes, switching threads with an in-flight request, and inactivity when `active` is false.

## Left out

- **Second `eligible()` call on `"ready"` cache hits** (`replies.ts`): kept intact as the plan 215 race guard against Done/mute/draft mutations during `await this.generationKey(...)`.
- **`scheduled.list` in `apps/mobile/src/screens/reader.tsx`**: kept intact (subscribed only to `"scheduled"`, flushes due sends after iOS suspension, and backs plan 449's retry banner).
- **On-tap `drafts.list({})` lookups in `reader.tsx` (`Toolbar`/`openDraft`)**: left unscoped so reopening a draft that was orphaned into a standalone draft since the reader opened still finds it by id.
- No database migration, no billing/auth changes, no deleting data, no copy changes.

## Revisions after the Codex review

Codex reviewed `git diff origin/main...HEAD` against this plan and reported 1 High, 2 Medium, and 4 Low findings. All 7 were addressed with regression tests:

1. **Concurrent send/edit resurrecting a sent draft or stale revision (`handlers.ts`, High):** added optional `{ unscheduled?: boolean }` to `store.drafts.list` and `store.drafts.listForThread` in both SQLite (`NOT EXISTS (SELECT 1 FROM scheduled_sends s WHERE s.draft_id = d.id)`) and IndexedDB (`!T(c, "scheduled_sends").has(d.id)` inside `this.read(...)`) so `drafts.list` filters scheduled drafts in one atomic store snapshot with 0 calls to `store.scheduled.list()`. Added regression tests in `drafts-list.test.ts` and store conformance.
2. **Cached Reply Ready surviving Done during preference load (`replies.ts`, Medium):** moved `await readPrefs(store)` before `await store.threads.summaries([threadId])` and made `notMuted(accountId, prefs)` synchronous so `summary.waitingSince` is always read fresh after preferences while keeping a single `summaries` call. Added a cache-hit race regression test in `replies.test.ts`.
3. **No IndexedDB index regression test (`idb.store.test.ts`, Medium):** added an IndexedDB unit test asserting `drafts.by("fk_thread_id", threadId)` is used and `drafts.all()` is called 0 times.
4. **Equal-timestamp ordering mismatch across stores (`repos.ts`, `store.ts`, Low):** added `d.id DESC` tie-breaking to SQLite's `projectDrafts` (`ORDER BY d.updated_at DESC, d.id DESC`) to match IndexedDB and covered equal-timestamp drafts in store conformance.
5. **Missing `presentation_thread_id` coverage in conformance (`store.ts`, Low):** enabled `showSourceContext: true` on live and orphaned drafts in the conformance test and verified `presentation_thread_id` before and after source deletion.
6. **RPC boundary coverage gaps (`drafts-list.test.ts`, `repos.test.ts`, Low):** added direct assertions for strict schema rejection of unknown keys/invalid `threadId`, MCP `checks` redaction on scoped `drafts.list({ threadId })`, 0 `store.scheduled.list()` calls, and SQLite `EXPLAIN QUERY PLAN` with `{ unscheduled: true }`.
7. **Mobile thread-switching and refresh-wiring coverage (`reader-drafts.ts`, `reader.tsx`, `reader-drafts.test.tsx`, Low):** moved `composer.touched` and `heldBackKey(scheduledSnap)` into `useReaderDrafts` and added tests for switching threads while a request is in flight, updating `threadsChanged([threadId])`, closing the composer, and cancelling a scheduled send.
