# 578 · The Inbox's pills in Split too, and one "All"

## The request (owner, 2026-12-26, verbatim)

Asked whether Split should get plan 576's pills, and whether "Everything" beside "All" should be renamed:

> split also gets them
>
> for everything and All, i mean they should be the same, it can say All only, no meed for 2 views

This replaces two of plan 576's decisions: List alone, and a fourth pill named Everything.

## What exists

- `listPill(s)` (`state/inbox-pills.ts`) is null outside List: `pillLayout.list`, installed by `lib/page`, and
  `layoutChanged()` in `state/list.ts` reload the list when the layout brings the pills or takes them.
- The header has its pills on the title's line in List's one row, or on a line of their own (`!oneRow`), which measures
  and folds behind More already.
- The filters: a segmented All | Unread and a menu of the rest (`FilterControl`), or Lumen's chips, All first
  (`ChipStrip`). One filter a mailbox (`mailboxKey`), shared by the pills. A category, a folder, a search have them too.
- Under a display title (Atelier, Lumen) the subtitle says the unread count, and Lumen's "N waiting for your reply",
  whose chip shows only while on because the subtitle leads to it. The pills take the subtitle's place.

## Design

1. **The pills belong to the Inbox, not to a layout.** `listPill` loses its layout condition; `pillLayout`,
   `layoutChanged` and what installs them go. A layout switch no longer changes the list, so it reloads nothing and keeps
   the cursor (as before plan 576). Split opens on Important, as List and the phone do.
