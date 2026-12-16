# Plan 484: Addresses that reach you, and problem reports as asks

- **Status:** built (branch `t3/routes-484`); "Revisions after the Codex review" override the design where they differ,
  and "What the Codex code review changed" records the fixes after it.
- **Builds on:** plan 17 (your addresses, from sent mail), plan 204/210 (the dated reader, "nothing asked", Needs you),
  plan 249 (your words), plan 278 (who is a person), plan 320 §4.6 (the prompts' identity).

## The request

After the owner's What matters missed five emails (a customer's request to a forwarded alias, a call request shown under
its day, three pitches):

> the pitch thing is fine, but what about the [support address] question, i even added this 'any request for
> [support address] should be there' to the words on the what matters config for what shoul count
>
> i don't like adding n 'also my addresses' thing, if it reaches my mail, and i'm not in the 'To', doesn't that mean that
> i a router? what other chances could there be of it landing in my email, maybe a better wording for this on settings
> would be for aliases, but honestly no-one is going to do that, can we have some kind of detection for this particular
> scenario?

And, asked whether to plan detection plus the problem-report gap: "yes". (Addresses and correspondents are left out
here: the repository is public. The investigation ran on a local copy of the mailbox, which never left the machine.)

## What exists, and what went wrong (the owner's mailbox, read from a copy)

