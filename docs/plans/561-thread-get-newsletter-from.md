# Plan 561: Carry `newsletterFrom` on `store.threads.get`

## The request (verbatim)

> Trim what costs money or makes users wait.

## What was wasted

On every 1-message thread opened through `threads.get` (`packages/backend/src/handlers.ts`), `readsAsNewsletter(b, threadId, detail.messages.length)` (`packages/backend/src/inbox-parts.ts`) called `store.threads.newsletterSenders([threadId])`:

1. It re-queried `threads` (`SELECT id, newsletter_from AS key FROM threads WHERE id IN (SELECT value FROM json_each(?)) AND newsletter = 1 AND newsletter_from IS NOT NULL`), even though `loadThread()` (`packages/db/src/queries.ts`) had just read that exact `threads` row in the same RPC call.
2. When `newsletter = 1`, it also ran a second query on `messages` (`SELECT from_email, from_name FROM messages INDEXED BY messages_thread WHERE thread_id = ? ORDER BY date DESC, id DESC`) solely to resolve `from_name` — which `readsAsNewsletter` immediately discarded, using only `addressKey(sender.email)` (already equal to `threads.newsletter_from`).

On Desktop, Web, and Mobile, every 1-message non-newsletter open paid 1 extra SQL query (`threads` re-read) and every 1-message newsletter open paid 2 extra SQL queries (`threads` + `messages` re-reads), even on warm `thread-read-cache` hits.

## Design

- **Store contract (`packages/store/src/mail-store.ts`)**: add `StoredThreadDetail = ThreadDetail & { newsletterFrom: string | null }` and return it from `MailStore["threads"]["get"]`.
- **SQLite (`packages/db/src/queries.ts`, `packages/db/src/thread-read-cache.ts`)**: select `t.newsletter, t.newsletter_from` alongside `SUMMARY_COLUMNS` in `loadThread()` (leaving list/search `SUMMARY_COLUMNS` untouched) and expose `newsletterFrom: row.newsletter === 1 && row.newsletter_from != null ? String(row.newsletter_from) : null`. Update `thread-read-cache.ts` (`copy()` and types) to preserve `newsletterFrom` across cache hits; its existing `stamp()` (`total_changes(), data_version, schema_version`) automatically invalidates on any write to `threads`.
- **IndexedDB (`packages/idb/src/mail.ts`)**: return `newsletterFrom: t.newsletter === 1 && t.newsletter_from != null ? String(t.newsletter_from) : null` from `getThread()`, matching `newsletterSenders` identically (including legacy rows where `newsletter_from` may be `undefined`, and empty non-null strings).
- **Backend (`packages/backend/src/handlers.ts`, `packages/backend/src/inbox-parts.ts`)**: destructure `newsletterFrom` off `store.threads.get()` alongside `categorization` so the external RPC `ThreadDetail` wire shape is unchanged, and pass `newsletterFrom` directly to `readsAsNewsletter(b, newsletterFrom, detail.messages.length)`. `readsAsNewsletter` returns `false` immediately when `messages !== 1 || newsletterFrom === null`, and checks `!(await notNewsletterKeys(b)).includes(addressKey(newsletterFrom))` otherwise.

This preserves exact parity with `newsletterSenders` in every edge case: 0-message and 2+-message threads, `newsletter = 0` or `NULL`, `newsletter = 1` with `newsletter_from = NULL` (false, without querying `notNewsletterKeys`), `newsletter = 1` with `newsletter_from = ""`, unnormalized `newsletter_from`, `NotNewsletters`, and `shown_senders`.

No database migration, no billing/auth change, and no data deletion.

## Before and after

Measured on a synthetic 2-thread SQLite fixture (1-message non-newsletter and 1-message newsletter) after backend startup settled, counting `store.threads.newsletterSenders` calls and total `Db` statements (`get`, `all`, `run`, `exec`) per `threads.get` RPC call:

