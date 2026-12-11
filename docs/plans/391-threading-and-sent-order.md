# Plan 391: replies to a missing message stay one conversation, and Sent is ordered by what you sent

- **Status:** plan.
- **Builds on:** plan 04 (the stores), plan 68 and plan 112 (a migration changes shape only; data work goes to background slices), plan 105 (v41's `view_unread_backfill`, the pattern this backfill follows), plan 201 (canonical Message-IDs), plan 259 (Outlook threads by references, as IMAP does), plan 326 (a space's pages merged from each account's), plan 356 (all-accounts Sent leaves out hidden accounts).

## The request

The owner: "fix them all". Two bugs from our own audit of the local mail stores:

- **A. Sibling replies split when the original is missing.** On IMAP and Outlook accounts, two replies to a message Terno doesn't hold (older than the sync window, deleted, or never received) become two separate conversations.
- **B. Sent is ordered by the newest message of any kind.** A reply you *receive* moves the conversation to the top of Sent. Sent should be ordered by the date of the last message you sent in it.

## What exists

- **Threading** (`packages/db/src/ingest.ts` `resolveThread`, mirrored in `packages/idb/src/mail.ts`): Gmail joins by `providerThreadId`. Everything else joins a new message to every thread that holds (1) a message whose Message-ID is one of the new message's own id, In-Reply-To or References, or (2) a message whose `message_refs` name the new message's id. Several candidates are merged into the oldest. Nothing joins two messages that only *share* a reference, so two replies to a missing original stay apart. Subjects never join anything.
- **`message_refs`** is `(account_id, ref, message_id)`, the primary key of a `WITHOUT ROWID` table: `ref IN (…)` per account is a range probe of the primary key per ref. IndexedDB has the same table with an `(account_id, ref)` index. A message's refs are its In-Reply-To then its References, oldest first, deduplicated, canonical (`canonicalMessageId`), never its own id. SQLite batches them (`pendingRefs`, flushed every 128 and before a message that a pending ref names).
- **Sent** (`VIEW_WHERE.sent`: `t.has_sent = 1 AND t.in_trash = 0 AND t.in_spam = 0`) is ordered like every view by `(t.last_date DESC, t.id DESC)` on `threads_sent`; IndexedDB walks one in-memory `ThreadOrder` by `last_date` for every view. The cursor is `{ lastDate, id }`, and `mergeAccountPages` and `keepInPage` compare rows by `lastDate`.
- **`has_sent` and `last_date`** are written in one place per engine: `recomputeThreads`, which every ingest, flag change, move, delete, merge and repair goes through.

## Design

### A. Join on a shared reference

`resolveThread` gains a third rule: a thread holding a message whose `message_refs` share one of the new message's refs is a candidate too. Both rules on `message_refs` become one probe: `ref IN (rfcId, …looked-up refs)`.

- **Bounded:** a References list can be hundreds long. The probe takes the new message's own id, its first two refs (In-Reply-To and the root of the References) and its last 18 (the nearest ancestors): at most 21 keys, each a primary-key probe per account. The existing rule (1) keeps every ref, as today.
- **Batching (SQLite):** a sibling earlier in the same batch has its refs still pending. The flush before `resolveThread` happens when a pending ref of the same account is one of the probed keys (today: only when it equals the new id). A `Set` of the pending `account\0ref` keys makes the check O(probe).
- **Gmail** is untouched: it returns before any of this.
- **False merges:** two messages that both reference a very common root (a mailing list's announcement everybody replies to) join, as References threading does when the root is held. That's the same rule as today's, with the root missing; we accept it. Subjects still never join.
- **IndexedDB:** the same keys through its `ref` index.

### B. Sent ordered by your last sent message

**A per-thread sent date.** `threads.sent_date`: the date of the newest message of yours in the thread that is neither in Trash nor Spam (the messages that make `has_sent`), NULL when there is none. `recomputeThreads` writes it beside `has_sent` in both engines, so ingest, flags, moves, deletes, merges and repairs keep it current with no other change.

**The Sent key** is `coalesce(sent_date, last_date)`: a row from before the column reads as today's order until it is filled. No mode switch, no gate, and both engines read an absent value the same way.

- **SQLite, migration v94** (shape only):
  - `ALTER TABLE threads ADD COLUMN sent_date INTEGER;`
  - `CREATE INDEX threads_sent_on ON threads(coalesce(sent_date, last_date) DESC, id DESC) WHERE has_sent = 1 AND in_trash = 0 AND in_spam = 0;`
  - a progress row for the backfill when a Sent thread exists (revision 9).
  - The index over 50k threads is a build over the Sent subset: well within the 1 s gate. `threads_sent` stays (scopes and counts use it).
- **The backfill** (plan 112): one more slice in `rebuildFolders`' chain, after the view-unread tally, the way v41's tally runs there. Each slice takes the next `limit` Sent threads above its cursor by id (`has_sent = 1`), writes their `sent_date` from their messages (`messages_thread`), saves the cursor, and names the threads it changed so their lists refresh. The progress row goes when the walk passes the last thread. A thread recomputed meanwhile already has the right value; writing it again is the same value.
- **The query:** `listSql` for Sent (no folder) orders by `coalesce(t.sent_date, t.last_date) DESC, t.id DESC` on `threads_sent_on`, selects that key as the row's `last_date`, and its cursor is `coalesce(…) <= ? AND (coalesce(…), t.id) < (?, ?)` (the extra bound makes SQLite seek the index; without it the row-value is a scan from the top, measured). A quick filter in Sent walks the same index and tests the filter on its rows (`INDEXED BY threads_sent_on`), so a filter never reorders Sent. The kept rows (`keepIds`) read the same key.
- **IndexedDB:** a mailbox from before writes the same progress row when it opens (see revision 12); `sent_date` itself needs no store (an absent one reads as none). `ThreadOrder` takes its key: the default is `last_date`; a Sent order (`keep`: the Sent view's test, key: `sent_date ?? last_date`) is a new `Ctx.sentOrder`. `listThreads` walks it for Sent (no folder), testing a filter on each row, and `toSummary` gives the key as `lastDate` there. Its backfill slice runs in its `folders.rebuild` chain, after its own work, like SQLite's.

**What the row shows.** In Sent the row's date is when you last wrote: the order and the date agree, and the cursor, a space's merge (`mergeAccountPages`) and the kept rows (`keepInPage`) need no change, since they compare `lastDate`. Other views are unchanged.

**One rule for both engines:** `sentOrdered(p)` in `@terno/store` (`view === "sent"`, no folder, no tab).

## Tests

- **Conformance (`packages/store`), both engines:**
  - two replies to an original neither holds, arriving in either order (and in one batch), are one conversation; a third reply to only one of them joins it too; Gmail messages with different provider thread ids and a shared reference stay apart.
  - Sent: a thread you wrote in on day 1 that received a reply on day 5, and one you wrote in on day 3: Sent lists the day-3 thread first, with `lastDate` the day you wrote; the Inbox and All Mail still order by the newest message. Trashing your newest sent message moves the thread back to your previous one. Paging with a cursor, a quick filter, and a space all keep that order.
- **SQLite unit:**
  - `ingest.test.ts`: the shared-reference join with a References list longer than the cap (the root still joins), and siblings in one `ingestMessages` batch.
  - `migrations.test.ts`: v94 adds the column, the index and the progress row (none when nothing is sent); the backfill slices fill every Sent thread, stop, and name what they changed; Sent's query plan uses `threads_sent_on` with a SEARCH (first page, next page, with a filter).
- **IndexedDB unit:** the version-48 upgrade writes the progress row, the slices fill `sent_date`, and the Sent order follows a new sent message and a trashed one.

## Performance

- **Ingest:** one more probe per non-Gmail message, at most 21 primary-key lookups, folded into the existing `message_refs` query. `ingest.perf.test.ts` and `load.perf.test.ts` cover it.
- **Sent:** an index walk as before (`perf.perf.test.ts` "list sent" and "space: sent"; `store.perf.test.ts` and `idb.perf.test.ts` Sent pages). Recompute writes one more column; `threads_sent_on` changes only when a sent thread's key does.
- **Migration:** `migrations.perf.test.ts` (v94 within 1 s at 50k threads). The backfill runs in the existing sized slices.
- **The lead runs** `pnpm test:all` after landing (schema and shared store code changed), which includes the gates above.

## Out of scope

- Search's `in:sent` keeps ranking by the conversation's newest message, like every search.
- A folder's own order (a folder page with view Sent) stays by its membership's date.
- Re-threading conversations already split before this change: new mail joins them from now on (a reply referencing both merges them); a rebuild of the whole mailbox's threading is not worth its cost.

## Decisions for the owner

- **Sent's row shows the date you last wrote**, not the newest message's, so the order and the dates agree. Say if you'd rather see the newest message's date (the order would then look unsorted where a reply came after).
- **A shared reference joins**, even a very common root's (mailing lists); subjects never do.

## Revisions after the Codex review

The critique (12 points) ran against this plan and the code. These override the sections above where they conflict.

1. **A probed key reads at most 64 `message_refs` rows** (point 1). A root thousands answered sits almost wholly in one conversation, so its first rows name it; SQLite reads every key's rows in one statement (a `UNION ALL` of limited primary-key ranges), IndexedDB walks its `ref` index the same way. The reverse rule (rows naming the new message's own id) is bounded the same way.
2. **The cap's asymmetry is accepted** (point 2). A short header that shares only an ancestor from the middle of a long header joins when it comes second, not first. Real References lists keep the root and the nearest ancestors, which the probe always reads; the conformance case now has a reply naming only a sibling's id, and one sharing only an absent ancestor.
3. **A shared reference never joins a conversation a provider names** (point 3). A Gmail message that came without its thread id can't merge two of Gmail's conversations; the reverse rule and the existing rule on held Message-IDs are unchanged.
4. **A server draft of yours never moves Sent** (point 4). `sent_date` counts messages that are sent and not drafts, not in Trash or Spam; `has_sent` keeps its meaning. The date is the stored message date, the one every list shows (Outlook's is its received time, which for your own sent mail is when it was sent).
5. **Sent's index carries what spaces and the quick filters test** (points 5, 6): `threads_sent_on(coalesce(sent_date, last_date) DESC, id DESC, account_id, unread_count, is_starred, has_attachments, person, waiting_since, last_date)`, so a small account in a space, or a sparse filter, is a walk of the index alone, never of the threads. No account-leading index: today's Sent had none either, and the perf gates' "its own Sent" and "space: sent" cover it. `threads_sent` stays (the raw-SQL plan test and counts name it).
6. **Waiting in Sent never stops early in IndexedDB** (point 7): its walk stops at the window only in the newest-message order; in Sent's it skips. A conformance case puts a conversation that waits after one whose newest mail is out of the window.
7. **Kept rows** (point 8): IndexedDB tests the incoming cursor against Sent's date; SQLite reads them by primary key (`NOT INDEXED`), never a walk of Sent's index. Conformance pins the boundary.
8. **The backfill's slice is bounded** (point 9): a window of `limit` threads by id (never "the next `limit` Sent threads"), and each thread's date read from its newest messages down, `ORDER BY date DESC LIMIT 1`, so your last message ends the walk.
9. **Only Sent threads are filled** (point 10): `has_sent = 1 AND in_trash = 0 AND in_spam = 0`; one in Trash or Spam is recomputed when it leaves. SQLite's progress is a table of its own (`sent_dates_backfill`, as v41's `view_unread_backfill`), so nothing of it can reach the settings.
10. **No job is skipped at a hand-off** (point 11): SQLite's chain runs the tally if its row is there, else the Sent dates, and every job's `more` reads what's left of all of them; IndexedDB's labels backfill reports `more` while the Sent dates wait. `folders-upgrade.test.ts` now walks a v23 mailbox through the labels, the tally and the Sent dates.
11. **The lists refresh once** (point 12): slices name nothing; the last names one thread, as the tally's does. IndexedDB's slices update thread rows, which its command puts in the search outbox, as the tabs backfill's do; it runs once.
12. **IndexedDB needs no version bump.** Its logical schema follows SQLite's (`LOGICAL_SCHEMA` 94); a mailbox that opens below 94 writes the progress row (when it holds a thread), as plan 256's tabs refresh does below 78. An absent `sent_date` reads as the last date, so no store changes shape. (The brief asked for a version bump; the adapter's own rule is to bump only when a store does.)

## What the Codex code review changed

The review of `871d4bed1..HEAD` found 11 points. These override the sections above where they conflict.

Fixed, each with a test that fails without it:

- **A shared reference joins only where no provider threads** (point 2, replaces revision 3). A Gmail message without its thread id, referencing a newer Gmail conversation and sharing an ancestor with an older one, could join both and keep the older thread, so Gmail's next message with that id would start apart. `sharesReferences(kind)` now decides by account: Gmail threads by its thread id alone and never probes shared references; IMAP and Outlook do. The conformance case for Gmail and another account stands.
- **A draft follows its conversation into a merge** (point 3). A merge deleted the losing thread and left its saved drafts on nothing; both engines now move them to the survivor. Conformance: a reply draft on one half of a conversation that joins another.
- **The reverse rule reads every row again** (point 4, replaces the last sentence of revision 1). A late original gathered only the first 64 conversations that named it; it now reads all of them, as before this plan. Only the shared probe is capped.
- **The shared probe reads 16 rows a key**, distinct in SQL, without the threads join (point 9). 20 keys × 16 rows is the worst case per message, and SQLite returns each thread once.
- **A sent draft dates Sent when it's all you have there** (point 5, amends revision 4). A conversation whose only mail of yours is a draft the server keeps as sent is in Sent (`has_sent`) but had no `sent_date`, so it sat at its newest message's date. `sent_date` is now your newest real send, else your newest sent draft: recompute, both backfills and the oracle. A draft beside a real send still never moves it. Conformance and the v94 fill test cover both.
- **Sent rows carry their code's date** (point 6). A Sent row's `lastDate` is the last you sent, so a fresh code in a conversation you last wrote in yesterday read as stale. A Sent row with a code now carries `codeDate`, its newest message's date, where that differs, and the chip and menu judge age and expiry by `codeDate ?? lastDate`. Conformance (Sent carries it, All Mail doesn't) and the chip's unit test.
- **An account's or a space's Sent walks an account-led index** (point 7, replaces "No account-leading index" in revision 5). A small account in a space scanned everyone's Sent. v94 also adds `threads_acct_sent_on(account_id, coalesce(sent_date, last_date) DESC, id DESC, …)`, and an account scope uses it; the migration test pins the plans. v94 hasn't shipped, so its SQL and hash changed in place.
- **IndexedDB's fill bounds each slice** by threads seen and ids looked at (point 11), so a mailbox with sparse ids (accounts removed) never commits hundreds of empty ranges.

Declined:

- **A merged thread's id reused at once** (point 1). SQLite can give the next new thread the id a merge just freed when it was the highest. This was already true of every merge and delete before this plan, and plan 391 only adds a way to merge; a high-water mark for thread ids is its own change.
- **Sparse quick filters walk Sent's index** (point 8). An Unread page in an all-read Sent walks Sent's index alone (it carries every filter's column), bounded by Sent's size, never the threads. Sent's order can't come from the unread index without a sort; accepted, and a new gate, `perf.perf.test.ts` "list sent, unread only", holds it to 5 ms at 50k.
- **One conversation of 50,000 received replies after one send** (point 10). The backfill reads that thread's messages newest first until your send. Very rare, once per mailbox, and in a background slice.

The brief's IndexedDB "version bump" is the logical schema (94); no store changed shape, so `IDB_VERSION` stays (revision 12).

### Round 2

The second review (of the fixes, `27697b971..HEAD`) found two points:

- **IndexedDB's fill still walked a gap in the ids a stretch a slice** (fixed). A removed account leaving 100,000 ids behind took about 40 progress-only slices. A run of misses now jumps to the next live id with one walk of the keys (the threads table keeps no order), at most four jumps a slice; `sent-dates-upgrade.test.ts` crosses two 100,000-id gaps in at most three slices (41 before).
- **An open window keeps a draft on the conversation a merge removed** (not built: a follow-up). The store now moves the draft, but the backend's change event carries no merge mapping and the renderer keeps the drafts it already loaded, so until a reload the surviving conversation shows no draft marker. This is as old as merges (plan 107's Message-ID merges did the same, and left the stored draft on nothing besides); plan 391 makes merges more common on IMAP and Outlook. The draft is never lost: its next save places a reply by its source message's current conversation (`saveDraft`), and a reload shows it in place. The clean fix publishes each committed merge (`from → into`) with the change event and re-points the renderer's drafts in place, keeping unsaved edits and the draft key: a change across the backend's events and the renderer's draft store, better as its own plan.

## Decisions for the owner (after the code review)

- **A draft open in a window during a merge** shows on its conversation after a reload or its next save, not at once (round 2 above). Say if it should be its own plan now.
