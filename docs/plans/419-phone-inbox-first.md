# 419 · The phone opens on the Inbox: one Mailboxes menu, and Newsletters and Promotions as pills

> Numbered 412 on the phone branch (its commits say so); renumbered 419 when the branch was rebased onto main, which has its own 412.

## The request (owner, 2026-12-11, verbatim)

> here i don't like this at all, we need to redesign this, lets have similar to our inbox, at the top an 'inbox' that's
> the unified inbox, then the 'all inbox' other inbxoes like sent and followups, then below each individual account that i
> can tap into, inside them we need some kind of way wihta popup or something to search inside that accounts subfolders /
> subinboxes / get astra 6.3 to make 5 proposals of designs here of these pages including everything i just mentioned,
> this needs to improve, also different icons.

> what do you think about just showing the all inbxo by default, and have a button on the right for controlling which
> folder is visible now and if they want to see another account too. also inside an inbox, by default it should hide
> newsletters and promotions and make those 2 into tabs, and then have an All tab at the end that just shows everything,
> if you like that i want to see proposals from then

> im not sure i like any of thise, selecting another account should be easier than 2 taps aaway, also we are having too
> much space from the top so the first email is seen more down below than it should

> no none of those are good, other accounts should be behind a menu , not displayed already, and for the newsletters
> promotions row, lets use soft pills for them

> lets do B, without the search box in the menu, with the dividers in the list and below the pills, also haptic feedback
> for the chips and the items in the menu

B is round 4's "searchable popover" (Astra, gpt-6.3-astra): the title "Inbox" at the bar's start with the scope small
under it, Compose and the menu's button at its end, soft pills under it, and a popover card from the button with the
accounts and Spaces (unread counts), the mailboxes in two columns, the provider labels and the categories. The mockups are
in the session's scratchpad (`inbox-header-r4.html`); rounds 2 and 3 were turned down.

## What exists

- **Mail tab (plan 397 §2, 385).** Its root is Mailboxes (design 03): all accounts' Inbox, each account's, Starred,
  Follow-ups, To sort, Show more (Sent, Drafts, Archive, Spam, Trash), the categories, each account's folders. On the tab's
  first focus it pushes the Inbox over itself without motion (Apple Mail's way), so Back from the Inbox says Mailboxes.
  `app/(tabs)/mail/list.tsx` is one mailbox's list (`MailboxParams`: view, accountId, categoryId, folder).
- **Spaces (plan 382 §6).** `lib/space.tsx`'s `SpaceProvider` is the phone's window: a space narrows every screen's "all
  accounts" reads. `ui/space-switcher.tsx` puts its switch at the start of Mailboxes' bar while spaces are on.
- **Gmail's tabs and Outlook's Other (plans 86, 275).** `threads.tab` (0 Inbox, 1 Promotions, 2 Social, 3 Other). The
  plain Inbox leaves out tabbed threads of the accounts that separate them, plan 83's hidden categories and (all accounts'
  Inbox) plan 238's accounts kept out (`inbox-hiding.ts`). A tab's list is one account's (`tab` needs `accountId`, the
  index is `(account_id, tab, last_date)`). `Counts.tabUnread` is per account and tab. Terno never puts Gmail mail in a
  tab itself.
- **Newsletters (plans 145, 166).** What matters' digest takes inbox mail whose newest unread inbound message has a
  `List-Id` or bulk headers (`list_id`, `is_bulk`), from a thread that isn't a person's (`threads.person = 0`, plan 278's
  rules included), not starred, never answered, not Social, not Gmail's Updates, and not from a sender the user said isn't a
  newsletter (`today.notNewsletter`, synced, plan 348). It is worked out per scan, with no thread-level column, so no list
  or count can ask for it.
- **Thread facts (plan 17, 215, 278).** `threads.person` and `waiting_since` are worked out from a bounded newest-first
  walk of a thread's messages (`threadFactsNewestFirst`), written at ingest, after a person rule (the sender's threads again,
  in slices), and for old mail by the facts backfill in slices (`facts.wake()`).

