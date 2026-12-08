# Plan 355: a conversation's items as rows, and a shorter Owed to you card

## The request (owner, 2026-12-07, verbatim)

> this flow is weird [screenshot: the reader's card with "You said you'd check whether the right passage existed and search
> missed it", Done · Later · Change… · Hand to… · Remove, and "Also in this conversation" with two more items], when i click
> something here i don't get what it does, when there are multiple todos lets have one line per each todo, with only the
> 'done' button shown on hover and a 3 dots menu with the rest of actions, cu
>
> also what's the difference between 'later' and 'change'
>
> also i think this box is pretty big and it can be smaller [screenshot: "<the consultant> promised to review the long article for
> you", "Promised Dec 7, no day given", Done · Later · Not a promise, "Your message, 6:11 PM →" … "Found with AI"], less tall.
>
> go grab that conversation from the local installation and put it as an example on the demoai command data, so that i can
> look at it

## What exists

- `ThreadItems` (`components/thread-items.tsx`, plan 210 iteration 3, Codex revision 10; plan 216) draws a conversation's
  items on the AI card at the reader's top: one **lead** line (the feed's open row's item, else the first) with Done
  (outlined), Later ⌄, Change…, Hand to… and Remove, and the others as one quiet **Also in this conversation** line. A click
  on an Also item makes it the lead (opening its feed row when it has one), so the lines swap places. That swap is what the
  owner couldn't read: nothing says a click there reorders the card.
- What matters' right-click menu for a row (`TaskItems` in `thread-menu.tsx`) already offers the same acts as a menu: Done,
  Later ▸ (presets, Pick a date…), Change… *Sets its own day*, Hand to… *Forwards it to someone*, Remove from "What
  matters" *The email stays*. It is a context menu acting on a feed row (`actOnTodayRow`); the reader acts on a
  `ReaderItem` (`actOnReaderItem`).
- `FollowupCardView` (`thread-followups.tsx`, plans 161/162/280/297) is a wait's or a promise of theirs' card: the header
  line, the when line, the buttons, then the source and "Found with AI" on a line of their own. Four rows.

**Later vs Change…** (the owner's question): Later puts the item off: it leaves What matters and comes back at the moment
picked; its own day stays. Change… says the item's day itself is different (the AI read it wrong, or it moved): the item
keeps showing, with the new day, from then on. Nothing on the card said so; the feed's menu does, under Change….

## Design

### 1. Two or more lines: one row each (`ThreadItems`)

When the card would draw more than one line (`readerItemCount(items) > 1`), it draws a **row per item** instead of a lead
and an Also line. One line alone keeps today's lead line, unchanged (the request is about several).

- Order: the lead first (the feed's open row's item, or a person waiting on you when that's the open row), then the
  waiting line and the others in the Also line's order. Nothing reorders on a click: there is no choosing in rows.
- A row: the item's words (`readerLine`, "Due tomorrow · You said you'd …") on the card's text edge, wrapping; at its end,
  **Done** (outline, `sm`) and a **⋯** (ghost `icon-sm`, `Ellipsis`), both hidden until the row is hovered, holds focus, or
  its menu is open. They always take their room, so the words wrap the same at rest and on hover (alignment is judged at
  rest). The open row's item (`data-target`) is the one in medium weight; the rest regular.
- ⋯ opens a dropdown with the rest, the same entries, icons, order and notes as What matters' menu, minus Done: Later ▸
  (presets, a separator, Pick a date…), Change… *Sets its own day* (only an item with a day), Hand to… *Forwards it to
  someone* (not on a waiting line), Remove from "What matters" *The email stays*. Later gets a note of its own, *Hides it
  until then* (new string), in both menus, so the two read apart.
- A closed item (a history row opened from What matters) shows what happened in the controls' place, always visible, as
  the lead does today.
- A proposal ("Jess says Friday now · Use") stays under its row.
- Pick a date… opens the same `WhenForm` popover the lead's Later uses, anchored to that row's ⋯. Change… opens the shared
  Change dialog (`openChange`), as ⇧B and the feed's menu do.
- Keys: D, b, ⇧D, ⇧B, ⇧F keep acting on the feed's open row (the lead), as today; with no choosing, rows never hold the
  keys (`useReaderChoice.held` stays null in rows). Focus: a row's Done or menu item that removes the row leaves the keys
  where `useKeysWhenGone` puts them today; each row keeps that hook.

**One menu, two places (clean architecture).** The menu's entries move out of `TaskItems` into
`components/item-actions.tsx`: `ItemActionItems({ parts, acts, testPrefix, hints })`, parts injected as
`sender-menu-items.tsx`'s `MenuParts` are (`Item`, `Sub`, `SubTrigger`, `SubContent`, `Separator`, `Shortcut`), and the
acts as an object (`done?`, `later(at)`, `presets`, `pickLater()`, `change: ChangeTarget | null`, `hand: (() => void) |
null`, `remove()`). `TaskItems` passes the context menu's parts, `actOnTodayRow`'s acts and the key hints; the reader's ⋯
passes the dropdown's parts and `actOnReaderItem`'s, without Done and without hints (the keys are the lead's, not every
row's). The note component (`MenuNote`) moves with it.

### 2. A shorter card for a wait or a promise of theirs (`FollowupCardView`)

Three rows instead of four, and tighter:

1. the header (glyph and the sentence), as today;
2. one quiet line: the when ("Promised Dec 7, no day given"), then the source ("Your message, 6:11 PM →", its quote on
   hover) after a middle dot, and "Found with AI" at the line's end. With no when, the source starts it. Plan 280's
   "Is it done?" second line (`followup-promised`) stays above it.
3. the buttons, `mt-2.5` (was `mt-3` plus a line of meta under them).

The source becomes a link-style button (`link-secondary`) so it sits in the sentence without a ghost's padding. The QA
panel's rule (source and provenance on their own line, the same on every card) holds: still one line, on every card, now
above the buttons.

### 3. The conversation in the demo (`pnpm dev:demo-ai`)

The repo is public and the written corpus's rule is "every person and company is invented" (plan 292), so the real thread
isn't copied. It was read from a backup copy of the profile's database (never the live file) and written again as a
fictional twin in a new corpus batch: the same ten messages' shape and substance, the owner's three promises in his
update, the consultant's offer to review the long article, the three attachments and the closing "cc'ing the team", with
invented people, companies and products, dated just before the corpus's anchor so the follow-ups scan reads it.

## Tests

- Unit (`thread-items.test.tsx`): rows drawn for two or more lines, the lead (target) first and marked, the lead line
  unchanged for one; a row's Done acts on its own item; ⋯ lists Later, Change… (only with a day), Hand to… (not for a
  waiting line), Remove, and no Done.
- Unit (new, `item-actions.test.tsx`): the shared entries in order, notes wired by `aria-describedby`, `done` and hints
  optional.
- e2e (`today.spec.ts`, the Jess draft/board meeting scenario): the two items are two rows; the controls hidden at rest
  and shown on hover; a row's ⋯ → Later → a preset moves that item and leaves the other; Done on the second row (not the
  lead) finishes it; axe in light and dark. The Also-line steps it had are replaced (there's no choosing any more).
- e2e (`followups.spec.ts`): the card's meta line holds the when, source and provenance above the buttons (one line), and
  existing checks still pass.
- Screenshots light and dark of both cards.

## Perf

None on a hot path: a handful of rows per conversation, the same reads as today. The menu's contents mount only when it
opens (Base UI's portal).

## Out of scope

- One item alone keeps its lead line and its five controls (the owner asked about several; offered as a follow-up).
- The feed's row design and its context menu's look (only its entries move into the shared component, unchanged but for
  Later's new note).
- Why this promise of theirs points at "Your message" (the model quoted the consultant's offer from the owner's update, so its
  `message_id` is the owner's message): a prompt question, noted for the follow-ups prompt.

## Revisions after the Codex review (plan, 12 points)

1. Change… is offered by `changeOfItem` / `changeOfTask`, never "has a day": an undated promise keeps it (a first day).
2. **Keys follow the focused line.** `useReaderChoice.held` no longer means "chosen from the Also line": a line (one alone or
   a row) holds D, b, ⇧D, ⇧B, ⇧F while the focus is in it (`useHoldKeys`), and lets go on blur or unmount; a focused feed
   row still wins (`keyTarget` unchanged). b on a focused row opens its ⋯. Outside What matters the keys stay off, as before.
3. The choosing machinery is gone: `chosen`/`chose` in `readerItems`, `choose`/`chooseWaiting` in the model, the Also line,
   and `waiting: "also"`; their unit tests were rewritten for rows and focus.
4. A waiting row acts through `actOnTodayRow` with the task as drawn and is keyed by row, message and revision.
5. The focus hook knows the row menu's portals (`thread-dated-menu`, its Later list); the picker returns focus to its ⋯.
6. Touch: the controls show on a coarse pointer, and under the words on a card narrower than 480 px.
7. Each ⋯ is named for its item ("More: Board meeting"), Done as before; the open row's item is `aria-current`.
8. Each row resolves its own `changeOfItem` and proposal; a closed history item shows its outcome in its row.
9. The shared entries take the caller's acts: the feed passes its row's (merged members, Hand to…'s row and focus flag),
   the reader its item's.
10. The follow-up card's meta line wraps, with the middle dot only between a when and a source.
11. The source stays a 28 px target (`h-7` on the link button).
12. The Jess e2e keeps the feed navigation and Undo checks, acting on the row that isn't the open one.

## What was built, and tested

- `components/item-actions.tsx` (shared entries + `MenuNote`), `TaskItems` now uses it; the reader's rows and `RowControls`
  in `thread-items.tsx`; the follow-up card's meta line in `thread-followups.tsx`; `dated.more`, `dated.moreItem`,
  `whatMatters.menu.laterHides` (en, es); `dated.also` removed.
- Unit: `thread-items.test.tsx` (rows, names, a row's Done acts on its own item, focus holds and lets go, hidden lets go),
  `thread-items-change.test.tsx` (a waiting row beside an item), `reader-items.test.ts`.
- e2e: `today.spec.ts` (two rows, hover reveal, axe light/dark, ⋯ entries and notes, Later and Done on the row that isn't
  the open one, Undo, the feed menu's order with Later's note), `what-matters-change.spec.ts`, `followups.spec.ts`,
  `hand-to.spec.ts`, `what-matters-feed.spec.ts`.
- Known and not this change's: today.spec's "Coming up's pill" colour check fails on a clean HEAD too.
- The demo conversation: `packages/mock-data/demo-corpus/{threads,seeds,facts}/batch-032.json`, "Quillmask settings:
  recommended changes" on the Acme account.

## What the Codex code review changed (12 points)

- #1 The palette's item commands act on the line that held the keys when it opened (`useReaderHeld` keeps it for that
  opening; opening it takes the focus and the line lets go). The reader's Later carries the item's key (`laterKey`), so b
  or the palette's Later opens that row's ⋯ though the focus has left it.
- #2 An open row menu holds the app's keys however it opened (pointer or b), released only when that menu closes or its
  row goes, never by a sibling.
- #3 The plan no longer names the source conversation's people.
- #5 A waiting row held after an act elsewhere draws nothing, and its conversation's items still show.
- #8 The demo's invented products are Quillmask and Wickbot (Hushline and Dockhand are real).
- #9 The card is its own query container (`@container/items`): a row's layout and hidden controls follow the card.
- #10 The hover group is the whole row, its proposal too.
- #11 The e2e checks the keys land on the feed's open row after a row's Done, then presses z without help.
- #12 The waiting row's test opens its ⋯: Later and Remove, no Change… or Hand to….
- Not taken: #4 (a picker loses its date if a sibling settles while it's open: rare, and the item itself survives); #6 (b
  on a waiting row opens the feed row's Later, as the waiting line's always has); #7 (the corpus gives people webmail
  addresses by design, plan 292, as 15 of its cast have).
- Tests: `thread-items.test.tsx` (#1 fails with the old live read; #2 fails without the menu's own hold),
  `thread-items-change.test.tsx` (#5, #12). hand-to.spec's palette scenario is flaky on a clean HEAD too (2 in 8).

## Iteration 2 (owner, 2026-12-07): Done must read at a glance

> hmm i'm not liking it, its not known immediatly that is something you can say its done, how can we improve that

The owner picked, from three mockups, a round tick at the start of every row, always there (Reminders' checklist):

- `Checkbox target="round"` (`packages/ui`, a deviation noted in `BOARDUI.md`): a 24 px target, a 16 px circle on the
  card's edge centred on the words' first line, the tick faint on hover (what a click does), the accent once ticked.
- A click (or Space) is Done for that row's item, with the snack's Undo; it shows ticked at once and unticked again if
  the act fails (the row back with it). It's a checkbox named "Done: …" for a screen reader.
- ⋯ alone waits for hover at the row's end. A closed row keeps the tick's place empty, so every row's words share an edge.
- One item alone keeps its line with Done · Later · Hand to… · Remove (the owner chose the rows-only option).
- Tests: `thread-items.test.tsx` (each row's checkbox and ⋯ named for its item, no Done among the hover controls, ticked at
  once and unticked on failure), `thread-items-line.test.tsx` (the waiting row), `today.spec.ts` (the tick visible at rest,
  ⋯ only on hover, Done from the tick on the row that isn't the open one).

### What the Codex code review of iteration 2 changed

- A tick stays ticked once its act is done (it was reset on success too, clickable again with a stale revision): the
  acts now resolve to whether they were done (`actOnDated`, `actOnTask`, `actOnFollowup` and their callers), and only a
  failure unticks it.
- The circle's edge is the secondary ink (3:1 on the card in every palette; Lumen dark was 2.45:1); the hover tick is
  faint (50 %), the accent only once ticked; a disabled one is dimmed and shows no hover tick.
- The circle centres on the words' first line in every design (`h-lh`), not a fixed margin.
- The e2e reads the tick's drawn opacity at rest, and ticks the draft's row by its name.
- Not taken: D pressed on a focused tick while its own act is in flight can send a second, stale act (the backend's
  revision check refuses it).

### Found by the e2e while doing it

- D could finish the other item of a conversation after j/k: the reader's card re-reads as j and k open its items, its
  lines go, and a line that goes used to hand the keys to the open row whenever the page had no focus, so the focus landed
  on a row k had already left. A line now hands the keys on only when the focus was last in it (or its menus), and a
  held item counts only while its line has the focus (`readerHeld`). Tests: `thread-items-line.test.tsx` (fails without
  the fix), `today-task.test.ts`; the scenario passed 8 runs of 8 after.

## Iteration 3 (owner, 2026-12-07): a premium tick, centred

> i'd like a more premium feeling of these boxes, it feels cheap now, see what is boardui uis for this, also make sure the
> circle is aligned center with the first line of the text

BoardUI's round control is its Radio (16 px, white over a contact shadow, the edge firming on hover; chosen, the
blue/500→600 gradient with the inset highlight, the checkbox family's), and its Checkbox ticks with a mark that draws
in. The round tick now is that: `ROUND_BOX` borrows the house Radio dot's rest and hover and the Checkbox's lit accent
(`from-highlight`, `--depth-box-on`); its mark is muted and faint on hover, white and whole once ticked, scaling in within
the motion cap (none when motion is off). The flat secondary-ink ring went: the house controls' edge and shadow carry it,
as the square checkbox's and the radio's do. Centring was measured in every design (Lumen, Atelier, Luma, Graphite,
Relief, macOS): 0 px between the circle's centre and the first line's; `today.spec.ts` now asserts it (≤ 1 px).

## Iteration 4 (owner, 2026-12-07): always rows; done stays struck; the card goes when nothing's left

> ok lets do this, we will always show this ui with the circle, if there are more than 1, they just get faded and
> strikenthru. when all of them have been strikenthru or not active right now (so moved for later or removed), we have a
> nice natural animation dissappearing the entire box with them. use emil kowalski skills to choose the proper animation

- One item alone is a row too (tick, words, ⋯); the one-line design (`ItemLine`, `WaitingLine`, `ItemLater`) went.
- **Done here stays.** `useDoneHere` (state/today) notes what Done finishes while its conversation is open, as the act
  starts (the re-read that drops it can come first), from the tick, D, the palette or the feed's row (`actOnReaderItem`,
  `actOnTodayRow`); a failure lets it go. The card keeps that row where it was, faded and struck (the strike's colour
  fading in), its tick filled and still, no ⋯, no keys. Undo brings it back unstruck.
- **Put off is off the card.** An item deferred with Later is not to do right now (`readerItems` leaves it out unless the
  feed opened it); it and one removed fold away.
- **The card's lines keep their first order** (`useCardLines`): nothing jumps when one is done or the feed opens another;
  the open one is marked (medium, `aria-current`), not moved. A read on its way changes nothing (no flicker, no lost focus).
- **The animation** (Emil Kowalski's rules): it explains a change (the card leaving would otherwise make the mail jump),
  so it animates; an exit, so ease-out (the drawer's curve, strong at the start); a fold of the row's height via
  `grid-template-rows` (no measuring), with opacity, and for the card a 4 px lift; transitions, not keyframes, so Undo
  mid-fold retargets; 3.5 × the motion setting, at most 300 ms (the owner's exception, as new mail's slide), none when
  motion is off. The last tick gets a 450 ms beat to land before the card goes; with nothing ticked (all put off or
  removed) it goes at once. Measured per frame at 75 ms motion: a row folds in ~200 ms, the card in ~225 ms after its
  beat, then unmounts.
- Tests: `thread-items.test.tsx` (struck row kept with a filled, still tick and no ⋯; all done, the card goes; one alone
  is a row; Undo unstrikes; put off elsewhere, the card goes), `thread-items-line.test.tsx`, `reader-items.test.ts` (put
  off leaves unless opened), e2e `today.spec.ts` (the struck draft keeps the focus on its tick; z brings it back live;
  rows keep their order), `followups`, `what-matters-feed`, `hand-to` (Hand to… from ⋯ keeps the composer's focus),
  `people-view`.

### What the Codex code review of iteration 4 changed

- The card gone, what was done there is forgotten (`forgetDone`): an Undo after it brings the item back as a live row.
- Back to do while its tick still has the focus, a row holds the keys at once (no focus event comes); struck while the
  focus was on its ⋯, the focus goes to its tick, never the page.
- A late failure in a conversation already left never clears the open one's notes.
- A waiting row's line is keyed by its message: a later one waiting never inherits a done one's tick.
- A row kept struck or leaving is never current: one `aria-current` at most.
- The folding card is inert: nothing on it is reachable by Tab or a screen reader while it goes.
- Tests made to fail without the fixes (the fold seen before the card goes; the focus test unmounts the row for real).
- Not taken: hiding and showing the follow-up cards in the same conversation drops rows struck there (the hide is rare and
  the rows are a moment's record; keeping them would move the card's memory out of the component).
- `hand-to.spec`'s palette scenario stays flaky as on a clean HEAD (1 run in 3 here, 2 in 8 there).

## Iteration 5 (owner, 2026-12-07): untick a struck row

> i need to be able to undo it and uncheck it

- Every act on an item now resolves to what it came to: false when it failed, else its Undo (`Acted` in lib/dated; the
  snack's and z's own, from `said`/`registerUndo`). `doneHere` keeps a Done's Undo by its line's key (`noteDoneUndo`).
- A struck row's filled tick unticks (click or Space) by running that Undo through `runUndo`: the snack offering it goes,
  z stops pointing at it, the item comes back to do and its note is let go. The tick shows unticked at once and ticked
  again if the Undo fails; with no Undo to run (none was given) it stays still.
- Tests: `thread-items.test.tsx` (the struck tick runs the same `dated.undo`, unticks at once, the row comes back live
  with its ⋯), e2e `today.spec.ts` (tick, untick by the tick, the draft back in What matters).

### What the Codex code review of iteration 5 changed

- An Undo already running or used (z, the other member of a merged row) unticks nothing: the tick stays ticked.
- An untick lets go of its note only while the key still holds that Undo (`releaseDone`): a newer Done keeps its own.
- A failed untick says so, as z's does, and the tick comes back ticked.
- Tests: two Dones with their own Undos, unticked one by one (the other's stays the snack's and z's); one running from z
  asks nothing more; the e2e waits for the tick to be writable before unticking.
- Not taken: an Undo the backend no longer holds (after 50 more acts) answers success with nothing restored; the tick
  would stay empty on a struck row. Rare; the backend's ring is the place to fix it.
