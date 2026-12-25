# Plan 552: an idle IMAP pass skips unchanged role-folder sweeps and reads

## The request (verbatim)

> Trim what costs money or makes users wait.

## What was wasted

Every 40 s sync pass, `packages/mail/src/imap.ts` ran `sweepMailbox` and `syncMailbox` on every role folder (Inbox, Sent, Archive / All Mail, Junk, Trash), even when nothing changed on the server. Each sweep read every stored `message_locations` row for that folder from SQLite, sent `UID SEARCH ALL`, and sent `UID FETCH <all UIDs> (UID FLAGS)` over the wire. At 3,000 messages across the role folders (plus 200 across 10 custom folders), each idle pass downloaded 170 KB, sent 13.8 KB across 39 commands, and read 3,036 SQL rows — scaling linearly with mailbox size (and paying for All Mail on Gmail over IMAP). Custom folders already skipped unchanged passes through `unchanged()` (plan 68).

## Design

Skip sweeping and reading the role folders **all or nothing** when every role folder matches its saved cursor on `uidvalidity`, `uidnext`, `messages`, AND `highestmodseq` (`CONDSTORE` active with `HIGHESTMODSEQ > 0`). Otherwise run today's pass untouched. (Skipping a single role folder would make the pass non-full and delay orphan handling.)

Requirements (every one must hold):

- **CONDSTORE active:** every role folder reports `HIGHESTMODSEQ > 0` (rejects absent `highestModseq`, `NOMODSEQ`, and RFC 7162 `HIGHESTMODSEQ 0`). Servers without CONDSTORE keep today's behavior.
- **No pending sync/reconcile/folder work:** `!incomplete`, `custom.length === 0`, `list.length <= LISTED_MAX`, no `forceSnapshots`, no `cursor.fullCheck`, no `waiting` or `unsettled` records, no role change (`cursor.roles` matches `r`), no `cursor.unlocated`, `cursor.orphans`, `cursor.overflow`, `cursor.resetPending`, `cursor.renamed`, `cursor.deleted`, `cursor.rebuild`, `cursor.backfill` / `sink.backfill`, `cursor.previewed`, or vanished folders.
- **Early Inbox read found nothing:** the plan 266 early Inbox read found zero UIDs `>= state.uidnext` (including stored twins or ID-less messages set aside), did not reset, and touched nothing.
- **Previous pass finished cleanly:** a per-provider flag `lastPassClean` is cleared at the start of `sync()` (and at the start of `execute()`, with `execEpoch` / `activeExecs` preventing an overlapping sync from overwriting the invalidation) and set only at the very end of `sync()`, after `syncBodies()`, `backfillMailboxes()`, `resumeResolved()`, and `check()`, with `!incomplete`. A retry after entering the pass inside `withConnection` also forces a full pass.
- **Periodic healing:** `lastFullPassAt` (in memory per provider) forces a full role-folder read once per launch and every 15 minutes (`FULL_PASS_EVERY_MS = 15 * 60_000`), healing a server that exposes modseq `N+1` before `N`.

### Traps handled

- **`boxes` is never emptied:** `boxes` still feeds `vanished`, `covered`, and `firstRead` (`[].every(...)` would be `true`, emitting bogus first-sync `syncProgress`). Only the sweep and read loops over `boxes` are gated on `!rolesSkipped`, and `full` requires `!rolesSkipped`.
- **Selected mailbox staleness and RFC 3501 §6.3.10:** because an idle pass no longer selects `Trash` last, `INBOX` stays selected on the command session and `imapflow`'s `getMailboxLock("INBOX")` takes its fast path without re-sending `SELECT`, leaving `c.mailbox` stale. A helper `lockFresh(c, path)` forces `c.mailboxOpen(path)` whenever `getMailboxLock` reuses the previous `c.mailbox` object.
  - The early Inbox read uses `lockFresh`, so `INBOX` is checked against the fresh `SELECT INBOX` snapshot (both at open and after `UID SEARCH`) and never sends `STATUS INBOX` on the selected mailbox (no RFC 3501 / RFC 9051 `CLIENTBUG`).
  - Non-Inbox role folders (`Sent`, `Archive` / `All`, `Junk`, `Trash`) are not selected and are checked via `STATUS <path> (UIDVALIDITY UIDNEXT MESSAGES HIGHESTMODSEQ)`.
  - `lockFresh` is also used by `execute()` (`moveLocations`, `deleteCopies`, `flagOp`, Gmail-style `archive`), `observeLocations`, `syncBodies`, and `readOriginal`, so leaving `INBOX` selected never lets `assertValidity` or a body/original read trust a stale `uidValidity` after a `UIDVALIDITY` reset.