| Scenario (`threads.get`) | `newsletterSenders` calls (before → after) | SQL statements (before → after) |
| --- | --- | --- |
| 1-message non-newsletter (uncached) | 1 → 0 | 12 → 11 |
| 1-message non-newsletter (cached) | 1 → 0 | 9 → 8 |
| 1-message newsletter (uncached) | 1 → 0 | 15 → 13 |
| 1-message newsletter (cached) | 1 → 0 | 12 → 10 |

Reproduce by instrumenting `backend.store.threads.newsletterSenders` and `sqlDb(backend.store)` (`get`/`all`/`run`/`exec`) around `client.call("threads.get", { threadId })` on a 2-thread fixture (1 non-newsletter, 1 newsletter) after `threads.list` settles backend startup. The automated regression test in `packages/backend/src/inbox-parts.test.ts` asserts the structural invariants (0 `newsletterSenders` calls, absence of the re-query SQL statements across all 4 modes plus suppressed and 2-message reads, and fewer statements on cached vs uncached hits) without hardcoding unrelated `threads.get` statement totals.

## Tests

- `packages/backend/src/inbox-parts.test.ts`: asserts `threads.get` makes 0 `store.threads.newsletterSenders` calls and executes neither the `newsletter_from AS key` nor `SELECT from_email, from_name FROM messages` queries on 1-message non-newsletter (uncached & cached), 1-message newsletter (uncached & cached, unsuppressed and suppressed via `NotNewsletters` and `shown_senders`), and 2-message threads; asserts `newsletterFrom` is not leaked on the RPC response; covers edge cases (`newsletter = 1` with `NULL` / `""`, `newsletter = 0` with stale `newsletter_from`, `newsletter = NULL`, unnormalized `newsletter_from` injected after `showSender`).
- `packages/db/src/thread-read-cache.test.ts`: asserts `thread-read-cache` preserves `newsletterFrom` on cache hits, invalidates when `threads.newsletter` or `threads.newsletter_from` changes, and coerces non-STRICT SQLite BLOB values in `newsletter_from` to immutable strings.
- `packages/store/src/conformance/newsletters.ts`: asserts `store.threads.get(...).newsletterFrom` parity across SQLite (`SqlMailStore`) and IndexedDB (`IdbMailStore`), including `+tag` normalization, `resetFacts`, and `backfillFacts`.

## Out of scope

- Caching `notNewsletterKeys(b)`: only runs for actual 1-message newsletters, consists of two small bounded reads, and caching risks stale reads across synced `NotNewsletters`, `shown_senders`, Clear AI data, and direct DB writes.
- Changing `newsletterSenders(threadIds)` itself, which is still used by `today.notNewsletterThreads` where the display name from `messages` is required.

## Revisions after the Codex review

Codex (`gpt-6.3-astra`) reviewed the diff against `origin/main` and reported three low-severity findings; all three were addressed:

1. **Non-STRICT SQLite `TEXT` BLOB normalization (`packages/db/src/queries.ts`)**: coerced non-null `row.newsletter_from` with `String(...)` (matching IndexedDB) so a BLOB stored in `newsletter_from` cannot return a mutable `Uint8Array` shared across `thread-read-cache` hits or crash `addressKey()`; added a regression test in `packages/db/src/thread-read-cache.test.ts`.
2. **Unnormalized-address regression test ordering (`packages/backend/src/inbox-parts.test.ts`)**: called `today.showSender` before injecting the unnormalized `Digest+Weekly@Paper.COM` value (previously `showSender` triggered `requeueSender`, normalizing the row before `threads.get` ran) and asserted the raw stored value remained unnormalized before the read.
3. **Plan/test SQL coverage clarity (`docs/plans/561-thread-get-newsletter-from.md`, `packages/backend/src/inbox-parts.test.ts`)**: instrumented `run` and `exec` alongside `get` and `all` in the regression test, extended SQL checks to cached non-newsletter, suppressed, and 2-message reads, and clarified in the plan that the automated test checks structural invariants rather than hardcoding unrelated `threads.get` statement totals.
