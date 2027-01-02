# 590: In List, an email opens beside the list

- **Status:** built, 2026-12-31. The UI rating (plan 158) is owed.
- **Builds on:** plan 24 (the List layout), 21 and 236 (pane widths), 210 (What matters' feed), 573 (List's selection bar), 580 (an email opens at once).

## The request (owner, 2026-12-31, verbatim)

> on the list view, lets remove the recipient account, lets also remove teh column that says if it has attachments
>
> lets also remove the dividers that show on some palettes, no palette light or dark should have dividers on that list .
>
> also lets make it so opening one doesn't replace the view with the detail, instead it opens to the right (similar to the split view) and they can close it and goes back, then they canalso go back and forward like the split view, but by default it opens on 50% of the width available for the list, they can change it and we remember  it

And, while it was being built:

> thw what matters view should also open to the side the items like it does when split is active

## What exists

- List's pane is one card. A conversation or a new message is a *page* laid over it (`ListPage`, `absolute inset-0`), the list under it inert and unpainted (`listCovered`). About thirty places ask `listLayout()` to do something other than Split because of that: an archive closes the page, checks are refused under it, a refresh waits for it to go, nothing on screen is warmed.
- What matters in Split is already what's asked for: the feed has the whole width until something opens, then the reader comes in on the right and closes again.
- A wide row (≥ 720 px) has the columns account, category, attachment, star, date. Rows with no avatar (`classic`: Graphite, macOS, Relief, Prism) have a hairline between them; the styles with avatars have none.

## Design

**One rule: List with nothing open is the full-width list, its cursor only a place. With something open it is Split**, with its own width. What was List's own way of leaving a page goes.

1. **The reader opens in a second card on the right**, for mail, What matters and People alike, and for a new message. The list stays live beside it: scroll, click another, check rows, search.
2. **Width.** By default the two cards are equal (50 %). The edge between them is Split's (drag, arrow keys, double-click or Enter for the default), the width kept apart from Split's (`terno:panes` → `beside`), one for whatever fills the list. No 640 px cap there: the limits are the list's 300 px and the reader's own minimum. ~~Nothing animates.~~ (see "The slide and the single line")
3. **Closing:** × at the toolbar's end (the one What matters has in Split, replacing "‹ Inbox", which named a list now in plain sight), Esc, ⌘[, the mouse's back button, a swipe. The list has its full width again, its cursor on that row. Forward opens it again. ˄ ˅ (newer, older) stay in the toolbar; j and k, the arrows and a click on another row open that one beside, as in Split.
4. **Rows.** (Undone the same day: they stay one line, see "The slide and the single line".) Under 720 px the rows are three lines, as they already are in a narrow List. The open row stays where it is on screen through that change, both ways, so what was clicked doesn't move from under the pointer and Close puts the list back as it was.
5. **Archive, Trash, Done** on what's open go on to the next, as in Split; with none left the reader closes. Mark as unread leaves it open.
6. **Selection:** List's bar at the foot of the list stays (plan 573), the reader beside it. Esc ends the selection first, then closes the reader.
7. **Focus** stays in the list on a click (so the arrows go on from there) and goes into the conversation on Enter, as in Split.
8. **Another list** (a mailbox, a pill, a search) closes the reader, as now.
9. **List's rows**, at any width and density: no account, no attachment mark, no divider, in every style and palette. Split's rows are as they were. A screen reader isn't told what the row doesn't show. The star keeps its column.

## Code

