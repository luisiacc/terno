# Plan 331: the palette's mail rows show why they matched

## Request (verbatim)

> on the cmd+k bar we should hightlight emails bodies , the part that matches the search, when results from the search are detected

(With a screenshot: ⌘K, "disponible", five conversations under "Conversations". Only the first one's subject holds the word;
the other four show a sender and a subject with no sign of why they're there.)

## What exists

- `command-palette.tsx` → `useFoundMail` asks `threads.search` once typing rests (120 ms) and shows up to five rows: the
  sender, the subject (muted), a draft tag, the account and the date. Nothing is marked.
- The list already explains its search results (plan 158): `rowMatchOf(query)` reads the query into needles for the
  sender, the subject and the body; `Marked` (`components/match-mark.tsx`) draws the hits in the star's gold wash, with
  weight; when a row's own words don't show why it's there (`rowExplains`), `state/excerpts.ts` asks
  `threads.excerpts` (≤ 10 thread ids, a bounded store read, never Spam or Trash) for the sentence the match is in, and
  `matchFocus` cuts it so the match stands near the start.
- `threads.excerpts` is latest-wins per client on the backend (`excerptAborts`), like `threads.search`.

## Design

The palette's rows use the same machinery; no new matching code.

1. **Marks on the sender and the subject**, always (client-side, `matchParts` over two short strings).
2. **A body line when the sender and subject don't explain the row.** After the search answers, the palette's rows that
   `rowExplains(match, [from, subject])` doesn't cover get a body line: the snippet when the snippet holds a body match,
   otherwise the excerpt from one `threads.excerpts` call for those rows (≤ 5 ids, one call per answered query). The rows
   show at once; the excerpt fills in when it comes (no wait, no flicker: a stale answer is dropped with the query's).
   If neither the snippet nor an excerpt holds it, the row stays as today.
3. **Layout, one line as every palette row:** sender · subject · body line · draft · account · date. With a body line,
   the subject is capped (`max-w-[45%]`) and the body line takes the rest; `matchFocus` with a short lead keeps the mark
   in view. The body line is muted like the subject; the mark is the list's (`Marked`, test id `palette-match`).
4. **Contrast:** the mark's pair (`foreground` on `star` at 25 %) is added over `popover` (the panel) and `accent` (the
   chosen row's fill), so it holds AA in every palette, both modes.
5. **The palette's excerpts ask on a lane of their own** (`threads.excerpts` takes `lane: "palette"`): each lane is
   latest-wins per client, so a palette ask never cuts the list's short (the list asks about a row once).

Opening a row already sets the app's query, so the reader marks the same words (plan 158), unchanged.

## Tests

- Unit (`command-palette` logic kept in a small pure helper, `paletteMatchLine`): which line a row shows (none when the
  subject explains it; the snippet when it holds the match; the excerpt otherwise; none when nothing does).
- Unit (`packages/backend/src/excerpts.test.ts`): the palette's ask leaves the list's running; each lane's next ask
  replaces its own.
- e2e (`palette.spec.ts`, the existing "a person's name" scenario's page): a sender search marks the sender; a word only
  in a body shows the body line with that word marked; an axe pass with marks in light and dark (the existing axe test).
- Contrast: the new pairs run in `contrast.test.ts` (all palettes, both modes).

## Perf

One extra bounded read (≤ 5 threads, the store's `ask.passages` budget) per answered query, only for rows whose own
words don't explain them, only while the palette is open and typing rests. No new timers, no polling. The palette is
not virtualized (≤ 5 mail rows); render count unchanged.

## Out of scope

- More than one body line, or matches beyond the first in the excerpt.
- Snippets for rows the subject already explains (the palette keeps one line).

## Revisions after the Codex review

Codex's critique of the plan (8 points) changed:

- **#1, lanes.** The first draft let a palette ask abort the list's and had the list re-ask after a failure; Codex showed
  an aborted read can also resolve empty and a still list has no next pass. Now the palette asks on its own lane.
- **#6, room for the hit.** Sender 40 % + subject 45 % left little for the body line. With a body line the sender caps
  at 30 %, the subject gives way first, and the body line has a 35 % floor; `matchFocus`'s lead is the list's (20).
- **#7, the real fill.** The palette's chosen row paints `menu-highlight` (Command maps `--accent` to it), not `accent`.
  The list's 25 % wash fails AA on Catppuccin Mocha's panel (4.41) and Dracula's highlight (4.41): the palette's mark is
  20 % on the panel and 14 % on the chosen row, both pairs in `contrast.ts`; axe runs with a found row chosen.

Not taken, as the list has the same behaviour and this plan reuses it: #3 (with two words, the excerpt is cut at the
first body match, which may be the word the subject already shows), #4 (fielded any-of groups), #5 (the passage read's
substring anchor). #2: marks and excerpts already belong to the answered query and its rows (`f.rows === rows`); the
scope clearing it asks for is plan 158's behaviour, unchanged. #8: one more render of at most five rows when an excerpt
lands; cmdk keeps the chosen row by value.

Pre-existing, not this plan's: `palette.spec.ts`'s first two scenarios fail on main since plan 317 (the word "search"
now chooses Find in conversation, alias "search text"), and the third cascades from them. The new checks were run with
those two scenarios skipped locally.

## What the Codex code review changed

Five findings on `bff9b9be3`:

- **#3, the date pushed out (fixed).** With a body line the sender stayed `shrink-0` at up to 30 %: a long sender beside
  the longest account name and a date from another year ran the row 17 px past its edge, clipping the date. The sender
  now shrinks with the subject; the account and the date never give way. e2e: that row, `scrollWidth == clientWidth`,
  and the mark inside the body line's box (fails without the fix).
- **#5, the excerpt path untested (fixed).** The fixture's snippet was filled from its body and already held the word,
  so the checks passed with the palette's excerpt call removed. The fixture now has a snippet without it; the check
  fails without the call.
- **#1, not taken:** a row's snippet is its newest message's, which the list shows for every row too (a trashed reply in
  an inbox conversation included); the palette shows the same words, marked.
- **#2, not taken:** the body line's floor (35 % of a 640 px panel, about 30 characters) holds the 20-character lead and
  a word; only a single word longer than the floor could hide the mark.
- **#4, not taken:** a palette excerpt read still running when the palette closes is the store's bounded read for at most
  five conversations; the next palette ask replaces it.

## Follow-up: a scrolling list (the owner)

> also we are showing only the top 5 results there, lets make that a list, with only 5 shown, but scrollable, the scroll bar should not show

- **Up to 20 conversations** (`MAIL_ROWS`), in a box of their own `MAIL_SHOWN` (5) rows tall: `no-scrollbar`, scroll
  contained, and the palette list's fade at its foot (`data-more`, `markMore`) while rows wait below; a new answer
  starts at its top. The arrows walk into the rows below (cmdk's `scrollIntoView({ block: "nearest" })` brings each in).
- **The palette's whole-row fit** measures only the rows that rest in view (`:not([data-below])`); the box is `relative`,
  its rows' offset parent, so they're measured where they rest.
- **Excerpts** for the rows that need one, ten at a time from the top, one ask at a time (the lane is latest-wins). At
  most two bounded reads per answer.
- **Row layout, revised:** sender, subject and body line sit in one box that takes what the account and the date leave,
  so the row never overflows (the review's #3, now by structure). Inside it the sender keeps its width up to a cap (30 %
  with a body line, 50 % without), the body line has a 50 % floor, and the subject gives way first. Making the sender
  shrink (the review's first fix) also truncated short names by a few pixels, since flex shrinks every item at once.
- **Axe:** `scrollable-region-focusable` flags the box (axe exempts a combobox's popup, not a scroller inside it). The
  field's arrows reach every row in it, which the e2e asserts; that one check runs with the rule off, as recipients'
  suggestions do (`recipients.spec.ts`).
- **Not this plan's, found on the way:** when the chosen found row is replaced by a new answer, cmdk leaves the field's
  `aria-activedescendant` on the removed row (the search row is the one marked selected). It happens with or without
  the scrolling box; axe's `aria-valid-attr-value` reports it.
- Render: at most 20 palette rows, not virtualized (as the palette's commands); no new timers.

### What the Codex review of the scrolling list changed

Seven findings on `9452c46fb`:

- **#1, a hidden choice (fixed).** Rows chosen with the arrows while the next answer was on its way stayed chosen when it
  landed (same conversations, same rows), but the box went back to its top: Enter opened a row out of view. The chosen
  row is brought back into view after the reset. e2e: the answer held back 1.5 s over the WebSocket, eight arrows, the
  chosen row inside the box when it lands (539 px below it without the fix).
- **#2, scroll chaining (fixed).** `overscroll-contain` is gone: in a short window, where the palette list clips the box,
  a wheel at the box's end moves the list on.
- **#6, a failed batch (fixed).** One excerpt ask failing no longer skips the next ten. The batching is
  `askExcerpts` in `lib/palette-mail.ts`, unit-tested (ten at a time, a failure loses only its rows, a stale answer ends it).
- **#3, not reproduced:** Chromium does make a scroller with no focusable children a Tab stop, but the palette's Tab goes
  round its own controls (`useKeysInPalette`, its `TABBABLE` list), so the box is never reached; the e2e asserts it.
- **#4, not taken:** a match near the end of the 20-character lead, in a row with a long account and an older date, can
  sit past the body line's floor. Fitting the lead to the measured width is a later refinement.
- **#5, not taken:** Spam and Trash are dropped after the search's limit (40 for 20 rows), as before this change.
- **#7, not taken:** 20 rows at most, as bounded as the palette's command rows (themselves not virtualized); windowing
  inside cmdk would cost its keyboard handling.