## Design

### 1 · The Mail tab opens on the Inbox

The tab's root is the Inbox list. The Mailboxes screen goes; what it listed is in the menu (§3) and a Folders page.

- **Scope.** All accounts (the active Space's, when one is on), a Space, or one account. The account is the Mail tab's
  choice: it narrows Mail, never What matters or People, and isn't remembered: the tab opens on all accounts, as the owner
  asked. A Space stays the app's (plan 382), so picking one in the menu is the same switch as before. Picking an account
  outside the active Space leaves the Space for all accounts first. An account removed or hidden while chosen goes back to
  all accounts.
- **The bar (B).** At its start, the mailbox's name (`Inbox`, title weight, one line) with the scope under it in footnote
  (`All accounts`, the account's name, or the Space's). At its end, Compose (from the chosen account, as a list's does
  now) and the menu's button: the words **Mailboxes ⌄** in the accent, so it says what's inside. No large title. Settings
  stays reachable as on the other tabs: you, as your initials, at the bar's end after the menu's button.
- **Budget.** The first conversation's top is at most 170 pt from the screen's top on a 440 pt iPhone at rest (today's
  178 pt had no pills). Measured on the simulator.

### 2 · The pills

Under the bar, on the Inbox only: **Inbox · Newsletters · Promotions · All**, soft pills (`ui/pill-tabs.tsx`, a shared
part): the chosen one on the accent's tint with accent ink, the others on the quiet fill with secondary ink, the unread
count inside each in the pill's ink (none at 0), 32 pt tall with a 44 pt hit area, a hairline under the row. The row
scrolls sideways if it doesn't fit (large type, Spanish).

- **Inbox:** the plain Inbox less its newsletters (§4).
- **Newsletters:** the plain Inbox's newsletters only. Its rows' menu (and the reader's, opened from it) offers **Not a
  newsletter**: the sender goes on plan 166's list (the digest and Automated mail follow), its conversations come back to
  Inbox, with Undo.
- **Promotions:** Gmail's Promotions of the scope's accounts that separate tabs. Shown only when one of them does.
- **All:** the Inbox with its tabs and its newsletters (Promotions, Social, Other included). The user's own choices still
  hold: hidden categories (plan 83) and accounts kept out of all accounts' Inbox (plan 238).

A pill's change is a selection haptic (`haptic.selection`) on the press, the list swaps without motion (a tab switch is a
peer, plan 399), and each pill keeps its own scroll place for the session. A scope change keeps the pill; one that no longer
exists (Promotions with no Gmail account) falls back to Inbox. Social and Other aren't pills: they're in All and in the menu.

### 3 · The menu (popover)

`ui/mailbox-menu.tsx`, opened by Mailboxes ⌄: a card anchored under the button at the screen's end (≈ 330 pt wide, 351 on
a 375 pt phone), over a dimmed list, as tall as the room down to the tab bar and scrolling inside. Rows are 44 pt, with a
**hairline between every two rows** (inset to the label's start) and section headings in footnote:

1. **Accounts and Spaces:** All accounts (the inboxes icon), each Space (the stack icon) while spaces are on, each account
   (its colored diamond), each with its Inbox's unread count. The scope in use is ticked on the accent's tint.
2. **Mailboxes,** two columns: Inbox, Sent, Drafts, Follow-ups (where offered and listing something), Starred, Archive,
   To sort (with suggestions waiting), Spam, Trash; the counts the Mailboxes screen had (Follow-ups' late, To sort's
   suggestions, Archive's and Spam's unread).
3. **Labels from your provider:** Social and Other, when an account in scope has them, with their unread.
4. **Categories,** two columns, their dots and unread.
5. **Folders ›**, when an account in scope has folders: the Folders page.

No search field (the owner took it out). A row's press is a selection haptic, then the menu closes. An account, a Space or
All accounts re-scopes the Inbox in place. Inbox closes it. Any other mailbox, Social, Other or a category pushes its list
(`list.tsx`) for the scope (one account's, or the Space's), with Back to Inbox, as today. Drafts, Follow-ups and To sort push
their pages. The card opens from the button (opacity and a 0.96 scale toward its corner, 100 ms, `EASE_OUT`; opacity alone
under Reduce Motion) and closes by fading. Tap outside, Back on Android or the VoiceOver escape closes it. It's a `menu`
with each row a `menuitem` with its count and selection said. The same card on Android.

**Folders page** (`app/(tabs)/mail/folders.tsx`): each scope account's folder tree under its name (one account: no
heading), as Mailboxes drew it (`folderRows`), each pushing its list.

