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

- **`MailStore["drafts"].listForThread(threadId)` (`packages/store/src/mail-store.ts`)**:
  - **SQLite (`packages/db/src/repos.ts`, `packages/db/src/sql-store.ts`)**: `listDraftsForThread(db, threadId)` runs `projectDrafts(db, "WHERE d.thread_id = ?", threadId).filter((d) => d.thread_id === threadId)`. Uses the existing `drafts_thread` index (`SEARCH d USING INDEX drafts_thread (thread_id=?)`) while preserving orphan-draft normalization: a reply or forward draft whose source message was deleted without `reply_context_json` (while another message keeps the thread alive) is normalized to `mode: "new", thread_id: null` and excluded post-normalization, matching `drafts.list()` exactly.
  - **IndexedDB (`packages/idb/src/mail.ts`, `packages/idb/src/store.ts`)**: `listDraftsForThread(c, threadId)` reads through the existing `fk_thread_id` secondary index (`T(c, "drafts").by("fk_thread_id", threadId)`), runs the same `projectDraft` normalization inside `this.read(...)`, and filters `d.thread_id === threadId` after normalization.
- **`ReplyService.eligible()` (`packages/backend/src/replies.ts`)**:
  - Fetches `const [summary] = await store.threads.summaries([threadId])` once and passes `summary.accountId` to `notMuted(accountId)`.
  - Replaces `store.drafts.list()` with `store.drafts.listForThread(threadId)` and checks `length > 0`.
  - Keeps the second `eligible()` race guard on `"ready"` cache hits (plan 215 Codex review 2 #4) intact, now lightweight.
- **`drafts.list` RPC (`packages/core/src/rpc/contract.ts`, `packages/backend/src/handlers.ts`)**:
  - Accepts optional `{ threadId?: number }` (strict object).
  - When `threadId !== undefined`, calls `store.drafts.listForThread(threadId)` instead of `store.drafts.list()`; short-circuits `[]` when empty and still filters out scheduled draft IDs via `store.scheduled.list()` otherwise.
- **Mobile Reader (`apps/mobile/src/lib/reader-drafts.ts`, `apps/mobile/src/screens/reader.tsx`)**:
  - Extracted `useReaderDrafts(threadId, active, again)` calling `useRpc("drafts.list", active ? { threadId } : null, ["drafts", threadsChanged([threadId])], again)`.
  - Preserves both `"drafts"` and `threadsChanged([threadId])` subscriptions (sending a draft or deleting/orphaning its source message emits `"changed"`, never `"drafts"`), `touched + heldBack`, and `scheduled.list`.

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
| Mobile reader `drafts.list` | Drafts returned over RPC | 50 | 1 |
| Mobile reader `drafts.list` | JSON bytes serialized over RPC | 539,414 | 10,786 |

Reproduce the unit-level counts and query plan assertions with:

```bash
pnpm exec vitest run --project unit --maxWorkers=3 \
  packages/db/src/store.conformance.test.ts \
  packages/idb/src/idb.conformance.test.ts \
  packages/db/src/repos.test.ts \
  packages/backend/src/replies.test.ts \
  packages/backend/src/drafts-list.test.ts \
  apps/mobile/src/lib/reader-drafts.test.tsx \
  -t "plan 562"
```

## Tests

- `packages/store/src/conformance/store.ts` (runs on SQLite and IndexedDB): verifies `drafts.listForThread(threadId)` matches `drafts.list().filter((d) => d.thread_id === threadId)`, including excluding orphaned reply/forward drafts whose source message was deleted while another message kept the thread alive, retaining reply drafts with `reply_context_json`, and returning `[]` for unknown threads.
- `packages/db/src/repos.test.ts`: verifies `EXPLAIN QUERY PLAN` for `listDraftsForThread` uses `SEARCH d USING INDEX drafts_thread (thread_id=?)`.
- `packages/backend/src/replies.test.ts`: verifies `ai.prepareReply` calls `store.threads.summaries` once and `store.drafts.listForThread` (0 calls to `store.drafts.list`), reads 1 draft row / 10 KiB across 50 drafts, and does not suppress Reply Ready for an orphaned reply draft.
- `packages/backend/src/drafts-list.test.ts`: verifies `drafts.list({ threadId })` returns only unscheduled drafts for that thread, excludes scheduled and orphaned drafts, makes 0 calls to `store.drafts.list()`, and reads/serializes only 1 draft across 50 drafts.
- `apps/mobile/src/lib/reader-drafts.test.tsx`: mounts `useReaderDrafts` with `useRpc`, verifying `{ threadId }` params, `"drafts"` + `threadsChanged([threadId])` + `again` refreshes, and inactivity when `active` is false.

## Left out

- **Second `eligible()` call on `"ready"` cache hits** (`replies.ts`): kept intact as the plan 215 race guard against Done/mute/draft mutations during `await this.generationKey(...)`.
- **`scheduled.list` in `apps/mobile/src/screens/reader.tsx`**: kept intact (subscribed only to `"scheduled"`, flushes due sends after iOS suspension, and backs plan 449's retry banner).
- **On-tap `drafts.list({})` lookups in `reader.tsx` (`Toolbar`/`openDraft`)**: left unscoped so reopening a draft that was orphaned into a standalone draft since the reader opened still finds it by id.
- No database migration, no billing/auth changes, no deleting data, no copy changes.
