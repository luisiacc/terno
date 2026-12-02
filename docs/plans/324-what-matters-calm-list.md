# Plan 324: What matters as a calm list

## The request

> i'd like to view a 'what matters' view inspired by this, is super clean

(The screenshot: an assistant's check-in. Two lines of quiet text at the top ("I checked your connected apps. Seven things
are ready for your review."), then one sentence per item, each led by a small rounded tile with the source's mark; finished
items checked in a grey circle, struck through and greyed; the hovered or open item a soft rounded fill, wider than the
text; no headings, no dates column, no hairlines; under the list two pills, "⌄ Show all 9" and "🔔 1 later".)

A mockup on our own data was shown (two lines of counts in words, a face or mark tile, one sentence, its when at the end,
the hovered tile a Done ring and a Later clock at the row's end, pills under the list). The owner's answers:

- **Replace** the briefing feed (one What matters, every design), not a second look.
- **Done leaves at once**, into Earlier, as now (not struck through in place).
- **No headings**: one list, Missed → Today → Waiting on you → the days ahead, in that order.
- **Drop the second line** (who): the face says who, the full name in the tooltip and to a screen reader.

And, looking at the mockup:

> we do need at least a 1px divider between items, you see it when they over a sibling itme

(The hovered row's fill touched the open row's fill under it, so they read as one block.)

Because the owner kept plan 204's "no cap" (every open item is shown), the screenshot's "Show all N" became an **Earlier**
pill (the history, which is where Done goes), beside **N coming up** (plan 210's Coming up disclosure).

## What exists

`apps/web/src/components/what-matters/feed.tsx` (plans 204, 210, 214, 222, 244, 271, 274): a virtualized feed of `drawn()`
rows: headings (Missed, Today, Waiting on you, a heading per day ahead, Ahead, Coming up's buckets, Earlier) with count
badges, plan 274's two heading levels, Coming up's `Collapsible` heading, items in two lines (the sentence, then a face, who
and a when column), a hairline under each item, a mark in the gutter for Missed and Today, Done and Later as worded
buttons on hover (`BriefTaskControls`, `measureControls` reserving their width on the second line), the digest's row, the
history ("Earlier", faded, paged as the feed nears its end), and the clear sky (plan 222). The header is the list's title,
the gear (`WhatMattersOptions`) and `TodayLine` ("1 missed · 3 to do today · 5 waiting").

The history is already a switch: `settings.today.finished` (the gear's and Settings' "Show finished items"), unset meaning
shown. Off, the list asks `today.list` for no history and pages none (`state/list.ts`), and `today.history` answers nothing.

## Design

### The header

The title row stays (title, gear, drag region): every pane has its title, and the tests and the palette name it. The title,
the lead and the pills start on the rows' tiles' edge (`LEFT_EDGE`; first on the words' line with the tiles in the gutter,
until faces were in every design and the owner found the top "not aligned"). Under the title, `TodayLine` becomes **the counts
in sentences**, at `text-lg`, two lines at most:

- the first, in the ink: what's due. "1 missed and 3 to do today." / "3 to do today." / "1 missed."
- the second, in the quiet ink: who is waiting. "5 waiting on you." / "5 waiting on you, 1 overdue."; when nothing is due,
  it's the first line, in the ink.

The same numbers as today (`todayCountsLine`'s parts), the same rule (a part that's nothing isn't said), as new catalog
keys in `en` and `es` (`today.lead.*`). `todayCountsLine` stays for what else reads it (the tests, the sidebar's name).

### The rows

One list, no headings. `drawn()` keeps the order the groups already give (`feedGroups`' `rankOf`), drops every `heading`
entry and Coming up's disclosure entry, and gains one `pills` entry after the open part and the digest, before Coming up's
rows and the history. Each item (`Item`):

- **Leading tile, 24 px**, centred on the sentence (on its first line when it's one; the owner, after landing: on all its
  lines when it's more): the face (`SenderAvatar`, `size-6`) in every design, the classic ones
  (Graphite, Relief, macOS) too, though their list rows have none (the owner, after landing). The digest's tile is its
  newspaper mark.
  A history line's tile: a grey check in a circle for a done item, the face greyed for the rest (plan 244's fade stays).
- **One sentence**, `text-base`, the ink, at most two lines (`line-clamp-2`; the open item whole), its full words and who in
  the button's title and accessible name ("…, from Javier Ortiz").
- **When at the line's end**, the list's words, as `todayWhen` says it now: Missed's in the destructive ink, medium; a timed
  item today in the ink; the rest quiet. The gutter marks go (red says Missed, the time says today). In a narrow feed
  (beside the reader, the column's container under `md`) when goes under the sentence, so the words keep the room.
- **No hairline.** The fill is the only shape: `rounded-xl`, `row-hover` on hover, `row-selected` on the open item, the
  cursor's as now. **Rows stand 1 px apart** (the slot's `py-px`, kept and asserted): two fills never touch, so a hovered row
  over the open one reads as two (the owner's note).
- **Done and Later in words** (the owner, after landing: "the 'done' and 'later' buttons on hover, not these checkbox and
  clock icons"; first built as a ring over the tile and a clock icon). On hover, focus within or Later's menu open, a
  task's row shows Done (the secondary button, D in its tooltip) and Later ▾ (the quiet one, B, its presets menu) at its
  end, on the first line, in place of when (the row's title still says when). They sit on the row's own fill, faded in over
  the words before them, so a long sentence tucks under them and nothing rewraps under the pointer. Rows with no task
  (waiting, a reminder, a held row, history, the digest) show neither. Both are `focus-reveal:` controls, Tab-reachable,
  described by the sentence. `measureControls` and the `--wm-controls` room go.
- The right-click menu, D, B, j/k, Enter, the cursor row, held rows, plan 271's moves: unchanged (they key on rows, not
  headings).

### The pills

A row of two pills under the open part, on the rows' tiles' edge: `Button variant="outline" size="xs"`
with `rounded-full`, icon first (the catalog's icons, `1.15em`, muted):

- **Earlier** (`ChevronDown`, turned when open): the history. It *is* `settings.today.finished`: pressing it saves the switch
  (`saveFinished`, the gear's own call), so the gear, Settings and the pill can never disagree. `aria-expanded`,
  `aria-controls` the feed's rows. **The default becomes closed** (`finished` unset = hidden; `finished === true` shows),
  in one helper in `@terno/core` read by the backend, the list, the gear and Settings (five readers of `!== false` today).
  There are no users yet, so nobody's stored choice flips.
- **N coming up** (`CalendarClock`): Coming up's disclosure, `setComingUpOpen` as now, only when there is something coming
  up. Its rows open under the pills, before the history.

Opening a pill never moves the pills: what it opens draws below them. Once its rows are drawn, the feed scrolls the least it
takes to show the third of them (pressed at the window's foot, nothing would seem to happen otherwise).

### The clear sky and the empty feed

Unchanged in what they say: the clear sky heads the list when nothing is missed, due or waiting; with no rows at all, the
empty state with the pills under it (Coming up's quiet line becomes the same pills).

### What goes

`Heading`, `HeadingCount`, `SECTION_TITLE`/`SUBHEADING`, `ComingUpHeading`'s collapsible, `ROOM`, `MARK`, the hairline, the
second line, `headingName` (and `dayHeading`/`weekHeading` if nothing else uses them), `feed-controls.ts` if nothing else
uses it, and the catalog keys only they used (`whatMatters.comingUpTitle`, `whatMatters.ahead`, …), in `en` and `es`.

## Tests

- `feed.test.tsx`: `drawn()` gives no headings, one `pills` entry after the open part and the digest and before Coming up's
  rows and the history; with Coming up closed and no history, still the pills (Earlier is always offered).
- `today-line.test.tsx`: the lead's sentences for every mix of missed / today / waiting / overdue, in en and es.
- A unit test for the core helper (unset → closed) and the backend's history gate reading it.
- e2e `what-matters-feed.spec.ts` and `today.spec.ts` (and `helpers/today.ts`): rewritten from headings to order and the
  pills: Done leaves the row and Earlier holds it once opened; Earlier's press survives a reload and the gear's switch shows
  the same; Coming up opens under the pills; hovering a row shows the ring and Later, the ring marks Done with Undo; rows
  1 px apart (two adjacent rows' boxes don't overlap, measured); axe clean, light and dark.
- `motion.spec.ts`: the feed's moves still play (Done, Undo, Coming up).
- Render counts: the feed's virtualizer test keeps its bound.

## Performance

Fewer DOM nodes per row (one line, no heading rows); no new work per row; the history isn't asked or paged at all by
default (closed), which is less backend work on every What matters load.

## Out of scope

Struck-through done items in place (declined: Done leaves at once). A cap with "Show all" (declined by plan 204's no cap).
Source-app marks other than the sender's face (we have only mail). The reader and the digest page.

## UI rating

`a07-today` is the screen this changes; re-rate the AI set's `today` screen in the four styles (plan 158), ≥ 9 from both.

## Revisions after the Codex review

Codex read the plan against the code (12 points). What changed:

1. The default and its one reader were already in the checkout (the work had started): kept, and the history tests now open
   Earlier on purpose (`today.test.ts`, `today-history-paging.test.ts`), with the request's shape asserted and a backend test
   that unset, Earlier is neither read nor paged.
2. Closing Earlier raced a history page on its way: the switch now retires it at once (`pageSeq`, `pendingMore`), takes the
   history's rows and conversations out of the list before the reload answers, and compares what's shown through
   `showsFinished`, not the raw value. Tested with a page answering after the close.
3. Closing Earlier on a history row: `leaveHistory()` (as `leaveComingUp`) moves the feed's place to the last row above the
   history and puts away a conversation opened from one, unless the conversation has a row still in the feed.
4. The empty feed draws the pills too (under the horizon), not only `drawn()`; unit-tested in the rendered empty state.
5. Paging also follows the list's continuation (`nextCursor`), so opening Earlier with the window already at the end pages.
6. Done and Later follow `row.task`, never a group: a waiting conversation with a task keeps them.
7. Done and Later stay sibling buttons in the row's wrapper (D and B find their row from the focus; B's menu finds
   `wm-later`), with their descriptions, shortcuts and menu cleanup. The ring is an icon button (`Circle`, `CircleCheck`
   under the pointer): Done is an action, not a checkbox's state, so `CheckboxMark` doesn't fit it.
8. The pills' place is found on the final row order, held rows included (a held Coming up row after them, a held open
   row before); unit-tested.
9. Plan 271's moves: one projection for drawing and the moves (`drawn()` keys), the pills' key stable.
10. Rows are two pixels apart (each slot's `py-px`): "at least 1 px" holds. One text line for the title, lead, rows, pills;
    the narrow rule above for when; Later's room is the row's end padding, there at rest too.
11. Who isn't an `aria-label` (it would hide when and the history's outcome): it's read after the sentence from a visually
    hidden span, "To Tom Reed" for a promise, as the second line said it. The pills control the feed's rows (`FEED_ROWS_ID`);
    a target per pill isn't possible in one virtualized list.
12. The e2e rewrites assert positively: the lead's words, row order across the pills, every history row once.

## What the Codex code review changed

Twelve findings on the first two commits; the e2e rewrite (its own commit) already covered three (the specs, the rating's
capture, Undo from an open Earlier in `motion.spec.ts`). Fixed, each with a test that fails without it:

1. Closing Earlier on a line whose conversation still has a row in the feed left a cursor on another conversation's row,
   which D and B would have acted on: the open row moves to that conversation's own row and the cursor clears
   (`today.test.tsx`).
2. Done and Later took the pointer while unseen, so a tap on the face could mark a task done: they take it only while
   shown (`what-matters-feed.spec.ts`, `pointer-events`).
5. A pill's scroll went to the first rows under the pills, Coming up's when Earlier was pressed, and waited forever for rows
   that never came: it targets the pressed pill's own rows and settles on the next answer either way (e2e: Earlier's first
   line in view after Enter).
6. A pill pressed by the keys could lose the focus when the feed was drawn anew: it has it again (e2e: still focused).
7. A long when was cut at 12 rem: no cap now, and the row's title says when too.
8. A held Coming up row put back by its old neighbour could put a live row that arrived meanwhile under the pills: the
   answer's rows keep their parts (a stable sort, `today.test.tsx`).
9. Closing a deep history filtered the list with a scan per conversation: one set.
11. The backend's history test asked for an empty page: it now pages a finished item from a cursor that reaches it, open,
    closed and open again.
12. The heading aliases in `feed-moves` went (tested with the feed's own projection), and the unused `today.line.waiting`.

Pre-existing, not this series: `today.spec.ts`'s "two items of one conversation" fails about one run in three to six,
on main as well (the reader's Done right after choosing the "Also" line acts on the meeting).

## After the first look

> i think on light themes the text needs to be less black by a bit, so it looks more calmed, and on dark mode less white,
> for the same reason, maybe we 'll need to adjust also the faded look when they are done so the contrast is noticeable,
> dont mind color accesibility issues

The sentences, today's when and the lead's first line take `row-read` (plan 208's ink a step back toward the quiet ink, in
every palette, light and dark) in place of the full ink; the open row keeps the selection's. A finished line fades to 45%
(was 55%), so it still reads plainly apart from the calmer open rows. `row-read` already holds AA on the pane and a row's
fills, so nothing new is under it but the faded lines, as before (plan 244).

Then, after landing:

> i think the text of the titles of the items in the what matters view need to be calmer, on all styles and palettes

A token of its own, `feed-ink` (registry, generated for every palette and a custom theme's): the ink halfway to the quiet
ink, less of a step where that would fall under AA on a row's unselected fills, so ink > read > feed > preview > quiet in
every built-in theme (`registry.test.ts`) and AA holds (`CONTRAST_PAIRS`). The sentences, today's when and the lead's
first line take it (`row-read` before).

### The lead on one line (the owner, 2026-12-01: "here we have 2 lines, lets make it one line")

The lead's two sentences now run on as one line ("2 to do today. 41 waiting on you."), no longer stacked: what's due stays in `feed-ink` and who's waiting stays quieter after it, so the due count still leads. It wraps only when the feed is too narrow for it. `today-line.test.tsx` checks the joined text and that neither part is a block; the faces scenario in `what-matters-feed.spec.ts` checks the lead is one line tall.

### Heavier and lighter (the owner, 2026-12-01: "something in here can be improved to make it look more pro and clean … maybe its a font with a bit more weight, and a bit less opacity"; after a side-by-side: "lets apply the heavier lighter design")

The sentences are medium weight (500) in a new token, `feed-sentence`: the ink mixed 78% toward the quiet ink (half again past `feed-ink`), less where that would fall under AA on a row's unselected fills (`CONTRAST_PAIRS`, `registry.test.ts`). It's lighter than the one-line preview's ink in some palettes; the weight, not the ink, keeps the words above the when. The lead is medium too and keeps its two inks (`feed-ink`, then the quiet ink), so what's due still leads. Today's when stays in `feed-ink`, and finished lines stay regular weight in the quiet ink. The faces scenario in `what-matters-feed.spec.ts` checks the weight and the ink.

### Calmer in light (the owner, 2026-12-01: "isn't the text too dark now, i think needs to be calmer here"; "for dark mode is actually fine")

In a light theme `feed-sentence` goes past the quiet ink toward the background until it would drop under 5:1 on a row's unselected fills. That's about the reference's grey (rgb 120 on its page; ours about rgb 110 to 115). Dark themes keep the mix toward the quiet ink. The when now shares the sentence's ink, so a row is one grey and a darker date never sits beside calmer words: today's is medium like the sentence, Coming up and the rest are regular, and Missed's stays red. The lead is unchanged and stays darker, like a heading. `registry.test.ts`: in light, the sentences are calmer than the quiet ink and still AA; in dark, between `feed-ink` and the quiet ink.

### The site's picture (the owner, 2026-12-01: "take new screenshots of the app for the marketing site that showcase the what matters"; "zoom in the app and take the picture, so the letters look more crisp")

`ai-what-matters` was retaken from the AI demo, now on plan 292's written mailbox (the follow-up that plan left open). `shots/demo-shots.ts` takes pictures on either mailbox and checks each window against its own: its accounts and categories, and its Spanish account and what only that account says (`demoSpanishWords` takes that account's index). The app is at 125 % inside the same 1200×860 frame (`size(…, magnify)`: fewer CSS pixels, drawn at 2.5×). The site shows the picture about 1,050 px wide, so the words read at about the app's own size and stay crisp. It was taken on a copy of the demo profile (a SQLite backup of its database), in a background window.

What the picture showed: an item's "Also: …" kept the preview's ink, now darker than the sentences in light, and the sentence's medium weight. It takes the sentence's ink at regular weight, a quieter continuation (`wm-also`).