- `lib/page.ts`: `listCovered` and `uncoverList` go. `readerShown()` (Split, or List with a conversation open) is what decides behaviour; `listLayout()` is left only where the full-width list differs. Invariant: in List, no selection means no open reader.
- `app.tsx`: List's reading pane is one element that is either the right card or, with nothing open, a layer over the list's card. The pinned draft, the pinned answer, the toasts and the page drawn ahead all live in it, so none remounts (and loses a half-typed address) as something opens. CSS: `app-panes-beside`.
- `lib/panes.ts`: a third `Column`, `beside`.
- `state/list.ts`: the refresh that waited behind a page goes (`refreshList(covered)`, `flushDeferredRefresh`).
- `select.ts`, `keyboard.ts`, `actions.ts`, `categorize.ts`, `feed-leave.ts`, `feed-pane.ts`, `warm.ts`, `today.ts`: `listLayout()` → `readerShown()` where the reason was the cover.
- `thread-row.tsx`: `pick` becomes `inList`, which also drops the account, the clip and the divider.
- Copy: the two sentences that say a conversation opens "in its place".

## Tests

- Unit: `panes` (the third width, no cap, 50 % in the CSS rule), `page`, `actions`, `select`, `warm`, `keyboard`, the row (no account, clip or divider in List; all three in Split).
- e2e (`list-layout.spec.ts`): opens at half, both panes live, the clicked row doesn't move, drag and reload keep the width, close/Forward, archive goes on, checks beside an open reader, a pinned draft keeps its state through an open; What matters in List opens beside and toggles.
- Perf: `list-open.perf.spec.ts` unchanged budgets (33 ms pressed, 50–66 tapped): the list now lays out again on each open.

## Out of scope

Split, the phone app, People's own row lines, drawing the next conversation ahead while one is open.

## Revisions after the Codex review (of the plan)

1. What matters and People in List have no list to select from: every way of checking rows asks `selectable()` first.
2. The reader's shortcut hints go while the keys act on something else (a scope, several checked, one other checked).
3. A press on a row changes nothing while a new message is open beside the list; the click decides, after the draft is kept.
4. "The selection replaces the reader" is one question with one answer, `selectionInstead` in `lib/page-of.ts`, for the composer, pinned and AI drafts, print and the palette. `layoutNow` is set by `page.ts`, so the draft code doesn't load the appearance store.
5. Forward after Close opens the conversation that was last open, not the one first opened (`leftOn` in `nav-history.ts`).
6. The header waits to change shape while a word is being composed in the search field; typing keeps its focus and caret.
7. Esc in a mail's frame clears the checked rows first, as it does elsewhere; × doesn't offer Esc then.
8. Mark as read or unread on several with one open marks by hand, so the open one isn't read again at once.
9. No newer and older steps in What matters (its items aren't the list's rows), as in Split.
10. Focusing the reader goes through the one function Split uses.
11. The feed alone keeps room at its foot for what floats there.
12. The perf gate for round trips counts again (below).

Found while building:

- **Narrow windows** (under 880 px, the web only: the desktop's least is 980) have no room for both: what's open takes the list's place, the list unseen under it with its width and scroll.
- **The toolbar** has the steps and × besides everything Split's has: where it still doesn't fit, the dividers go, then Spam, Star and Pin (the row's menu and the keys still reach them), the last no longer only on Windows.
- **No blank frame:** the rows changed shape in one frame and were drawn where the scroll landed in the next. They're drawn for it at once now; the e2e watches every frame.

## Results

- `list-open.perf.spec.ts`: 13 to 15 ms after a pressed click (budget 33), 15 and 53 tapped (50, 66).
- 1,500 rows deep: Enter to the conversation 36 ms, p95 41 to 44; Esc to the list 30, p95 33 to 36 (budget 50). A round trip renders 201 rows and the list 10 times, where it was the cursor's row alone: each way every mounted row changes shape. The gate holds it at 240 and 12.

## Revisions after the Codex code review

Twelve findings, all fixed, each with a test (`list-beside.spec.ts`, `today.spec.ts`, `people-view.spec.ts`, `windows-chrome.spec.ts` and the unit files):

1. and 2. **Narrow windows:** ⌘A under what's open took rows nobody could see, in the mail list and in the digest's column. `listHidden()` says so in one place: nothing is selected there, and what was is let go as the window narrows.
3. Split to List in What matters or People lets go of what was selected, which has no bar there.
4. `/`, Skip to list and People's search put what's over the list away first, so what's typed reaches the field.
5. A newsletter chosen from the digest's column past a new message opens, rather than only being marked read.
6. On Windows, List's narrowest reader drops the newer and older steps too, so × stays clear of the window's buttons.
7. The selection's bar shows as many actions as the list has room for, the rest behind ⋯.
8. A filter chosen with one open moves the page's history entry to the filtered list, so Forward finds it.
9. Esc in the list ends the checks before it leaves a new message.
10. A row clicked with the list at its top stays under the pointer as well. Only the very first row may move, with the header.
11. Forward in What matters reopens the item that was put away, not the one the keys are on since.
12. Closing goes back to the last conversation chosen in the list beside, not the first.

Second round, six findings. Fixed: a selection brought back by Undo in List's What matters or People is dropped as well; Split to List on a person's page leaves no conversation selected behind it; Trash goes last from a Windows toolbar that holds Move to Inbox too; `/` from a person's page focuses People's search at once; Skip to list there goes to the page's own way back. Left: in a list too short to scroll, the row clicked moved down as the rows above it grew (gone since: rows no longer change height).

**Flaky before this plan as well** (checked on `d02845717`, same machine): `people-filter.test.ts` (always fails), `motion.spec.ts` plan 271's Done (always), `what-matters-feed.spec.ts` plan 222, `selection.spec.ts` selections of many, `people-view.spec.ts` the first test, `today.spec.ts` plan 457's Automated mail.

**Holding j with one open** has one long frame, where the list beside first scrolls (33 to 50 ms with the machine at a load of 17; 33 before, when the list was unpainted under the page). It is the browser's paint, not script. The gate stays at 50 and is at its edge on a busy machine.

## The slide and the single line

The owner, on seeing it (2026-12-31, verbatim):

> we need a sliding animation when clicking and the email detals appear, only when it shows when tehre was nothing, going to another when it has opened before just opens it immediatly.
>
> also we are changing the ui of the list when i click one and it feels weird, lets leave that ui like it is in a single line

1. **The slide** (`lib/slide-open.ts`). A click that opens something with nothing open slides it in from the window's right edge, the list giving it room as it comes. It is for mail, a What matters item, a person and a new message (whose fade goes). The grid's columns are what move, so the page keeps its final width and nothing in it is laid out on the way. It lasts `slideInMs()` (263 ms at the default speed, 300 at most), the owner's exception to the 100 ms cap, as new mail's slide is.
   At once, as before: another one opened after it, what a key opens (plan 460), Close, a switch of layout, reduced or no motion, a window too narrow for both, and with a draft or an answer pinned (it floats over the last pane and would fly in with it). The edge's handle isn't there until the page lands.
2. **One line at every width.** List's rows are never three lines, and no row moves or changes height as something opens or closes. As the list narrows, the subject takes what it needs and the preview has the rest; under 34 rem an ordinary preview goes whole and the category is its dot (what says why a row is there keeps its share, to 26 rem); under 26 rem gaps tighten and no column is kept for a mark the row hasn't. At the list's least, 300 px, some 64 px of subject are left.
3. **The header keeps its line too** (`HeaderRoom`): from 720 px everything, from 376 the search is behind its button, and only under that is it Split's stacked header.

Results: opening and closing renders no row at all (201 a round trip before) and the list 4 times; the gate is 2 and 5. Enter 26 ms, Esc 30 (p95, budget 50). The slide's frames are 16.7 ms with no long one (`perf.spec.ts`). A pressed click still has its page drawn in 15 to 18 ms (`list-open.perf.spec.ts`, now with motion reduced: what it measures is the drawing, which the slide then shows).

### Revisions after the Codex code review

Ten findings, all fixed, each with a test that fails without the fix (`list-beside`, `review-row-actions`, `followups`, `codes` and `motion` specs):

1. A search emptied beside what it found keeps its field, and so the keys.
2. "1 more" shows on a one-line row too (the full-width list never had it).
3. Review's answers are their glyphs when the list is narrow, always whole and clear of the date, which goes under 34 rem. Their buttons are measured again when the list's width changes. The header keeps the category's name and drops the total.
4. The header on one line fits at every width, in English and Spanish: New message loses its words sooner, and an open search takes the title's place and, in the narrowest, New message's.
5. What's owed and the subject share a narrow row, neither at nothing, until under 26 rem only the subject fits. At the least the Late tag goes as well.
6. Words a search found in a message's preview stay as an excerpt does.
7. A code is its copy button alone under 26 rem, so the sender reads.
8. Another one opened while the page is still sliding lands it at once, and so does
9. a resize of the window.
10. The test reads the search field as it was before, so it holds for Lumen.

Failing on `d02845717` as well, same machine: `controls` in Prism, the Settings and first-run screenshots (`designs`, `themes`, `visual`), `hand-to`, `what-matters-mute`, `what-matters-words`, `print` Escape's focus, and, now and then, `ask-pin` with a pinned draft and `composer` drafts keep their formatting.

Holding j with one open kept its one long frame, over the gate's 50 ms on this machine at a load of 15 to 40: 83 ms in all three runs, and 67, 83 and 167 on the commit before, run in turns. The gate passed once the load was lower (33 ms). It should be run again on a quiet machine. `forward-sync-notices.test.tsx` fails on both since the year turned (it prints the year of a 2026 date).

## No labels beside what's open

The owner (2027-01-01): "remove the column forlabels once the panel is opened". While something is open beside the list its rows have no category column, name or dot: the subject has the room, and the conversation says its categories. It is back when the page closes. A screen reader still hears them. It is CSS on the shell (`data-beside`), so no row renders. Seen in the same screenshot and fixed: a date of another year ("Oct 22, 2026") wrapped onto two lines.

**The code's place** (the owner, the same day): "instead move the copy icon to the start of the preview , leaving the sender name". In List a verification code starts the preview, after the subject, at every width (so it doesn't move as one opens). Under 34 rem it is its copy button alone.

## The code in the conversation's header

The owner (2027-01-01): "when there is a code that can be copied, lets have the chip here as well so they can copy it, its always outlined, never filled when its there", "for always, not depending on the ui list or split style". `CodeButton` (`code-chip.tsx`) sits right after the account on the header's line, in every style and both layouts, while the code is offered (plan 72's two hours). It is a real button there, since the header is no list option: Tab reaches it and it is named ("Copy verification code 048291", then "Copied 048291"). It has no accent layer, and it shares the row's copied state, so a copy in either place shows the check in both. It is no taller than the line, so nothing moves when the code expires.

## Always a slide when the pane isn't shown

The owner (2027-01-02): "we're sliding the pane now on what matters on list view, lets also slide the pane of the mail on split view, its cool, actually lets always slide it if its not shown".

- **Split.** Its reader is always shown but beside What matters' feed with nothing open, where the feed has its room. What opens there (an item, a new message) now slides in as List's page does, with the same hook.
- **Keys too.** Enter and `c` slide the pane in as a click does. This replaces plan 460's "what a key opens is at once" for this pane alone; nothing waits for it, and the next key lands it.
- **Still at once:** another one in a pane already shown, Close, a switch of layout, going from What matters to a mailbox in Split (whose reader is always shown), reduced or no motion, List in a window too narrow for both, and with a draft or an answer pinned.
- The feed's open row is brought into view once the pane has landed (`whenLanded`), not a frame after the click, when the feed hasn't narrowed yet.

**Codex code review,** four findings. Fixed, each with a test: in List, Enter on the row `j` stopped on left it out of view as the feed narrowed; any next key lands the slide (typing after `c` didn't). Left, as the pane wasn't shown: Split's feed slides at any window width, and a space that brings back its open conversation in List slides it in.