### 4 · Newsletters in the store

A thread's newsletter state is a **thread fact**, worked out where `person` is:

- `threads.newsletter` (INTEGER, NULL until worked out): 1 when the newest inbound visible message has `list_id` or
  `is_bulk`, isn't Gmail's Updates, the thread's `person` is 0 and its sender isn't on the not-a-newsletter list; else 0.
  The walk that decides `person` decides it (`threadFactsNewestFirst`); `FactContext` gets `notNewsletter(key)`.
- **When it's worked out:** at ingest with the other facts; for a sender put on or taken off the not-a-newsletter list
  (locally or by sync), their threads again, in slices, as a person rule does (plan 278); for old mail by the facts
  backfill, which takes threads whose `newsletter` is NULL. The migration (v97) only adds the column and indexes (shape
  only, ≤ 1 s at 50k); nothing is rewritten in it.
- **The query.** A newsletter is `newsletter = 1 AND is_starred = 0 AND has_sent = 0` (starring or answering takes one out
  at once, without a fact pass), on the plain Inbox. Partial indexes `threads_news_date (last_date DESC, id DESC)` and
  `threads_news_acct (account_id, last_date DESC, id DESC)`, both `WHERE in_inbox = 1 AND newsletter = 1`, and their id
  forms for scopes. Until a thread's fact is worked out (NULL), it's in Inbox: nothing is hidden on a guess.
