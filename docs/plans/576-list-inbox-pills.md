# 576 · List's Inbox pills: Important, Newsletters, Promotions, Everything

> Plan 578 (the owner, the same day) replaced two decisions here: Split has the pills too, and the fourth is All.

## The request (owner, 2026-12-26, verbatim)

> i thin kwe need the pills for 'improtant' 'news' 'promotions' that google has, like we do on mobile, for the list view
> mode, with numbers on them, similar logic to what we have on phone [screenshot of the List layout's Inbox] in this view,
> make them subtle

Asked before planning (two questions), the owner chose:

- The first pill is **Important** (the title beside it already says Inbox, so the phone's "Inbox" would repeat it).
- A fourth pill, **Everything**, keeps the phone's All, under a name that doesn't clash with the header's All | Unread.

## What exists

- **The phone's pills (plans 419, 439).** Inbox · Newsletters · Promotions · All over the Mail tab's Inbox
  (`apps/mobile/src/lib/inbox-pills.ts`, `app/(tabs)/mail/index.tsx`). Each pill is a list request:
  `main` → `{ view: "inbox", part: "main" }`, `newsletters` → `part: "newsletters"`, `promotions` →
  `{ tab: "promotions", part: "main" }` (every account in scope that separates tabs, no `accountId` needed), `all` →
  `part: "all"`. Promotions is a pill only while `counts.inboxParts` says `promotionsShown`. The counts are
  `counts.inboxParts({ accountId?, accounts? })`, the unread of each pill by the lists' own predicates, refetched on the
  `counts` and `changed` events. A pill that goes away (Promotions) falls back to the first; the pill stays across scope
  changes. Rows in Newsletters offer **Not a newsletter** (`@terno/client/today-actions`'s `notNewsletterThreads`, with
  Undo).
- **The backend and both stores already serve all of it**: `part` on the inbox view in `threads.list` and in
  `threadScope` (select-all, `threads.scopeCount`), `tab` without `accountId`, `counts.inboxParts`, the newsletter fact
  and its backfill, in SQLite and IndexedDB, with conformance and perf gates (plan 419). Plan 419 left "the desktop's
  pills" out of scope with exactly this in mind.
- **The shared place rules** (`@terno/client/thread-actions`): `ListPlace` already has `inboxPart`, and `staysInView`
  already knows that starring leaves Newsletters, a tab move stays in All, and so on. `inPlainInbox` ignores `inboxPart`
  and is false with a `gmailTab`.
- **The desktop's Inbox** (`apps/web/src/state/app.ts`, `state/list.ts`): `AppState` is the place (view, account,
  category, folder, `gmailTab`, own lists, space, query). `listKey()` names a list (and keys its saved scroll and
  selection, `places`); `currentScope()` is the one scope both the list request (`fetchPage`) and select-all use. The
  plain Inbox gets its top rows (pinned, due reminders) from `withTop`, only while `inPlainInbox`. A desktop `gmailTab` is
  one account's tab (`normal()` drops it without an account); the sidebar shows it under the account.
- **Back and Forward (plan 473)** remember a `Place` (`lib/place.ts`), which includes `gmailTab`.
- **The List layout (plan 24)** is `useAppearance().layout === "list"`. Its header is one row (`Header`'s `oneRow`):
  title, then the subtitle or search stats, a spacer, the filter control (All | Unread and More filters, or nothing in
  Lumen, whose chips are a row under the header), the search field and the actions. Split keeps a narrow list column.
- **Lumen's chips** (`ChipStrip`) fit their row by measuring a hidden copy and asking `lib/fit-strip.ts`'s `fitStrip`
  what fits; the rest goes behind More, and the chosen chip always shows.

## Design

### 1 · Where and when the pills show

Only in the **List layout**, only on the **plain Inbox** (`inPlainInbox`: any account, all accounts or a space; not a
category, folder, Gmail tab, Review, own list, or a search, which looks everywhere). Split is unchanged: its Inbox is
today's plain Inbox, as the owner asked for List alone.

The pills sit **on the title's line, right after the title** (Apple Mail's place for its categories, and there's room:
the line is mostly empty at any List width), in every design. Lumen's quick-filter chips stay on their own row under it.

### 2 · What each pill is

| Pill | List | Count (from `counts.inboxParts`) |
|---|---|---|
| **Important** | `part: "main"` (the Inbox less newsletters and the tabs kept apart) | `main` |
| **Newsletters** | `part: "newsletters"` | `newsletters` |
| **Promotions** | `tab: "promotions", part: "main"` (every in-scope account that separates its tabs) | `promotions` |
| **Everything** | `part: "all"` (tabs and newsletters included; hidden categories and accounts kept out still out) | `all` |

Promotions shows only while `promotionsShown` (until the first answer: an account in scope that separates tabs, as the
phone's `tabbedAccounts`). The same predicates as the phone's, served by the same backend: nothing new in either store.

### 3 · State: the pill is part of the place

- `AppState.inboxPill: InboxPill` (`"main" | "newsletters" | "promotions" | "all"`, default `"main"`): the user's choice,
  for the session (not across launches, as the phone's). It lives with the place, not in the header, because it changes
  the list.
- One pure function decides whether it applies: `listPill(s, layout)` (`apps/web/src/lib/inbox-pills.ts`) is the pill
  when the layout is List and `inPlainInbox(s)`, else null. Everything that reads the list's identity reads it through
  that, never `inboxPill` raw:
  - `listKey()` adds `~pill:<pill>` when it applies (so each pill keeps its own scroll and selection in `places`, and
    the List Inbox's key never equals Split's);
  - `currentScope()` adds `part` (and `tab: "promotions"` for Promotions), so the list request, select-all and its count
    all follow the pill;
  - a `placeOfList(s)` (`ListPlace`) adds `inboxPart` (or `gmailTab: "promotions"` for Promotions, as the phone's
    `place`) for the shared rules: `staysInView` in `lib/actions.ts`, the top rows (`withTop`: Important only, as the
    phone's header), and the menus' tab moves.
- The list reloads when the effective pill changes: a pill chosen, the layout switched while on the Inbox. Every
  "another list" comparison (`app.ts`, `list.ts`, `page.ts`, `thread-list.tsx`'s search close) gains the pill.
- A pill that's no longer offered (Promotions, once no account in scope separates tabs) falls back to Important.
- **Back and Forward:** a pill is a place (as an account's Gmail tab is): `Place` gains `inboxPill`, so ⌘[ after
  choosing Newsletters goes back to Important. An entry from before reads as Important.
- Selection: choosing a pill ends a selection (as a new mailbox does), so a "select all" never acts on another pill's list.

### 4 · The pills themselves (subtle)

`components/inbox-pills.tsx`: a `ToggleGroup` (single choice, arrow keys between pills, one Tab stop's worth of
roving focus as Base UI gives it), named "Inbox sections" for screen readers, each pill a `ToggleGroupItem`:

- `h-7 rounded-full px-2.5 text-xs font-medium`, ink `text-muted-foreground`, hover `bg-muted text-foreground`, the
  chosen one `bg-muted text-foreground`: the same quiet surface as Lumen's All chip, no accent and no border, so the row
  reads as part of the title's line.
- The unread count after the label, `tabular`, in the pill's ink at reduced emphasis (none at 0, `999+` past 999); a
  screen reader hears "Newsletters, 4 unread".
- No motion (a pill switch is a peer change); focus ring only on Tab (`focus-visible:`).
- What doesn't fit (a narrow window, Spanish) goes behind a More (⋯) menu, the chosen pill always shown, by `fitStrip`
  over a hidden copy, as Lumen's chips do. The measuring is extracted into a small hook (`useStripFit`) used by both the
  pills and `ChipStrip`, so it isn't written twice.

### 5 · Counts

`state/inbox-pills.ts`: a small store with the last `counts.inboxParts` answer for the current scope (`accountId`, or the
space's `accounts`), asked only while the pills show (no work until opened), again on the backend's `counts` and
`changed` events (one call in flight; a second event while it runs asks once more after it), and dropped when the scope
changes so an answer for another scope never shows. A failure keeps the last numbers (the next event recovers).

### 6 · Not a newsletter

In Newsletters, a row's context menu and the reader's More menu (opened from that pill) offer **Not a newsletter**:
`notNewsletterThreads` (shared with the phone), then the snack "{sender} is no longer in Newsletters" with Undo, and the
row leaves the list. The strings move from `mobile.mail.*` to shared `list.pills.*` keys (en and es).

### 7 · Strings (en, es)

`list.pills.label` "Inbox sections" / "Secciones del buzón"; `list.pills.important` "Important" / "Importante";
`list.pills.newsletters` "Newsletters" / "Boletines" (as the phone's es); `list.pills.promotions` reuses
`view.tab.promotions`; `list.pills.everything` "Everything" / "Todo"; `list.pills.unread` "{label}, {count} unread";
`list.pills.more`; the Not a newsletter snack keys. Empty states: "No newsletters" / "No promotions" with a line each;
Important's empty is the Inbox's ("You're all caught up").

## Tests

- unit: `lib/inbox-pills.test.ts` (`listPill` by layout and place; the list request and scope per pill; the fallback when
  Promotions goes; `placeOfList`), `state/inbox-pills.test.ts` (counts asked only while shown, coalesced, dropped on a scope
  change), `lib/place.test.ts` (a pill round-trips; an old entry reads as Important), the list key and scope in
  `state/list` tests (Split's Inbox key and scope unchanged).
- e2e (`apps/web/e2e/inbox-pills.spec.ts`, one `scenario()`): in List, the pills with their counts; choosing Newsletters
  lists only newsletters and keeps Important's scroll on the way back; Promotions across two Gmail accounts; Everything;
  select all in Newsletters archives only those; Not a newsletter with Undo; ⌘[ back to the previous pill; Split shows no
  pills and today's Inbox; axe in light and dark.
- visual: screenshots in light and dark, every design, at 1100 px and wide.

## Perf

The lists and counts are plan 419's, already gated at 50k in both stores. The desktop adds one `counts.inboxParts` per
counts event while the pills show (the event is already throttled), nothing while they don't. The pill row is at most
five buttons and a hidden copy measured on resize only (ResizeObserver, no polling). `pnpm test:ui-perf` covers the List
Inbox's first paint.

## Out of scope

- Pills in Split (the owner asked for List).
- Dragging conversations onto a pill (Gmail allows moving to a tab by drag; not asked).
- A keyboard shortcut per pill, and palette entries for them.
- Remembering the pill across launches.

## Revisions after the Codex review

Codex (`codex exec`, read-only) made 12 points against the code; each changes the design as follows.

1. **The request carries the part.** `fetchPage` copies the scope's fields one by one: it forwards `part` (every page),
   so the rows and select-all's scope are the same list.
2. **The top rows are Important's.** Pins and due reminders lead Important alone (none in Newsletters, Promotions,
   Everything). Their reads don't know the newsletter fact, so a pinned newsletter still leads Important (you pinned it).
   For select-all, `onlyOnTop` also counts a top row the backend's Important would leave out when the row says so itself
   (`newsletter` and not starred, plan 440's field): select-all then never checks a row it won't act on. A many-message
   newsletter that's pinned may still look checked and stay; it's acted on less than shown, never more.
3. **Move to Inbox moves what's in a tab.** In Newsletters and Everything rows mix tabbed and not: the menu's and the
   bar's Move to Inbox send only the tabbed rows (`fitting` narrows `moveToInbox` in a pill as it does in a search), and a
   select-all in Promotions acts as from the tab (the effective place's `gmailTab`).
4. **Filing uses the list's place.** `categorize.ts`'s `leavesInbox` and `leaveLoaded` read the effective place, so filing
   a Promotion into a category hidden from the Inbox doesn't take it out of the Promotions list it stays in.
5. **Not a newsletter leaves like an archive.** The row leaves through the same optimistic path as a filing that leaves
   (`leaveLoaded`: the cursor steps on, focus stays in the list), then the list refreshes, taking the sender's other
   conversations with it. Undo refreshes again. Tests: two issues from one sender, the keyboard after it, Undo.
6. **Promotions before the counts answer** uses the backend's rule (`tabAccounts`): accounts in scope (all accounts' leave
   plan 238's out, a space names its own) that have Gmail's Promotions (`hasTab`) and separate tabs. An Outlook account,
   which separates only Other, never makes a Promotions request.
7. **A pill is a Back step.** Choosing a pill marks the visit (`markVisit`) and, in the same write, leaves the selection,
   checks and scope, as `navigate` does. A fallback (Promotions gone) is an "auto" write that replaces the step.
   As built, the pill is part of `Place`, so `lib/spaces.ts`'s per-space snapshot brings a space back on its own pill with
   its own cursor (a cursor never comes back over another pill's list).
8. **Layout changes reload explicitly.** `state/list.ts` subscribes to the layout: when the List key changes with it, the
   list reloads keeping the cursor (`keepSelection`, so Split → List still lands on the list with the cursor kept,
   `page.test.ts`), and checks and a select-all scope end (they were made in the other list).
9. **No pill under an action preview.** `listPill` is null while `actionPreview` is on (it satisfies `inPlainInbox` but
   is its own list with its own header).
10. **List isn't always one row.** Below the one-row threshold (720 px of list), the header's compact branches put the
    pills on their own line under the title, on its text line. Checked at 1100 px with Spanish and four counts.
11. **Filters that mean nothing in a pill.** Starred isn't offered in Newsletters (starring takes one out of it), and a
    remembered Starred reads as none there. The subtitle's unread count (Atelier's, Lumen's) is the chosen pill's
    (`counts.inboxParts`), so it never contradicts the pill; nothing until the counts answer.
12. **Counts on the throttled event.** The counts are asked again on the backend's `counts` event only (throttled; every
    `changed` flush schedules one), when the pills appear, and on a reconnection. One call in flight; an event during it
    asks once more after it.

## As built

- **Numbered 576.** Another series took 575 while this one was planned (`575-permanent-refusals-never-stall.md`).
- **One pill model for both clients.** `@terno/client/inbox-pills` holds the pills, each pill's request (`pillWhere`), its
  place (`pillPlace`) and the backend's Promotions rule (`tabAccountsIn`); the phone's Mail list now reads them too.
  `notNewsletterThreads` also returns the senders it added, so the desktop can take their loaded rows out at once.
- **The desktop's state** is `inboxPill` in AppState (a Back step, part of `Place`; an old history entry reads as
  Important), read only through `listPill`, which is null outside List, outside the plain Inbox and under an action
  preview. The layout lives in `useAppearance`, so `lib/page.ts` installs `pillLayout.list` (as `refreshPolicy` is).
  `listPlace` is the place the list's rules read (`staysInView`, `inPlainInbox`, `gmailTab`), the pill folded in.
- **Strings.** New `list.pills.*` keys rather than moving the phone's. Spanish "Everything" is "Todo el correo": "Todo" is
  the header's All. A pill's accessible name is its visible text plus a hidden "unread" (axe's label-content-name rule),
  so 999+ reads as shown.
- **Where they sit.** On the title's line in the subtitle's place (Atelier's and Lumen's unread subtitle doesn't show
  with the pills: the pills carry the counts); on their own line under the title below the one-row width. More takes what
  doesn't fit (Spanish at 1100 px puts Promotions and Everything there), the chosen pill always shown. Checked in Atelier,
  Lumen, Graphite and macOS at 1440, 1100 and 900 px, English and Spanish, light and dark.
- **Not a newsletter** is a top-level item of the row's menu (beside Archive) and of the reader's More, only in
  Newsletters, for one conversation (the reader's only for a conversation the Newsletters list holds). Undo puts the
  sender back, reloads and puts the cursor back on the conversation.
- **Empty pills.** An emptied Newsletters or Promotions says what gathers there, never Inbox zero's words.
- **Point 2 narrowed.** `onlyOnTop`'s newsletter clause wasn't built: `newsletter` is on the reader's detail, not the
  row's summary. Pins and reminders lead Important only, so the case is a pinned newsletter in Important under
  select-all: it may look checked and isn't acted on (less than shown, never more).
- **Point 11 partly.** Starred is still offered in Newsletters: a remembered filter with no control showing it would be
  worse than one that empties the list honestly.
- **A search over a pill** keeps the rows until the results come (`samePlace` ignores the pill when either key is a
  search); two pills are never the same place.

## What the Codex code review changed

Twelve findings; nine fixed (not 3, 8 and 9), each with a regression test that fails without its fix (unit tests in
`state/inbox-pills.test.ts`, e2e scenarios in `e2e/inbox-pills.spec.ts`):

1. **A select-all never moves to the Inbox by scope** from the Inbox's own scope (a pill's included): the backend's Move
   to Inbox would also restore the conversations' older trashed and archived messages. `movesToInbox(scope)` gates
   `act` and the Move to… palette's Inbox row; a pill's tabbed rows move when checked.
2. **A layout switch never leaves a hidden cursor**: when the new list doesn't hold the kept cursor (a newsletter's under
   Important), it goes where the list was left, or its top, unless the cursor was moved meanwhile.
3. *Not a defect*: a space's snapshot includes the pill (it's part of `Place`), so a space comes back on its own pill.
4. **More holds the list's keys** while open (`useHoldsKeys`): ⌘⌫ in it trashes nothing behind it.
5. **Not a newsletter's late answer** touches the list only if it's still the one it was done in.
6. **Not a newsletter's Undo is the last one at once** (a deferred undo, as `act`'s), and puts the cursor back.
7. **Move to Inbox in a pill goes by each row's own place** (`placeActions`, a list row without its place being in the
   Inbox), so a trashed conversation opened over the pill is restored; the reader offers Not a newsletter only for a
   conversation the Newsletters list holds.
8. *Kept as documented*: a pinned or reminded newsletter leading Important may look checked under select-all and isn't
   acted on (less than shown, never more); knowing it would need the backend's membership for the top rows.
9. *Skipped (rare)*: Back over steps that differ only by a pill, taken in Split, clears the selection once.
10. **A pill's select-all is named by the pill** (the banner and the scope's label), never "Inbox".
11. **Too narrow for the chosen pill and More**: one menu named by the chosen pill (checked at 940 px), never pills over
    the controls beside them.
12. **No counts while the list is covered** (a page over it, Calendar): the watch stops and asks once on return; a read
    queued during one is dropped when the pills go.

## UI rating

One whole round on `cc9d66f7e` (everyday set, five styles, both raters). **The bar was not met:** 1,090 cells under 9 across
all nine screens; `list_layout_inbox` 6 to 6.5 from Claude and 7 to 7.5 from Codex overall, near the other screens. No
round was run on the commit before the pills, so their own effect on the scores isn't known. What the raters say of the pills:

- **Two layouts, two Inboxes** (all five styles; the lowest cell, 4.5, is this): List opens on Important without the
  newsletters, Split shows them all and has no pills. The owner asked for List alone; theirs to decide.
- **"All" beside "Everything"**: All is the read state, Everything the pill, both on one line and in one shape. The names
  are the owner's choice; theirs to decide.
- Promotions without a number (none unread) reads as inconsistent beside the others. As designed: none at 0.

No second round: nothing in the app changed since, and an unchanged commit isn't re-rolled.

## Perf

`pnpm test:ui-perf`: every List layout gate passes. Of five others that failed on a loaded machine, four pass on a rerun
with less load. The fifth, "inline reply: keypress → first frame", times out waiting for the reply's expansion to end, and
does the same on the commit before the pills: not this series'.