- **Pass-completion consumers:** `mailChecked`, `forwardHomes.passDone`, and `evictions.passDone` continue to fire after a clean idle pass because every folder's counters were verified against the server.

## Before and after

Measured on the in-process IMAP server (`imapkit`, CONDSTORE enabled) over a loopback TCP byte-counting proxy and SQLite statement/row counter, after initial sync and settle (steady-state idle pass 2, identical to pass 1):

- **Small:** 300 messages across role folders (100 INBOX, 50 Sent, 120 Archive, 10 Junk, 20 Trash) + 20 across 2 custom folders (`Project0..1`).
- **Medium:** 3,000 messages across role folders (500 INBOX, 300 Sent, 2,000 Archive, 50 Junk, 150 Trash) + 200 across 10 custom folders (`Project0..9`).

| Per idle pass | Small before | Small after | Medium before | Medium after |
| --- | ---: | ---: | ---: | ---: |
| IMAP commands | 30 | 10 | 39 | 18 |
| `UID FETCH` commands | 5 | 0 | 6 | 0 |
| Bytes down | 19,699 | 1,595 | 170,323 | 3,044 |
| Bytes up | 1,646 | 462 | 13,844 | 990 |
| SQL statements | 84 | 74 | 85 | 74 |
| SQL rows read | 328 | 28 | 3,036 | 36 |
| SQL writes / rows changed | 4 / 4 | 4 / 4 | 4 / 4 | 4 / 4 |

Bytes and SQL rows read per idle pass no longer scale with mailbox size (0 bytes and 0 SQL rows per message).

## Tests