- **Your addresses** (`ownAddresses`, `packages/db/src/facts.ts`; idb's `receivedOwn`/`own`): every account's address and
  every From of your sent mail (`correspondents.own`). Nothing else. Mail forwarded to you from an alias you never send
  from (a domain's email routing of `support@` and a personal address to your mailbox; a Workspace alias of your
  account) has none of your addresses in To or Cc.
- **`readerIn`** (`packages/store/src/dated.ts`), computed in each store's `dated.source` and `followups.source` with your
  addresses, then widened by `readerAddressed` (`packages/backend/src/prompt-identity.ts`) with the prompts' identity:
  "to", "cc" or "none". For the mail above it says **"none"**, and:
  - the dated prompt is told "The reader isn't named among its recipients (a list, or a blind copy)"
    (`packages/ai/src/dated.ts`, `ADDRESSED`);
  - `askAllowed` (`packages/backend/src/dated.ts`) refuses an undated ask unless the reader's name is within 24 characters
    before it. The ask is dropped, `asked` stays false, and the message is recorded **nothing asked**
    (`dated_nothing_asked`), which takes its conversation out of Needs you (`stillWaitingAmong`, `packages/db/src/today.ts`)
    even when `needsYou` let it in. A customer's plan change, written to an alias, was lost this way;
  - a dated request isn't **shown early** (`shownEarly` → `askAllowed`): a person's request for a short call, due on a
    day, went under that day, at the list's end and uncounted, instead of Waiting on you.
  - the follow-ups reader of their mail (`checkTheirPromises`) is told the same.
- **The words' show rule** (requests to the support address) works as written: no mail had reached that address since
  it was saved, the 14-day look back was never accepted, and the customer above wrote to another alias.
- **A problem report** to the support address (a customer: since yesterday an analysis in the product only gives an
  error), addressed "to", was read **nothing asked** by the model: the prompt has no rule that a customer reporting that
  something of the reader's fails is asking for help.

### Why mail reaches you when you're not in To or Cc

A Bcc (one-off; To is the sender or someone else), a mailing list or group (a `List-Id`, already stored as
`messages.list_id`), plus addressing (`you+tag@`), an auto-forward from another mailbox, spam with a forged To, and an
alias or forward that routes to you. Only the last repeats: many unrelated senders write to the same address and it
lands in your account.

On the owner's last 180 days (about 17,500 received messages), counting, for each To address of received mail with no
List-Id and none of your addresses in To or Cc, the distinct sender domains **other than the address's own domain**:

| address | outside domains |
|---|---|
| a product's support alias | 17 |
| a second product's alias | 8 |
| a third product's support alias | 7 |
| a personal alias on a product domain | 4 |
| the third product's other alias | 3 |
| every other address | 1 (Bcc-like; a colleague group at one organization is all one domain, so 0) |

Three or more outside domains finds the five real aliases and nothing else. Hundreds of plus addresses of a Gmail
account are yours outright.

## Design

### 1. A route: an address that reaches an account

A **route** of an account is an address that isn't yours (`own`) but whose mail lands in that account: "it reaches you".
It is **never** "you send from it": one of the owner's aliases also sends their app's notifications (about 180 in the
Inbox), and calling it yours would make them sent mail to People, waiting, newsletters and categories. Routes reach exactly one
thing: whether the reader is addressed (`readerIn`).

- **Plus addressing**, at once and without storing anything: `base+tag@domain` reaches you when `base@domain` is yours
  (an account or `own`). In `readerIn` itself, so every caller has it.
- **A learned route**, from evidence: a received message is evidence for each address in its To when
  - it isn't a draft, sent, from one of your addresses, in Spam or Trash;
  - it has no `List-Id`;
  - none of your addresses, nor a route of its account, is in its To or Cc;
  - its To has at most `ROUTE_TO_MAX` (3) addresses;
  - the address isn't the sender's, and the sender's registrable domain (`registrableDomain`, `@terno/core`) isn't the
    address's own.
  
  Each piece of evidence is one row per (account, address, sender domain). When an address has `ROUTE_DOMAINS` (3)
  distinct outside domains within `ROUTE_WINDOW_MS` (180 days), it becomes a route of that account, and its evidence
  rows go. Bulk mail counts (services send notifications to an alias too); Spam never does (the owner's rule).

### 2. Storage (both stores)

SQLite (a shape-only step: two tables, an index):

```sql
CREATE TABLE route_evidence (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  domain TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (account_id, address, domain)
) WITHOUT ROWID;
CREATE INDEX route_evidence_at ON route_evidence(at);
CREATE TABLE routes (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  learned_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, address)
) WITHOUT ROWID;
```

IndexedDB: the same two stores in a version bump. Bounds: evidence older than 180 days is pruned in the write that adds
evidence (by `at`), and the table is held at `ROUTE_EVIDENCE_MAX` (5,000) rows, oldest first. Routes are a handful per
account; at most `ROUTES_MAX` (50) per account, a new one past that never learned.

### 3. Learning

- **At ingest** (`packages/db/src/ingest.ts`, idb's ingest): a received message that qualifies writes its evidence in
  the ingest transaction, before any reader reads it. The third domain's own message is therefore read as addressed.
  Cost: a few keyed writes for mail that qualifies, nothing for mail addressed to you (most mail).
- **For mail already stored**: one background slice (plan 112) over received messages of the last 180 days, by id, in
  windows, queued by the migration step (`route_backfill (after_id)`, as `sent_dates_backfill`). No migration rewrites
  rows: the step only adds the tables and the queue row.
- **What a new route changes**, in the write that learns it, per account:
  - **re-read**: messages of the last 14 days (the dated check's window) in that account, to that address, that the
    dated reader recorded **nothing asked** and made no item from, lose their `dated_nothing_asked` row and are queued
    again (`dated.marks.queueScan`). Bounded by the window; with nothing made from them there is nothing to duplicate.
    The follow-ups reader of their mail is not re-run (its "nothing" isn't recorded as a fact anything removes).
  - **shown early**: an open dated `respond` item read from such a message, not shown early, is checked again by the
    backend with the reader's own rule (`shownEarly`, now addressed "to") and set early when it holds. The call request above
    lands in Waiting on you without a model call.
  - `today.changed()`, so What matters reads again.

### 4. Reading

- `readerIn(to, cc, own, routes?)`: "to" when an own address, a plus address of one, or a route is in To; "cc" likewise
  in Cc; else "none". Each store's `dated.source` and `followups.source` pass the account's routes (one keyed read).
- `readerAddressed` keeps widening with the prompts' identity; routes are already in the store's reading.
- Not changed: `ownAddresses`, `correspondents.own`, the prompts' identity (`promptIdentity`), summaries'
  `ownEmails`, impersonation checks. Routes are local to the device: each device holds the mail it learns them from.

### 5. Problem reports are asks (dated prompt v18)

The ask rule gains: someone using the reader's product or service (a customer, a client, a user) who writes to the
reader that something of the reader's fails or that they need a change to their account or plan ("the export button
does nothing since the update", "I can't log in", "quisiera pasar al plan básico") is asking for help, even with no
question: an "ask", its text whom to help and with what ("Help Marta move to the basic plan", "Help Omar with the error
exporting his invoices"). Not a service's own notice that something failed (that is an alert, as now), not a newsletter's
incident report, and not news that something of theirs failed with nothing the reader can do. `DATED_PROMPT_VERSION` 18;
`DATED_NOTHING_ASKED_SINCE` stays 12 (v17's verdicts stand until mail is read again).

### 6. Settings

Nothing to type. The account's settings show what was learned, under the account's address: "Also reaches you at
support@example.com, sales@example.com" with a remove (×) per address that stops it counting (kept as removed, never learned
again). Only when there is at least one. en and es.

## Tests

- **core/store units:** `readerIn` with plus addresses (yours only; `x+y@other.com` isn't), routes in To and Cc; the
  evidence rule (each exclusion: List-Id, own in To/Cc, To over 3, same domain, the sender's own address, sent, draft,
  Spam); three outside domains make a route, two don't; a route removed is never learned again.
- **Store conformance (both stores):** evidence written at ingest; a route learned at the third domain, its evidence gone;
  the window and `ROUTE_EVIDENCE_MAX` prune; `ROUTES_MAX`; account removal cascades; `dated.source(...).readerIn` is "to"
  for mail to a route and to a plus address; the backfill slice learns the same routes as ingest would, in windows.
- **Backend:** a new route re-queues the 14 days' nothing-asked mail to it (and nothing older, nothing with an item, no
  other account's); an open respond item from such mail becomes early and moves to Waiting on you; an undated ask in mail
  to a route survives `askAllowed` (a fictional customer's plan change as a fixture); `today.changed` fires.
- **AI eval:** the dated real eval (`scripts/ai-real/dated.real.ts`) on the corpus before and after v18, no case worse;
  two new fictional cases (a customer's plan change, a customer's error report) and one negative (a service's outage
  notice asks nothing). The owner's two real messages are checked only in their own app, after landing.
- **Settings:** a unit for the learned list and its remove; e2e not needed (one row in an existing section), a screenshot
  light and dark.

## Performance

- Ingest: evidence only for qualifying mail (no own address in To/Cc, no List-Id): a keyed insert each, plus a pruning
  delete by index that touches only stale rows. Mail addressed to you costs one set lookup it already does.
- `dated.source`: one keyed read of the account's routes (a handful).
- Backfill: windows of `limit` messages by id within the slicer's budget, 180 days only. The perf gate for ingest
  (`pnpm test:perf`) and the migration gate (`migrations.perf.test.ts`, shape-only step) must hold.

## Out of scope

Reading `Delivered-To`, `X-Original-To` or `Received … for` headers (not stored, and not documented for every provider's
forwarding); summaries' and the categorizer's "you"; syncing routes between devices; pitches (the owner: fine as they
are); the words' look back being offered more visibly.

## Revisions after the Codex review

Codex (read-only, 12 points, `critique-484.out` in the session's scratchpad). All taken; these override the design above
where they differ.

1. **Plus addressing already works:** `addressKey` drops a `+tag`, and `readerIn` and `ownAddresses` compare keys. §1's
   plus rule is withdrawn. Routes are stored by `addressKey` too (a tagged alias pools with its base, as everywhere else).
2. **The right source:** `followups.source` reads your sent mail and is not touched. Their mail's reader uses
   `followups.owed.source`, which delegates to `dated.source` in both stores, so the one change in `dated.source` reaches
   both readers. A test covers the owed path.
3. **A route is the reader, not another recipient:** the worker builds `others` (names for `toAnother`) by excluding the
   prompts' identity only, so "Support, could you help?" to `Support <support@…>` would read as asked of someone else.
   `DatedSource` gains `readerKeys` (the recipient keys that matched: own or route), and the worker leaves those out of
   `others`. Ownership and impersonation checks stay as they are.
4. **No verdict is deleted before a new one commits:** both stores' `finish` already replace or remove a nothing-asked
   verdict when a scan reads the message again. The repair only queues the mark (`queueScan`); the verdict stands until
   that reading commits.
5. **A repair reading adds asks, nothing else:** a message read again under a new route could settle, move or replace
   today's items from old mail. The mark carries the repair (a third source, `route`, beside `live` and `scan`), and the
   worker keeps only new `ask` and `respond` rows from it: `settled`, `moved`, `movedPromises` and `replaced` are dropped,
   and it never records "nothing asked" over a verdict (a reading that finds nothing leaves the old one).
6. **Not twice with your words:** a message with a `wanted_items` row (your words already surfaced it, or you acted on
   it) is never queued for repair.
7. **A reading in flight when a route is learned** keeps the addressing it started with. Rare (another message to the
   same alias read in the seconds the third domain's mail arrives), and the next mail to the route reads right; not
   guarded (the review-round cap). Recorded here.
8. **Shown early, by its own write:** a stored `respond` can't meet the repair's nothing-asked rule, so its candidates
   are their own read: open `respond` items, dated, not early, from mail of the account to the route within 14 days. The
   backend rechecks each with `shownEarly` on the item's quote and the message's text and source (person, relay, the
   other recipients, addressed "to"); a missing source or body is skipped. The store gets `dated.markEarly(ids)`: one
   conditional write (`state = 'open' AND kind = 'respond' AND early = 0`) that sets only `early`, never the revision,
   deferral or schedule, so Later and its Undo keep working; Undo's snapshot puts back exactly what it saved. A deferred
   item stays in Coming up and one past the seven days stays Ahead (`datedGroupAt` decides, unchanged).
9. **Bounded, resumable repair:** learning a route writes a `route_repairs (account_id, address)` row in the same
   transaction. The backend's dated worker takes one at a time when it's idle: it walks the account's received mail of
   the last 14 days through the existing scan walk (`SCAN_WALK`, 3,000 newest; recipients are unindexed JSON, so this is
   the bound), picks at most `SCAN_PICKS` (300), queues them, marks early, deletes the row, and wakes the reader. Nothing
   is queued for an account whose AI or dated reading is off (the gate's `reads`); the row stays until it reads.
10. **Only sole-recipient evidence:** a message is evidence only when its To is exactly one address and its Cc has none of
    yours (on the owner's mailbox every message to the five aliases had one To). Co-recipients are never learned, and
    the result doesn't depend on arrival order. A sender domain `registrableDomain` can't read is no evidence.
11. **Persistence, completed:** `routes` gains `removed_at` (a remove in Settings keeps the row as a tombstone; a removed
    route is never learned again and counts toward `ROUTES_MAX`); evidence keeps the newest `at` per key under
    out-of-order ingest (`MAX`); a route whose address is later yours (`own`) is harmless (`own` is checked first) and
    is dropped by the next learning write. IndexedDB: the stores join the account's explicit delete, the backfill's
    cursor is a meta row as the other upgrades' are, and eviction walks the evidence (≤ 5,000 rows) by `at`. Evidence
    learned before a filter trashes the message stands: three outside domains are needed anyway.
12. **The prompt's validation keeps real mail out of the harness:** v18 is measured on the fictional corpus and three
    new fictional fixtures (a customer's plan change, a customer's error report, a service's outage notice that stays
    an alert), run through the worker with a route in To. The owner's two real messages are checked only in their own
    app after landing, never through `scripts/ai-real`. The prompt snapshot (`packages/ai/src/dated.test.ts`) and the
    shared request vectors (`packages/backend/src/shared-requests.test.ts`) are regenerated. The rule names the line
    between an account's own failure ("I can't get in", "my payment failed and I need my plan changed": an ask) and a
    service's general outage notice (no request: an "alert" is only the reader's own account's, so a status page's
    notice is no item; the fixture is a resolved outage, read as nothing).

## What the Codex code review changed

Codex reviewed the five commits (12 findings). Each fix has a regression test that fails without it.

1. **A merge under a repair** (`finish` → "moved"): the repair's note stays, so the reading on the new thread is still a
   repair (`dated-routes.test.ts`, "1: …").
2. **A move of an open ask** became a new `respond` beside it (`checkDates`' conversion), which `repairOnly` kept without
   its settlement. A repair's model answer now loses its settlements, moves and replacements before `checkDates` ("2: …").
3. **Real mailbox details** in the plan, the prompt's examples, the eval cases and the tests: replaced with fictional ones
   (the repository is public); nothing of the owner's mail, addresses or correspondents is in the branch.
4. **A route removed with re-reads queued**: a repair reading is dropped unread when its message no longer reaches the
   reader (`readerIn` "none"), its verdict kept ("4: …").
5. **Your words' item made meanwhile**: `repairs.eligible` is checked as a repair is taken (verdict there, no dated or
   words item). The commit-time race (a words reading committing during the repair's model call) is left: rare, and
   its worst case is one extra row the user can remove.
6. **The repair's walk**: one walk per account for all its pending routes (`candidates({ addresses })`), not one per
   route. It is the same walk as the 14-day check's (`scanCandidates`), once per route learned.
7. **A repair note outliving its mark**: `rereading` holds only while the scan mark it was queued with is there (same
   `queued_at`); a consumed, cleared or pruned mark leaves a note that restricts nothing (conformance, both stores).
8. **A recipient list too long to keep** (`recipientList(...).tooLong`) was read as empty by the backfill: such mail is no
   evidence now (`storedRecipients`; `packages/db/src/routes.test.ts`).
9. **A removed route that became yours** lost its tombstone: only live routes that became yours are dropped, with their
   repairs (conformance, both stores).
10. **An account read again** wakes the reader, so a repair it kept while off runs then ("10: …").
11. **The migration's seed** (v103 once rebased onto plan 483's v102) read the whole messages table (`max(id)` with `HAVING`): `ORDER BY id DESC LIMIT 1` now.
12. **Undo after the row closed**: a restore reloads whichever row of that account is on screen
    (`account-routes.test.tsx`).

Also from the review: `followups.owed.source` reads routes (asserted in conformance).

## The eval (fictional corpus, GPT Luna, 264 cases)

| | found | wrong shown | invented | wrong words |
|---|---|---|---|---|
| v17 (base) | 188 / 190 | 0 | 0 | 3 |
| v18 | 190 / 190 | 0 | 0 | 3 |

- The problem reports: v17 found the plan change only; v18 finds all three. The two negatives (a resolved outage, a
  friend's news) stay empty on both.
- The cases that differed on one run (069, 113, 125, 139, 184, 203) were read three more times on each version: v18 is
  as good or better on every one (one Luna run is noisy).
- The eval caught an app check, not the prompt: "I can't log in to the portal" was read as the sender's own offer
  (`OFFERS` matched "i can" in "i can t"), so the model's ask was dropped. `OFFERS` no longer matches "can't", "can not",
  "could not", "no puedo" or "no podría" (`dated-routes.test.ts`). The words the three wrong-word cases had (a card's
  update said as the bill, a statement's card) are the same on v17.
- Spend: $0.30 in all, under fresh ledgers (`/tmp/terno-ai/spend-484*.jsonl`).
