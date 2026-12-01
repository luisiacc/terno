# Plan 323: To sort leaves out hidden accounts and folds look-alike mail

- **Status:** built.
- **Request (verbatim):** "here look these are from an account that i don't use a lot, its an account from work and its actually hidden from the inbox, if the account is hidden from the inbox, lets not show those suggestions inside the 'to sort' list. also these emails have similar titles, when they are from the same account [screenshot] i think we can group them, that way they don't see 6 things with just number changes in the subject, we need to do some performant prefix detection in that list so match those things, it needs to be fast and performant, use logic and performant algorithms for that."
- Screenshots: To sort for "Factura iuspro", 118 rows, most "Your receipt from Vercel Inc. #NNNN-NNNN" from one work account that is out of the all-accounts Inbox (plan 238).

## 1. What exists

- **To sort** (plans 80, 159, 192, 200): the sidebar's row counts `counts.categorySuggestions` (both stores' `pendingSuggestionCounts`, read in `getCounts`); Review's list is one page of up to 200 rows from `categorize.suggestions` → `store.categorize.pendingSuggestions({ categoryId, limit })`, newest first. Settings → Categories shows the same count through `categoryStats`.
- **Out of the all-accounts Inbox** (plan 238): `provider_config.unified = false`. SQLite reads it in `inboxHiding(db).accountsOff`, IndexedDB in `accountsOutOfInbox(db)`. The account's own Inbox still shows its mail.
- **A Review row's answers** (`review-actions.tsx`): pills drawn in the row (`ReviewControls`), real buttons laid over them from outside the listbox (`ReviewButtons`). `answerReview(threadId, categoryId, yes)` (`lib/categorize.ts`) is the one path for the pills, y / n, the thread menu and the reader's suggestion chip. Accepting is `addToCategory(ids)` (many ids, one snackbar with Undo); rejecting is `categorize.feedback`, one thread per call.
- **"The same subject, numbers aside"** (plan 89): `subjectIdentity(normalizeText(subject))` in `@terno/core` (`similar.ts`). It is what "Add similar → this subject" and the learned filters match by: "Your receipt from Vercel Inc. #2118-9945" and "…#2881-5327" have one identity. It's one regex pass per subject.
- What an action applies to in a list goes through `currentTargets()` (`lib/select.ts`).

## 2. Design

### Part 1: hidden accounts stay out of To sort

To sort is an all-accounts list, so it follows the all-accounts Inbox: a suggestion on a thread of an account out of it is neither listed nor counted.

- Both stores: `pendingSuggestionCounts` and `pendingSuggestions` take the accounts to leave out. `getCounts` passes the `accountsOff` it already reads; `categoryStats` (Settings' "N to review") reads them too, so both numbers agree with the list. `pendingSuggestions` leaves them out only when asked by category (Review's list): the reader's per-thread chip (`threadId`) still offers the suggestion on a thread opened from that account's own Inbox.
- SQLite: `AND t.account_id NOT IN (…)` on the thread row the query joins anyway (only with accounts off: the SQL is what it was otherwise). IndexedDB: one Set probe per decision.
- The categorizer still makes the suggestions (nothing is deleted); putting the account back in the Inbox brings them back.

### Part 2: look-alike rows fold into one

**The key.** Two rows fold together when they have the same account, the same sender address (lower-cased) and the same `subjectIdentity` of a non-empty subject: plan 89's notion, so a folded row is exactly what "Add similar → this subject" would add, and the fold, the offer and a filter never disagree. That's prefix-and-suffix detection around the numbers wherever they are, in one pass: each row's key is one regex pass over its subject, and rows are bucketed in a `Map`. O(total subject length) for the page (≤ 200 rows), no pairwise comparison, no sort. A Vercel receipt "#2118-9945" and a Resend "n.º 2481-6690" don't fold (different sender); one sender's "Weekly report" and "Weekly digest" don't (their words differ, not only their numbers).

**Where.** `apps/web/src/lib/review-groups.ts`: a pure `foldReview(rows, { unfolded, keep })` returns the rows to show (one per group, at the place of its newest member, all else in order) and each shown row's members, and a small store (`useReviewGroups`) holding the shown rows' groups, published with the page (`fetchPage`'s `publish`, as Put away's placements). `groupIds(id)` gives a row's threads (`[id]` for an ordinary row).

**The row stands for its threads, everywhere in Review.** `answerReview` answers `groupIds(threadId)`: the pills, y / n, the thread menu's Add / Not, and the reader's chip (it answers what y / n would). `currentTargets()` expands a folded row in Review too, so archive, delete, a move or the selection bar act on what the row shows, as a collapsed conversation does in Mail.

- Accept: one `addToCategory(ids)` (one snackbar, "6 added", one Undo).
- Reject: a new `categorize.reject { categoryId, threadIds }` (≤ 200), the same store call per thread in one request, one `notifyChanged`. `categorize.feedback` stays for single answers.

**What it looks like.** The newest member's avatar, sender, date and subject, so it reads like the rows around it. After the subject, a quiet neutral pill "5 more" (the message count's look, plan 194). The accept pill says the number: "Add 6 to Factura iuspro". × is named "None of these 6 are Factura iuspro". The reader's chip on a folded row says "Factura iuspro? 6" (the same neutral count).

**Unfolding.** "5 more" is a button (laid over its pill like the others, reachable by Tab on the open row): it unfolds that group for the rest of this Review visit. Its rows come back one by one (the list reloads, the open row stays), each answering itself. The unfolded keys are per category and forgotten when Review is left.

