# Plan 439: a newsletter in Gmail's Promotions is in Newsletters

## Request

The owner, 2026-12-12, trying plan 419's pills on the phone:

> i think we're classifying wrongly into 'promotions' some things that are newsletters, if it falls into both, it should be
> in newsletters, this is when i was trying it on the phone for the 'newsletters' tab, specifically with the 'ziemek from
> hunter' contact and title 'cold email 101: lets rewrite your email', you can inspect this in the local installed copy to
> see that email classification

## What exists

Plan 419 §2 and §4 split the phone's Inbox into pills:

- **Inbox** (`part: "main"`): the plain Inbox less its newsletters.
- **Newsletters** (`part: "newsletters"`): the *plain Inbox's* newsletters (`newsletterSql` / `newsletterTest`: the
  `newsletter` fact, not starred, never answered, not Social, not from a kept sender).
- **Promotions** (`tab: "promotions"`, no account): Gmail's Promotions of the scope's accounts that separate tabs.
- **All** (`part: "all"`): every Inbox thread, tabs included.

The plain Inbox leaves out the tabs its accounts separate (`hidingSql`'s `tabsOff`), and Newsletters is a part of it, so a
newsletter Gmail files under Promotions is only ever under Promotions. In the owner's mailbox (a copy of the installed
profile, 2026-12-12) the conversation asked about is `tab = 1, newsletter = 1`, and it's the common case, not an edge:

| Inbox threads | not a newsletter | newsletter |
| --- | --- | --- |
| no tab | 4 812 | 72 |
| Promotions | 113 | **767** (418 unread) |
| Social | 3 | 181 (never a newsletter, by rule) |

So the Newsletters pill held 72 conversations and Promotions 880, most of them newsletters.

## Design

A conversation that's both a newsletter and in Promotions is in **Newsletters**, not Promotions.

- **Newsletters** is the Inbox's newsletters *whatever tab they're in*: the plain Inbox's hiding without the tabs (All's:
  hidden categories and plan 238's kept-out accounts still apply), then the newsletter test, unchanged. Social stays out
  (the test's `tab != 2`, plan 145's rule). Outlook's Other follows the same rule as Promotions: a newsletter there is in
  Newsletters (the phone has no Other pill; Other's own list, from the menu, still lists it, as All does).
- **Promotions** (the pill) is Gmail's Promotions **less its newsletters**: the list asks `tab: "promotions", part:
  "main"`. `part` keeps one meaning: the newsletter split of an Inbox list. On a tab only `main` is allowed (the tab less
  its newsletters); Newsletters and All already take in every tab. The desktop's Promotions tab sends no part and is
  unchanged (the desktop has no Newsletters list beside it).
- **Inbox** (`main`) is unchanged: the plain Inbox less its newsletters. **All** is unchanged.
- **Counts** (`inboxPartCounts`, both stores): Newsletters counts the new list; Inbox stays the plain Inbox less the
  newsletters *inside* it (the newsletter walk also sums which of them the tab hiding keeps); Promotions counts the tab's
  unread less its newsletters.
- **Moves** (`staysInView`): in Newsletters, Primary or Promotions keeps a row (it's still a newsletter); Social takes it
  out. Starring still takes it out. Not a newsletter sends it back to Promotions when Gmail has it there (the list it
  now belongs to), as the menu already says.
- **Contract**: `tabScope` lets `part: "main"` ride with a tab; `errors.part.alone` keeps folders and categories, and a
  new `errors.part.tab` says Newsletters and All take a tab in already (en and es).

No migration: the fact and indexes are plan 419's. The Newsletters list still walks `threads_news_*` (dropping the tab
test only removes a row test); Promotions still walks `threads_tab_*`, testing the newsletter columns on the rows it reads.

## Tests

- Conformance (`packages/store/src/conformance/newsletters.ts`, both stores): a Promotions-tabbed newsletter is in
  Newsletters, not in the Promotions pill's list (`tab + part: "main"`), still in the plain tab list and All; counts match
  the lists (main, newsletters, promotions) including it; select-all scope ids match the lists.
- Query-plan test: Promotions less newsletters still walks the tab index.
- `thread-actions.test.ts`: Newsletters keeps a row moved to Primary or Promotions, drops one moved to Social.
- Contract: `part: "main"` with a tab parses; `newsletters`/`all` with a tab don't.
- Phone: the Promotions pill's source carries `part: "main"`.

## Out of scope

The desktop's Promotions tab and the What matters digest (it already takes Promotions newsletters).

## Revisions after the Codex review

Codex's critique of the plan (10 points), against the code:

1. **A newsletter in a hidden category leaves every pill.** Kept, on purpose: a hidden category means "not in my Inbox",
   and All already hides it; the category lists it. Stated in the conformance suite.
2. Promotions' accounts for one named account (`checkTab`, not `tabAccounts`): unchanged by this plan; the pill only shows
   where `promotionsShown` says an account separates it. Not taken.
3. **A bulk act on the pill through RPC.** Added: select all (unread) in Promotions archives its own rows, never the
   newsletters beside them (`inbox-parts.test.ts`).
4. **`keepIds` stays inside the pill.** Both stores test the split on kept rows (SQLite's `listSql`, IndexedDB's
   `tabKeeps`); a kept newsletter never shows in the pill, in one account and across accounts (conformance).
5. Unstar in Promotions (a starred newsletter is in the pill, unstarred it leaves): the list's refresh moves it, as it does
   for any fact change; not worth a second place type.
6. **"Not a newsletter" said "back in your Inbox".** It may go back to Promotions now: the snack says "{sender} is no
   longer in Newsletters" ("ya no está en Boletines").
7. `main` with any tab: kept generic (a tab less its newsletters); only Promotions asks for it. Social has none by rule.
8. The partition assertion: rewritten (the plain Inbox is Main plus the newsletters it holds).
9–10. **Perf.** The pill's first page, next page and select-all join both stores' plan 419 perf cases, including the 98 %
   newsletters mailbox where the pill is sparse.

## Revisions after the Codex code review

1. **The Promotions badge read a row per unread Promotion.** Now the tab's unread total stays index-only
   (`threads_unread_tab`), less the unread newsletters in the tab, counted index-only on `threads_news_acct` (it carries
   every column the newsletter test reads).
2. **"Not a newsletter" failing said "back to your Inbox".** Now "Couldn't take this sender out of Newsletters" (es too);
   the phone's menu test follows the new confirmation.
3. Not taken: a covering index for a Promotions tab that's almost all newsletters (Codex's 50k-Promotions, 10-eligible
   probe). In the perf mailbox the pill's pages cost what the plain tab's do (98 % newsletters: 10.7 vs 9.9 ms p95, same
   run, a loaded machine); a new index waits for a gate that fails on a quiet one.
4. Not taken: a message labelled both Promotions and Updates is classified differently by the two stores' fact inputs
   (pre-existing; Gmail gives one category, `tabs.ts`). Unstar in the pill: see the plan's revision 5.