- **Lists.** The inbox view takes `part`: `"main"` (the plain Inbox less newsletters), `"newsletters"`, `"all"` (no tab or
  newsletter hiding); absent, today's plain Inbox (the desktop's, unchanged). `tab` no longer needs `accountId`: without
  it, it's every account's (in the space's `accounts`) that separates tabs, on a new index `threads_tab_all (tab,
  last_date DESC, id DESC) WHERE in_inbox = 1 AND tab > 0`. Select-all scopes (`threadScope`) take the same.
- **Counts.** `Counts.newsletterUnread` (per account, unread newsletters in the plain Inbox), beside `tabUnread`. The phone
  works out each pill's number for its scope: Inbox = inbox unread − newsletters'; Newsletters; Promotions = the tabs';
  All = inbox unread + every tab's of the accounts that separate them.
- **Both stores.** SQLite (`packages/db`) and IndexedDB (`packages/idb`) through the store contract and its conformance
  suite. The phone's engine is SQLite.
- **Events.** A fact change marks the thread for search (as now) and moves its list and counts (the `changed` / `counts`
  events the phone already listens to).

The desktop keeps its lists as they are (no `part`); a later plan can give it the pills.

## Tests

- core: the newsletter fact (newest inbound bulk or `List-Id`, a person's thread, Updates, the not-a-newsletter key, the
  walk's equality with `threadFacts`); the contract's `tab` without `accountId`, `part` only on the inbox view.
- db + idb (conformance): the four lists and their counts at the edges (starred, answered, a NULL fact, a tabbed account
  that doesn't separate, a hidden category, an account kept out, a space); a not-a-newsletter sender's threads moving in
  slices and back on Undo; the backfill filling NULLs; the migration's shape (`migration-rule.test.ts`).
- perf: the four lists' first page and the counts at 50k in both stores (`queries.perf`, `load.perf.test.ts`), and the
  migration at 50k (`migrations.perf.test.ts`).
- phone: the scope (`lib/mail-scope.ts`: a Space left for an account outside it, a lost account, pills available and their
  counts), the menu's rows (`lib/mailbox-menu.ts`, apart from the drawing, like `mailboxes.ts`), the pill row's selection
  and haptic, Not a newsletter's Undo.
- simulator: light and dark, 440 and 375 pt, Spanish; the first conversation's y; the menu's haptics on a device.

## Perf

The lists walk partial indexes and test a row's own columns; counts read the partial indexes. The fact rides the walk that
already decides `person` (no extra read per message). The backfill and a sender's re-facting run in the slicer's budget.
The menu is a bounded list (accounts, Spaces, nine mailboxes, labels, categories), drawn when opened.

## Out of scope

- The desktop's pills (it keeps plan 86's tabs).
- A search field in the menu (the owner removed it); a folder search on the Folders page later if asked.
- Remembering the account chosen across launches.
- Moving a conversation to Newsletters by hand (only Not a newsletter, the other way).

## Revisions after the Codex review

Codex (`codex exec`, read-only) made 12 points against the code; each changes the design as follows.

1. **Select-all follows the list.** `part` goes through `packages/backend/src/scope.ts` (`resolveThreadScope`,
   `countThreadScope`) and both stores' scope queries, with the list's predicate shared, not restated. `part` is the inbox
   view's alone: with a tab, folder or category it's refused. A test archives everything in Newsletters and the rest of the
   Inbox stays.
2. **Every account's tab is a resolved list of accounts.** The backend resolves once, for list, count and select-all, the
   accounts a tab without `accountId` covers: those in scope (the space's `accounts`; all accounts' leaves out plan 238's)
   that have the tab (`hasTab`) and separate tabs (`separatesTabs`), and passes them to the store as `tabAccounts`. SQLite
   merges the accounts' existing `(account_id, tab, …)` index walks (as a space's lists do); no new tab index. One account's
   tab (the desktop's) is unchanged.
3. **The pills' counts are the pills' predicates.** The sidebar's counts stay as they are. A new store read,
   `inboxPartCounts(scope)`, counts unread threads with the same predicates as the four lists (hidden categories, accounts
   kept out, a space naming one), and the RPC `counts.inboxParts({ accountId?, accounts? })` serves it. Its tests include a
   hidden category's Promotion and a kept-out Gmail account inside a space.
4. **What keeps mail out of Newsletters.** As the digest: a person's thread, Gmail's Updates, a sign-in code
   (`threads.code` or the message's `code`), a sender named like a security desk that you've never written to
   (`suspiciousSender`, moved to `@terno/core` with the fact walk's `written`), Social (`tab = 2`, at read: Social is in All
   whether or not the account separates it), starred, answered (`has_sent`), and the senders out of the digest
   (not-a-newsletter and What matters' shown senders, at read: 6).
5. **One computation for both stores.** The newsletter decision is in `decide()` in `packages/core/src/people.ts`, which
   `threadFacts` (ingest) and `threadFactsNewestFirst` (the walk) both reach, on the visible inbound message only (never the
   trashed fallback). A conversation whose newest visible inbound message is past the 200-message window is no newsletter.
   `has_sent` stays the reply rule, as the digest's.
6. **Exclusions at read, not in the fact.** The fact is the base eligibility plus the classified sender:
   `threads.newsletter` (NULL, 0, 1) and `threads.newsletter_from` (that message's `addressKey`). The senders out of the
   digest are applied at read, `newsletter_from NOT IN (…)` over a bounded list (≤ 500 + the shown senders) the backend
   passes. So a sender added, evicted, synced or put back by Undo moves their conversations at once, with no re-facting
   job that a quit could lose.
7. **Its own backfill.** The newsletter backfill has its own pending state (`newsletter IS NULL`), so Waiting's counts never
   go unknown during the upgrade, and a newsletter-only write marks nothing for search (search has no newsletter field).
8. **Query plans under skew.** The perf gate adds a mailbox that's nearly all newsletters (Main sparse), one with none
   (Newsletters empty), unread pages, a later page, and `inboxPartCounts`. If Main's walk is too slow where nearly
   everything is a newsletter, it gets a partial index of its own; measured first, not guessed.
9. **IndexedDB.** Its paths are specified in `packages/idb`: Newsletters walks an ordered index of its own (inbox, newsletter,
   date), never a page by sorting a bucket; the tab across accounts merges the accounts' ordered walks. Measured at 50k, cold
   and on later pages.
10. **One Mail scope for every destination.** `lib/mail-scope.tsx` gives the Mail stack its scope (all, a space, one
    account): the menu's counts, Compose's account, and every page the menu opens take it. Drafts, Follow-ups and To sort
    take `accountId` as `list.tsx` does. `firstInbox` stays: a lone account kept out of all accounts' Inbox opens on its own.
11. **Each pill keeps its place.** A pill once shown stays mounted (hidden while another is chosen), so its loaded pages
    and scroll stay; at most four lists, dropped when the scope changes (a new scope starts at its top).
12. **Not a newsletter names the classified sender.** The phone sends the thread (`today.notNewsletterThreads({
    threadIds })`); the backend reads `newsletter_from` and the name from that message, and adds it to plan 166's list
    with the same Undo. The reader opened from Newsletters offers it; after it, the reader stays on the conversation (it's
    in Inbox now) and the list loses the row.

## As built

- **A tab across accounts takes `accounts`** (the list the scope already resolves), not a separate `tabAccounts` param.
- **No IndexedDB version bump.** The new fields ride the existing stores; `LOGICAL_SCHEMA` is 97.
- **The menu's button says "Mailboxes ⌄"** (accent ink) rather than a bare folder glyph: the word says what's behind it.
  A one-line change if a glyph is preferred.
- **Open: a person's post to a company list is a newsletter.** A colleague's message to `everyone@` carries a `List-Id`,
  so plan 17 never counts it as a person's, and it lands in Newsletters (the digest takes it too, by the same rule).
  "Not a newsletter" puts it back. Excluding list posts from senders you've written to would need their conversations
  faced again on the first write to them, in both stores; left for its own plan.
- Checked on the iPhone 17 Pro Max simulator, light and dark: the first email starts at 165 pt; switching account from
  the menu re-scopes the Inbox in place; Sent pushes with Back; the pills switch with a tick.

## Astra's code review, the phone's side

- **2.** A folder's page reads its account only while it's in the Mail scope (`namedReads`); once it's out (the Space
  changed, the account removed) the page shows nothing of it and goes back. Before the accounts are known nothing is out.
- **3.** Drafts' Compose writes from the scope's account; a test holds every Mail page's Compose to it.
- **4.** The reader opened from Newsletters offers Not a newsletter under More (`readerMore`, tested as the reader
  builds it).
- **5.** Not a newsletter's Undo (the phone's, and plan 166's on the What matters page) is one `today.notNewslettersUndo`
  that puts back the sender the cap dropped, as the desktop's digest does.
- **6, 7.** The pill state is settled as drawn (`settlePills`): the chosen pill is always mounted, a pill that's gone gives
  way to Inbox and is forgotten, and an Inbox opened from a notification (`mailAccount.open`) starts at its Inbox pill,
  the same account's too.
- **8.** Promotions is a pill where `counts.inboxParts` says so (`promotionsShown`); until it answers, and for Social and
  Other in the menu, all accounts' leave out an account kept out of that Inbox (`tabbedAccounts`), as the backend does.
- **12.** The menu closes once (`closeOnce`): a second press while it fades is nothing, and a menu shut from outside (the
  screen left) never does what was chosen in it later.
- **13.** Each pill is a 44 pt target round its 32 pt pill, which grows with large text.

## Astra's code review, the stores' and backend's side

1. **A downloaded sign-in code moved a conversation out of every list.** A body that brings a code clears the newsletter
   fact, but every body download announced `views: false`, so the mounted Inbox, which didn't hold the conversation,
   ignored the event while its count rose. Both stores' `setBody` now report `newsletterChanged` (the conversation's
   `newsletter = 1` before and after the write differ), and the three body paths in the backend (the reader's hydrate and
   both sync sinks) announce `views: true` for it. Tests: the newsletters conformance (`newsletterChanged` true for the
   code, false for a plain body) and `backend.test.ts` (the `changed` event's `views`).
9. **An account outside the space named still counted Promotions.** `counts.inboxParts({ accountId: 1, accounts: [2] })`
   now resolves the intersection first. An empty scope returns zeros and `promotionsShown: false`, and Promotions' accounts
   come from the resolved scope (`tabAccounts(scope)`, one path for one account, a space and all). Both stores'
   `inboxPartCounts` also check the empty scope before counting Promotions. On the list path, the stores already
   intersect, but `inboxWhere` refused a tab the outside account lacks. It now checks the account's tab only when the
   scope reaches something.
   Tests: `inbox-parts.test.ts` (counts, list, `scopeCount` for each part and a tab) and the newsletters conformance.
10. **A search scope dropped `part`.** Zod stripped unknown keys, so `{ kind: "search", query, part: "newsletters" }`
    archived every match. Both `threadScope` variants are strict, and so are `threads.actScope`'s and
    `categories.addScope`'s requests. A search's `part`, `tab`, `folder` or `view`, or any misspelt key, is refused.
    Test: `contract-inbox-parts.test.ts`.
11. **The IndexedDB newsletter backfill read a long conversation whole.** Its queue now uses the facts queue's chunking: a
    conversation over `BIG_THREAD` messages becomes the newsletter queue's `big` and is read one chunk a slice by
    `bigSlice`, which takes the writer. For this queue the writer is `writeNewsletter`: the newsletter fact alone, a
    search-quiet column. SQLite's side was already bounded: `factsOf` is an indexed newest-first walk that stops at the
    200-message window. Test: `idb/src/facts.test.ts`, a 12,289-message list conversation that takes at least four slices
    and leaves search's sequence unchanged.

## After the owner's look (2026-12-12)

- No hairline under the pills, and none between the Inbox's rows (`ThreadList`'s `lines={false}`; other lists keep theirs).
- The menu is one row to a line: no two columns for the mailboxes, labels or categories ("looks cleaner").
- The reader's toolbar is Archive, Delete, Reply and More. Reply goes straight to Reply all when the conversation reaches
  others, else to Reply. More starts with Move to… and Forward, then Reply to the sender alone when the button replies to
  all, then the rest.
- The reader shows the sender's address under their name while a message is open. A long press on the sender (name or
  avatar, or VoiceOver's action) opens their page in the same tab's stack (`PERSON_ROUTES`; the page moved to
  `screens/person.tsx`): what's open between you, what's put off, your conversations, as the desktop's card. Never for one
  of your own addresses.

## After the owner's look (2026-12-13)

> lets also make the pills on top look more native with native components if possible, similar look to now, but maybe more native buttons when active

- Where iOS draws Liquid Glass (26 on, `isLiquidGlassAvailable()`), the chosen pill is the system's own glass (`GlassView` from `expo-glass-effect`, now a direct dependency; it was already linked natively through expo-router), "regular", tinted with the same `pill` token, as the bar's Search and Compose capsule is. The others keep the quiet fill, so the row looks as it did with the chosen one lifted into the system's material.
- Not interactive glass: the chosen pill does nothing on a press, and the others keep plan 437's squish, dim and haptics. The squish and bounce wrap the surface, so they're the same whether it's glass or not.
- Android and older iOS keep the flat tint. Reduce Transparency: the glass draws its own frosted fallback.
- Test: `pill-tabs.test.tsx` (the chosen pill is a `GlassView` on the `pill` tint, the others a `View` on the fill).
- Codex's code review (2026-12-13) found no regressions; it asked for one test, added: without Liquid Glass the chosen pill stays a flat `View` on the `pill` tint.
- Seen on the simulator (iPhone 17 Pro, iOS 26.1, Release build), light and dark: the chosen pill is the system's lit glass with its soft shadow (in dark a bright rim), the others as before; choosing another moves it.
