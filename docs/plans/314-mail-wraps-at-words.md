# Plan 314: mail wraps at its words

## Request

> we are missrendering some contnet here look how this email looks in apple mail […] but in ours the 8.00 shows badly

A Stripe receipt (Grok xAI) shows "$80.00" one character per line in the summary box, where Apple Mail shows it on one line.

## What exists

The reader's frame (`mail-body.tsx`) set `overflow-wrap: anywhere` on `html, body` from the first renderer, and print (plan 09) did the same, so a long URL never ran past the frame or the page.

`anywhere` doesn't only break a word that overflows its line. It also lets every word break anywhere when a box's minimum width is worked out. An auto-layout table gives a `width:100%` column all the room it can, and every other column only its minimum. Stripe's summary row is like that: the description cell is `width:100%`, and the amount cell has no `nowrap`. Under `anywhere` that minimum is one character, so "$80.00" stacks six lines tall.

Apple Mail uses `word-wrap: break-word`, which breaks a word only when it overflows its line and leaves minimum widths alone.

## Design

- The reader frame's own rule, and print's for each mail body, is `overflow-wrap: break-word`. A word too long for its line still breaks. A table cell keeps its longest word whole.
- `fitMailWrap(root, room)` in `lib/mail.ts` runs when the mail at words runs past its room (`scrollWidth`). It tries `anywhere` (the `data-terno-wrap-anywhere` attribute, `WRAP_CSS`) on the innermost tables that run past the room, or on the mail's root when no table does. Each keeps it only if it comes out narrower. A long link in a cell breaks; a receipt's row elsewhere in the same mail keeps its words; a table wider than any frame gains nothing and keeps its words.
- The reader runs it at the start of every measure, and decides again after a picture loads (`forgetMailWrap`). The room is the frame's width minus the body's padding. In the measured (simple mail) layout, a table may pass the reading measure up to the frame, as before. A section of the full-message view keeps its own `anywhere !important`: it flattens everything to fit, by design.
- Print sets `break-word` on `.body-html` only, so the header's fields and attachment names keep `anywhere`. It runs `fitMailWrap` on each `.body-html` in `fitPrintDocument`, before the zoom pass. A mail still too wide is zoomed as before, and past the minimum zoom `.fit-wrap` applies.

## Performance

A mail that fits costs one `scrollWidth` read per measure, on a layout the measure forces anyway. A mail that runs over costs one more layout: once per width when `anywhere` brought it in, else on each measure (a remembered width and extent skip the retry). There is no work when nothing changes and no timers.

## Tests

`reader.spec.ts`, "plan 314":
- One mail holds a Stripe-shaped summary row and a 480-character link in another table. The amount stays on one line of text (counted from a `Range` over it) and the link's table breaks inside words, the rest of the mail doesn't, and it stays inside the frame. That holds in the reader, in a frame narrower than the receipt and back, and in the print preview. On the original code the amount took 6 lines; with a whole-mail fallback it took 6 lines again.
- A `min-width:3000px` table keeps its words: nothing is marked.

The print-quality PDF baselines are unchanged.

## Revisions after the Codex review

1. The fallback was the whole mail, so a long link anywhere brought back the stacked amount. It is now the innermost tables that run over, each kept only if it comes in narrower, with the root only when no table runs over. This also keeps a rejected trial off the rest of the mail.
2. A decision kept at the same width went stale when a picture loaded. A picture's load now forgets it.
3. In print, `break-word` on the body reached the header row and attachment names, which the fit pass never corrects. It is now on `.body-html` only.
4. The test measured the cell's height. It now counts the amount's lines of text, puts both cases in one mail, resizes the frame and checks print's fallback too.

## Out of scope

The full-message view's sections, whose flattening rules (`!important`) are deliberately forced.