2. **In Split** the pills are on their own line above the rows (above Lumen's chips), as List's narrow header has them:
   what doesn't fit goes behind More, the chosen one always shown.
3. **One All.** The last pill is All (es "Todo"): `list.pills.everything` becomes `list.pills.all`. Where the pills show,
   nothing else is called All:
   - the segmented All | Unread is a single **Unread** toggle in its place (same tooltip, count and ⇧U; pressed again, off);
   - Lumen's chips have no All chip; pressing the chip that's on turns it off;
   - in More filters, the filter that's on is turned off by choosing it again, or by "Clear filter", last in the menu.
4. **All means all.** Choosing the All pill also turns off the mailbox's quick filter, in the same write, also when All is
   already chosen. Unread can then be turned on in All: its unread. The other pills keep the filter.
5. **Elsewhere** (a category, a folder, Sent, a search) there are no pills, and All | Unread stays: one All there too.
6. **To reply to in Lumen** loses the subtitle that led to it, so where the pills show it's a chip like the others.
7. **Names.** A select-all in All is of the "Inbox" (its whole), in the others of the pill.
8. ⇧A (and the palette's "Show all") still turns off the filter, in the pill you're in.

## Tests

- Unit (`state/inbox-pills.test.ts`): a pill applies in Split's Inbox; All clears the filter (chosen, and chosen again);
  the others keep it; the scope's names. The layout's tests go.
- e2e (`inbox-pills.spec.ts`): Split has the pills, each its list, More in its narrow column, a pill moving on opens that
  list's first conversation; one control says All in the header; Unread on and off; List ↔ Split keeps the pill and the
  cursor. In Lumen: the chip turned off by pressing it, To reply to.
- The e2e suite's Split Inbox changes for everyone: the whole default project is run, and tests that mean "the Inbox with
  its newsletters" choose All.
- Baselines re-taken in every design, looked at in light and dark.

## Perf

Split's list asks for `part: "main"`, as List's does (plan 419's gates). `counts.inboxParts` runs while Split's Inbox
shows, on the throttled counts event, one in flight. `pnpm test:ui-perf` is run.

## Out of scope

The pills on a category, or remembered across launches.

## Revisions after the Codex review

Twelve points on the plan. Taken:

1. **List shown from Split** moves a cursor that isn't a row of the list (a notice's conversation, over it) onto the list
   (`landCursor`), where List's keys would act on it unseen. A cursor that is a row, and what's checked, stay.
2. **A multi-selection** that starts with a conversation open takes it only if it's a row of the list.
3. **A notice of several messages** goes to Important from Newsletters or Promotions. One conversation's notice, or a link,
   leaves the pill alone: Split shows it over the list.
4. (5) **Not a newsletter's Undo** puts the cursor back past the sender's other issues, and leaves it where it was when it
   was another conversation's.
5. (7, 8) **All pressed again** clears the filter, and what's being read stays open; one write.
6. (9, 10, 11) The header follows `listPill` alone; no counts before the app is ready; the chips' measuring and the empty
   state's focus hold without an All chip.
7. (12) The e2e tests that mean the whole Inbox choose All.

Not taken, both races that were there before the pills: mail arriving during the very first load cancels the
auto-selection (4), and Split's capped refresh can lose the selected row far down (6).

## As built

- **All four pills fit Split's column** at its usual width, in English and Spanish in every style: the space inside a pill
  and before its count is a little tighter, and the first pill's text stays on the title's line. Narrower, More.
- **Lumen**: the chips' text is on the pills' line. What waits for a reply is counted on its chip ("To reply to 5", the
  rule on hover), where the subtitle's count was; the subtitle no longer has it (it only ever said it in the Inbox).
- **Under Pinned and Reminders**, the rest of the list is headed by its pill, "Important (56)", since that's what it counts
  (it was "Inbox", or the account's name).
- **Setup's picture of the app** has the pills too ("the preview is exactly what you'll get", held to the window by e2e,
  which plan 576 had broken for List): `PillStrip` is the strip from what it's given, `InboxPills` the store's. Its
  short-window rule went with the subtitle it was for.
- **Whole rows** (plan 158's bar, 1440x900 with a suggestion): the pills' line costs one in macOS (11), Graphite and Relief
  (8), and Luma's eighth at 1100x700; the bar says so.
- `showingFilter`, the list's key (`listFor`) and "what the Inbox opens on" are shared e2e helpers (`fixtures.ts`) instead of copies.
- The baselines `settings-ai-local*` were behind since plan 505 (Hide AI) and the Calendar and Phones tabs: retaken with
  the rest. `account-folders.spec.ts` expected a category's view from before plan 483: corrected.

## The Codex code review

Eleven findings, all fixed, each with a test seen failing before the fix (the unit ones) or an assertion added to its
flow's e2e test (6, 8, 9, 11):

1. **One row checked in List, the cursor elsewhere, then Split**: Split has no bar for one check, so the open
   conversation's buttons would have acted on the checked one. That check goes; several keep theirs, with their bar.
2. **`x` on a conversation open over the list** (a notice's) made a check nowhere to see: it checks rows only.
3. **Undo of an action on such a conversation**, List shown since: the cursor stays on its row.
4. **A space's saved place** has its pill (it had the conversation and not the pill it was read in).
5. **A star on a conversation open over Newsletters** no longer moves the reader on: only what takes it from the Inbox does.
6. **Lumen's waiting count** is Important's, so its chip says it there alone.
7. **Not a newsletter's Undo** puts back an open issue the sender's others took with them, and leaves any choice made
   since alone, even of the same row.
8. **A chip turned off by keyboard** that goes back behind More takes the focus there.
9. **What the waiting count counts** is its accessible description again, on the chip and in More.
10. **A notice of several messages** asks for Important's list alone: `navigate()` takes the pill, so the place is written
    once (and Esc from a person's page comes back to the pill it was opened from).
11. The narrow column's test needs More, and chooses a pill from it.

### Its re-check

Six more, four fixed with tests seen failing first:

- **⌘-click with a notice's conversation open over Split's list** (the first fix's own doing) shows the row it checks, so the
  reader's buttons act on what's shown; and Not a newsletter's Undo leaves the cursor alone once a row is checked.
- **Undo in List** checks again only rows it shows.
- **List's page closed** (Esc, Back, `g i`) on a conversation the list doesn't hold: the cursor lands on a row of it.
- **More open, the column widened until all pills fit**: its hold on the keys goes with it.

Not fixed: a grouped notice that also changes space may ask for a list or two that it drops (no wrong result), and ⇧A
with the keyboard on a chip that then goes behind More leaves the focus on the page.

## Results

- Unit: web, client and i18n pass but for the 14 that failed before (13 in `nav-history.test.ts`, one in
  `people-filter.test.ts`).
- e2e, every design: what fails also failed before this plan: hand-to (3), what-matters-mute (6), what-matters-words,
  motion:986, print:235. `design-axe:327` (the composer's AI button caught between two labels) and `what-matters-feed:1802`
  (off by 23 px) fail now and then on the commit before too.
- Two found on the way and fixed: leaving a search and going straight back into the field could lose the keys to the rows
  (`focusRows` looked at the focus a frame before taking it), and first-run's picture test read its sample in whatever
  language another spec in its worker had left.
- `pnpm test:ui-perf`: 38 of 43 passed, then the five compared with the commit before, one after the other. The 2,000-draft
  gate failed for its mailbox alone (its row 5 is in All, not in Important) and chooses All now: its p95 keystroke is
  5.9–7.7 ms, 4.6–5.4 before, of 16. Dragging rows misses one frame at its p95 on both (0 of 8 runs passed before, 2 of 8
  now), the two recipients gates pass and fail on both, and "inline reply: keypress…" times out on both.

## UI rating

One whole round on `aa089d063` (everyday set, five styles, both raters). **The bar was not met:** 1,082 cells under 9 across
all nine screens (1,090 in plan 576's round, a difference within what rounds vary). `split_inbox` 6 to 7 overall,
`list_layout_inbox` 6 to 7.5. The two complaints this plan answers (two Inboxes in two layouts, All beside Everything) are
gone. What the raters say of the pills now:

- **The counts read as totals**, "All 132" most of all, with nothing seen saying they're unread. The owner asked for
  the counts and the name; theirs to decide.
- **A pill opens its first conversation in Split, and reading it marks it read** ("switching tabs marks mail read"), as
  every mailbox there does.
- At 1100x700 All is behind More.
- Unread is a switch in the Inbox and All | Unread elsewhere, as designed (5).

The focus mismatch one rater saw on return from List's reader isn't there: the focus is the listbox's, whose text starts
with its first row, and its active row is the selected one.

Most of the rest is older than the pills: the Christmas card over the small sidebar, faint placeholders, ⇧I beside ⇧⌘U,
the two Reply controls.

## The owner's two answers (2026-12-26)

Asked after the rating, both yes:

1. **All has no number.** Beside its name the unread reads as all there is; the sidebar's Inbox says it already.
2. **A pill chosen in Split shows its list and opens nothing**, so a look at Newsletters marks none of them read. The
   reader shows its resting state (Terno's mark and the main keys); a click, j or k opens one. The rows are where they were
   left. Such a list is remembered as `bare` (`state/list.ts`): left with nothing opened, it comes back so (Back, the
   sidebar, a failed load tried again); once something is opened there, it's a mailbox like any other. A launch, the
   sidebar's other mailboxes open the first conversation, as before; a notice of several messages goes to Important as it
   was left. In List the cursor is on a row, as in every list: it opens nothing.

**Codex's review of this change** (two passes), fixed with tests that failed first: ⌘-click with nothing open opens the
row it checks; in List a pill keeps the remembered cursor; List shown from a Split with nothing open has its cursor on the
first row on screen; `r` with nothing open starts no message; j and k start at the first row on screen; an emptied list
forgets it was bare; a new message just sent gives up the pane (its conversation would open over the pill's list).

Left: a row checked alone, then j: the reader's buttons act on the checked row, not the one shown (`targetsOf`, plan 06;
older than the pills, and the same with x). ⇧J from nothing open remembers its last row, which opens on coming back. With
Pinned above the list and it scrolled exactly to a row, j may start one row off (`firstVisible` doesn't count headings).
A filter cleared on an emptied, bare list keeps it bare.