- New `packages/backend/src/imap-idle-pass.int.test.ts` (25 cases): back-to-back idle passes send zero `UID FETCH`, zero `syncProgress`, zero `STATUS INBOX` / `CLIENTBUG`, and preserve `mailChecked`, `forwardHomes.passDone`, and `evictions.passDone`; external flag change seen in each role folder (`INBOX`, `Sent`, `Archive`, `Junk`, `Trash`); expunge removes location and holds in the same pass (`INBOX`, `Archive`); equal-count swap seen (`INBOX`, `Archive`); pass cut before `resumeResolved()` followed by a full pass that resumes parked ops; once-per-launch and 15-minute full read on a fake clock; server without CONDSTORE unchanged; matching `HIGHESTMODSEQ 0` and `SELECT [NOMODSEQ]` force a full pass; early Inbox read setting aside a stored twin (external move into Inbox) forces a full pass and adopts cleanly; overlapping `execute()` during `sync()` keeps its invalidation; live `INBOX` recheck catches arrivals and equal-count swaps announced during `STATUS`; undoing a folder move back to selected `INBOX` avoids `STATUS INBOX` / `CLIENTBUG`; cancelled backfill clears obsolete `cursor.backfill`; temporary `STATUS` refusal (`[UNAVAILABLE]`) defers without sweeping; `lockFresh` detects a `UIDVALIDITY` change on a retained `INBOX` session before `execute()`, `search()`, and `fetchHits()`; holding the `INBOX` lock across role-folder `STATUS` probes prevents concurrent Archive ops from triggering `CLIENTBUG`.
- Existing suites: `imap.int.test.ts` (two test assumptions updated for idle passes: read-only `All` session check moved after `moveToInbox`, and plan 266's ordered-read `searches === 2` test wakes a full pass via `Sent`), `imap-old-flags.int.test.ts`, `imap-old-flags-resume.int.test.ts`, `imap-move-identity.int.test.ts`, `imap-folder-identity.int.test.ts`, `imap-folder-role-selection.int.test.ts`, `imap-backfill.int.test.ts`, `imap-idle-foreground.int.test.ts`, `phone-imap.int.test.ts`, `folder-changes.test.ts`.

## Left out

- Custom folders keep their existing plan 68 `unchanged()` logic (including modulo-4 checks without CONDSTORE).
- Skipping individual role folders while sweeping others (deliberately excluded: would break `full` and delay orphan handling).
- Using `QRESYNC` / `CHANGEDSINCE` delta flag fetches on non-idle passes (separate feature).

## Revisions after the Codex review

One round (11 findings). Fixed, each with a regression test in `packages/backend/src/imap-idle-pass.int.test.ts`:

- **#1 (High, new regression):** an overlapping `execute()` during `sync()` could have its `lastPassClean = false` invalidation overwritten when `sync()` finished. Added `execEpoch` and `activeExecs` so `sync()` never marks itself clean if any `execute()` was running at start or overlapped the pass.
- **#5 (Medium, new regression):** an `INBOX` arrival announced via untagged `EXISTS` during later `STATUS` commands was missed until the next pass because `earlyReport.after` was frozen earlier. Rechecking the live `c.mailbox` for `r.inbox` right after the `STATUS` loop catches it in the same pass.
- **#6 (Medium, new regression):** `requireFolderMove` (`LEAVE_FOLDER` undo back to `INBOX` after an idle pass left `INBOX` selected) sent `STATUS INBOX` on the selected mailbox (`OK [CLIENTBUG]`). `requireFolderMove` now uses `lockFresh` when `destination` is already selected.
- **#8 (Low):** a cancelled backfill left stale `cursor.backfill` behind, permanently disabling idle skipping. `sync()` now deletes `cursor.backfill` when `sink.backfill` is absent.
- **#10 (Low):** a temporary `STATUS` refusal (`NO [UNAVAILABLE]`) triggered an immediate full sweep instead of backing off. `temporaryRefusal` now also reads RFC 5530 codes from `imapflow`'s raw `status.js` error shape (`err.response.attributes[0].section[0].value`), and temporary `STATUS` refusals throw `ProviderError.deferred`.
- **#11 (Coverage):** strengthened zero-modseq tests to test matching `"0"`/`HIGHESTMODSEQ 0` and actual `SELECT [NOMODSEQ]`, and added a retained-session `SELECT` `UIDVALIDITY` change test isolating `lockFresh`.
- **#9 (Low, doc):** clarified above that only a retry after entering the pass inside `withConnection` forces a full pass (a pre-command initial connection drop did no partial work).

Round 2 (3 Medium findings), each fixed with a regression test in `packages/backend/src/imap-idle-pass.int.test.ts`:

- **Equal-count `INBOX` swap during `STATUS`:** unsolicited `EXPUNGE` + `EXISTS` during later `STATUS` probes returned `c.mailbox.exists` to its original count without advancing ImapFlow's cached `uidNext` or `highestModseq`. Added a per-session monotonic event counter (`sessionEvents` tracking `exists`, `expunge`, `flags`, and `mailboxClose` on the command connection), snapshotted right after the early `INBOX` `SELECT` and checked before and after the role-folder `STATUS` probes to invalidate the skip.
- **Stale `UIDVALIDITY` in `search()` and `fetchHits()`:** leaving `INBOX` selected after an idle pass let `search()` and `fetchHits()` reuse a cached `UIDVALIDITY` after a retained-session reset. `search()` now uses `lockFresh()`, and `fetchHits()` passes `fresh: true` to `syncMailbox()`.
- **Selected-mailbox `STATUS` guard race:** concurrent operations (e.g., `execute()` selecting `Archive`) could queue `SELECT Archive` while `sync()` awaited `STATUS Sent`, causing a following `STATUS Archive` to run against selected `Archive` (`CLIENTBUG`). `sync()` now holds the `INBOX` mailbox lock across the role-folder `STATUS` probes and final live check, releasing it in `finally` before any fallback sweeps.

Left out of scope (pre-existing behavior unchanged from `main`):

- Changes to how `sweepMailbox` persists flag updates, how `authoritative` treats skipped custom/Drafts folders, how `resumeResolved()` wakes the worker, and upstream `imapflow` `STATUS` parsing.