**Selection survives.** The fold never hides the open thread: if it belongs to a group, it is the row that stands for it (new mail arriving in the group doesn't close the reader).

## 3. Tests

- `review-groups.test.ts` (unit): folds by account + sender + subject identity; never across accounts or senders; a group of one is a plain row; the row is placed at the newest member; `keep` makes the open thread the row; an unfolded key stays apart; empty subjects never fold; case of the address doesn't matter.
- Store conformance (both engines): a suggestion on an account out of the all-accounts Inbox is neither in `pendingSuggestions({ categoryId })` nor in `getCounts().categorySuggestions` nor `categoryStats`; the per-thread read still has it; back in the Inbox, it's back. `categorize.reject` of several threads rejects each.
- `categorize.test.ts` (unit): `answerReview` on a folded row accepts / rejects every member, bumps the count by their number, and the row leaves.
- e2e (`review` spec): a seeded group of three look-alike receipts shows as one row with "2 more"; "Add 3 to C" files all three; "2 more" unfolds them.

## 4. Performance

- Counts: one more `NOT IN` on a row the query already reads, only when an account is out. The perf gates covering `getCounts` (`pnpm test:perf`) run.
- The fold: ≤ 200 rows, a regex pass and a Map insert each (microseconds), in the page's own fetch; no render does it. Rows rendered: fewer, never more.

## 5. Out of scope

- Folding outside To sort (the Inbox, a category).
- Fuzzy matching beyond numbers (a sender's subjects that differ in words): it would fold mail that "Add similar" wouldn't add.
- Deleting the hidden account's suggestions or stopping the categorizer for it.

## Revisions after the Codex review

1. **The fold is not "Add similar".** It groups the loaded suggestions (one account, one page) by the row's own sender and subject; "Add similar → this subject" stays the wider rule (every account, threads with no suggestion), with its own count. §2's claim that the two are exactly one scope is dropped.
2. **Key facts.** The row's `fromEmail` and subject are the thread's latest, the offer's the root inbound message. For the mail this is about (one-message receipts) they are the same; a reply from someone else can only keep a thread apart, never fold unrelated mail. Kept as is.
3. **Selection in flight.** The fold runs when the answer is back (`keep` is read then, not when asked), so only the commit's own frame is left. The open thread is never folded away.
4. **Checked rows.** `keep` is the open thread and the checked ones: a checked thread is its group's row, so a newer arrival can't drop it from the selection. Unfolding a checked group checks its threads.
5. **Unread of the members.** The optimistic unread bump counts only rows on screen; the counts event corrects it a moment later, as for any action on rows not loaded. Accepted.
6. **Every way to act on a row expands it:** `currentTargets()`, the thread menu's `targetFor` and the drag payload all go through `groupsOf(ids)`.
7. **The reader's chip outside the list.** `answerReview` expands and bumps the count only for a thread that is a row of the list in view; any other is answered alone, without the bump.
8. **Rejecting a group:** `categorize.reject { categoryId, threadIds }` rejects one thread at a time in the store (as `feedback` does) and notifies the ones done, also when one fails partway (then it throws, and the client reloads the list and counts: the rows still pending come back).
9. **A grouped accept failing partway** is `addToCategory`'s existing behaviour for any multi-thread add (failure snack, the list reloads). Not changed here.
10. **Forwarding:** accepting a group is answering each of its suggestions, so a category that forwards new mail forwards each, as answering them one by one would (`source: "suggestion"`). Stated, kept.
11. **Overlay measuring:** the "N more" pill has its own measured slot, and the layer measures again when a group's size changes (it is part of `tick`). Unfolding from the keyboard gives focus back to the list.
12. **Settings' "N to review"** reads the live `counts.categorySuggestions`, the sidebar's number, not the stats call's snapshot.

## What the Codex code review changed

1. **Unfolding a checked group** checks its threads only once they are rows, and only if the group is still checked then (`unfoldGroup` awaits the reload): no selection of threads no row shows.
2. **A drop** (Trash, Archive, Spam, Starred, a folder, a category) reads every thread of a folded row: `listRow(id)` (`state/list.ts`) is a row the list holds or a folded row's thread, and the drag facts, `targetRows`, `addToCategory`, `moveToCategory`, `isExclusivelyIn` and the category picker all read through it.
3. **Edits reach the folded threads:** `patchRows` also patches the groups' rows (`patchMembers`), so a star, a read or a filing on a folded row is what the next action reads (Star then Unstar works).
4. **An account taken out meanwhile** (another window; a List reader deferring the refresh): `groupOf` gives no group for it, and `answerReview` answers the open thread alone and moves no count.
5. **`categorize.reject`** runs in the backend's time-budgeted slices past a handful (`sliced`), as filing does.
6. **The selection bar** counts what an action takes in Review (a folded row's every thread); the thread menu's Add / Not say the number as the pills do.
7. **The category picker** reads memberships from every target thread (2).
8. **Coming back to Review** keeps the thread it reopens (the remembered place's) as its group's row.
9. **Overlay measuring** finds the "N more" pills in one pass, and a press is placed by direct child access for the other parts.
10. **Tests:** the folded row is axe-scanned, Tab reaches "1 more", Enter unfolds it and gives the list focus back. Regression tests for 1, 3, 4 (unit), 5 (backend) and 2/7 (`listRow`).

Other specs that seeded look-alike suggestions (`categorize.spec.ts`) now give them subjects in other words, so they still test one row at a time.
