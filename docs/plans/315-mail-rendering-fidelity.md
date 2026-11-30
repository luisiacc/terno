# Plan 315: HTML mail renders as its sender wrote it

## Request

> look for other possible rendering failiures we could have and fix them all, be creative and see what possibilities are, we found this, there must be others

"This" was plan 314: a Stripe receipt's amount stacked a letter a line.

## How the failures were found

A survey, not guesses. 400 real HTML mails from the owner's mailbox (two per sender domain, newest first) were rendered twice at the same width:
- in the reader, through the real pipeline (an e2e backend, the same frame)
- in a reference iframe of the raw HTML with its styles intact, scripts and network off. This is what any browser engine, Apple Mail's included, starts from.

For each mail the survey compared:
- visible text: what we show that the sender hid, and what we lose
- words broken across three or more lines
- width run past the frame
- height
- text that is nearly invisible against its background

It then looked at the outliers side by side. It ran with pictures blocked, as the reader opens mail, and with every remote picture replaced by a local placeholder of its declared size. Nothing was fetched, so no sender saw it. The mailbox was read from a read-only snapshot, copied once and deleted after.

## What it found

1. **The sender's stylesheet is thrown away.** The sanitizer forbids `<style>`, a default from the first renderer and never a decision. 331 of the 400 mails have one. They lose code blocks' backgrounds, buttons, hidden blocks, resets, fonts and their phone layout. Upstash's code samples lose their boxes. 46 mails run past the frame, and their right edge is cut off, where the reference fits them with the sender's own width queries (Apple's support card, Shein, Pinterest, Cloudflare and others).
2. **`<body>` is dropped.** Its `bgcolor`, `text`, `background` and style (font, color, page color) go with it, since the sanitizer returns only the body's children.
3. **Apple Mail's quotes eat the column.** `<blockquote type="cite">` keeps the browser's 40 px side margins, both sides, at every level. Six levels into a thread the reply column is 85 px wide and an address stacks a letter a line. Print styled these quotes since plan 09; the reader never did.
4. **`<pre>` never wraps.** In a frame that never scrolls sideways, its long lines are cut off. Print wraps it.
5. **A mail wider than the frame is cut off.** Whatever the cause (a fixed 640 px layout in a 606 px column), the frame clips the rest.

## Design

- **`lib/mail-css.ts`, `applyMailStyles(body, scope)`.** It runs after DOMPurify and before anything else reads the mail. DOMPurify keeps `<style>` now, with `FORCE_BODY` so a leading sheet isn't hoisted into a discarded head and `RETURN_DOM` so the body's attributes are there. The engine parses each sheet (a constructed `CSSStyleSheet`), and each rule is split in two:
  - **Layout** (sizes, spacing, display, fonts, width queries) stays a sheet, as the sender wrote it, and the engine does the cascade. Selectors are scoped with `:where([data-terno-body="<scope>"])`, which adds no weight, so the sender's specificity holds exactly. A leading `body`, `html` or `:root` becomes the wrapper with one type's weight. The sheet is handed back as text for the document's `<head>` and never left in the mail, so search marks, quote folding, the full view's sections and the dark conversion never meet CSS. Print gives each message its own scope, so one sender's rules never reach another message.
  - **Paint** (colors, backgrounds, shadows, filters, anything that fetches: `url()`, `image-set()`) is written onto the elements as style attributes, in the cascade's order: specificity, then order, each declaration replacing what came before per property, with the element's own style between a rule's normal and `!important` declarations. It is written without priority, so the frame's own `!important` rules (a simple mail's theme, plan 158) still apply over it. Everything after this step keeps reading inline styles only: plan 158's design check, plan 295's dark conversion, the remote-content check, print's resource stripping. Paint inside a width query, a state or a pseudo-element can't be written down and is left out.
  - **Left out:** queries for print, color schemes, reduced motion and the frame's height (an auto-height frame would answer its own query forever); states (`:hover`); `@font-face` and `@import` (the CSP refuses them anyway); any selector the engine can't read.
  - `<body>` becomes a wrapper `div[data-terno-body]` with its style, `class`, `id`, `dir` and `lang` (so `body.news .x` keeps matching). Its `bgcolor`, `text` and `background` are hints under any rule.
  - It also names the selectors whose rules position or crop (`position`, `overflow`), so the reader's measure finds those boxes as it finds styled ones.
- **The reader frame:**
  - The mail's layout sheet goes in its head; a full view's section gets the whole mail's sheet (its slice has none).
  - `blockquote[type=cite]` gets Gmail's quote.
  - `pre` wraps.
  - A picture's alt text never breaks inside a word.
  - A picture that doesn't load keeps the height its tag gives it, and gets it back if it loads. The frame's `height:auto` exists so pictures scaled to fit keep their shape, but with a sender's `width:auto` it stretched a blocked 1×1 tracking pixel into a blank square as wide as the mail.
- **Fit:** `fitMailWrap(root, room, zoom)` (plan 314) gets a last step in the reader. A mail still wider than its room is scaled to fit with CSS `zoom` (Electron 45's Chromium has the standard zoom), never below 0.5, print's floor. The measure reads the zoomed mail's scroll extent in frame pixels.
- **Print** applies the same step through its own sanitizer config. Each message's sheet is scoped to it in the head, and the fit pass zooms the blocks inside the wrapper, so text around a wide table keeps its size.
- **`cssUrls`** (`lib/mail.ts`): one reader of `url(…)` as the browser reads it. A quoted URL runs to its quote, parentheses and all, and hex escapes are decoded. The "Load content" check and print's per-message allowlist share it.
- **Dark conversion:** only a variable in a color declaration makes an element an island left as written, and a bare variable that nothing defines paints nothing. GitHub's inline code names `var(--bgColor-neutral-muted)` and used to keep its dark ink on the darkened page.

## Performance

`applyMailStyles` runs once per mail, memoized with the sanitized HTML. A mail without `<style>` costs a `querySelectorAll`. With one, layout costs a string per rule and paint a selector match per rule, then one write per element. Gate (`mail-css.perf.spec.ts`, median of 5, measured): a template newsletter of 1,200 elements takes 2.8 ms (≤ 10); 24,000 elements under 600 rules take 36 ms (≤ 120); 24,000 elements each reached by 40 paint rules stay ≤ 150. Fitting adds nothing to a mail that fits. No timers, no work at idle.

## Tests

- `mail-css.test.ts` (jsdom), covering:
  - layout handed back and scoped, paint written, no CSS left in the mail
  - the paint cascade, `:is()` weighing as its widest argument
  - the body wrapper, its attributes and hints
  - width queries kept without paint; states, print, color schemes and height left out
  - watched selectors
  - two mails' scopes never crossing
  - a sheet's text unable to end its element
  - unknown selectors skipped
  - selector splitting and specificity
- `mail.test.ts`: `cssUrls` reads quoted URLs with parentheses, escapes, unquoted and data URLs, and replaces whole.
- `mail-dark.test.ts`: GitHub's inline code converts; a defined variable still stays as written.
- e2e, `reader.spec.ts` "plan 315":
  - a sheet in `<head>` gives a code block its box, hides a hidden line and stacks columns through a width query
  - `<body>`'s page and font apply
  - a class-only scroller is found and flattened
  - `<pre>` wraps
  - Apple Mail quotes six deep keep 75% of the column
  - a 900 px layout is scaled to fit with its right edge on screen, and the frame is as tall as the scaled mail (779 px against 553 before the fix)
- `print-quality.spec.ts`: the hostile fixture's baselines now show its own sheet's colors inside its body; the rest are unchanged (the wrapper first broke `wide-table`'s per-block fit, which these baselines caught).

## The survey, before and after

The same 400 mails, at the same width, against the reference.

| | before | after |
| --- | --- | --- |
| Mails with `<style>` within 10% of the reference's height | 65% | 86% |
| Median height deviation, mails with `<style>` | 0.041 | 0.017 |
| All mails within 10% (simple ones are set at the reading measure, by design) | 61% | 79% |
| A word stacked a letter a line | 1 | 0 |
| Hidden text shown | 1 | 0 |
| Cut off at the right (the rest of the 24 are scaled to fit, which the probe can't read) | 46 | 24 |
| Nearly invisible text in dark | — | 2 (an em-dash rule, a link on a blocked background picture) |

In dark, 45 of the 400 now stay on paper, 21 more than before. Most have a background picture in their sheet, which the converter has always left as written. The others are dark designs (MasterClass, Netflix, Fox) whose dark came from the sheet: they show as their senders made them, no longer re-darkened.

## Revisions after the Codex review

1. The kept sheet lived inside the mail, so search marks, quote folding, the full view's sections and the dark conversion's text heuristics read CSS as words. It now goes in the head, and sections get the whole mail's sheet.
2. Print's messages shared one scope, so a rule hiding `.footer` hid every message's footer. Each message is now scoped (`m0`, `m1`, …).
3. A height query could resize the auto-height frame forever. Height, aspect-ratio and orientation queries are now left out.
4. A zoomed mail's height was measured in its own unscaled pixels, leaving a gap below it. The scroll extent is now scaled.
5. A class-only `overflow:auto` box was never found by the measure. The sheet's position and overflow rules are now named.
6. `<body>`'s class and id were dropped, so `body.news .x` matched for paint but not for layout. The wrapper now keeps them.
7. `:is()`, `:not()` and `:has()` summed their arguments. They now count the widest one.
8. Paint was collected per element and sorted. Rules are now sorted once and each property keeps its winner, and the perf gate has a dense fixture.
9. `url()` detection stopped at a `)` inside quotes. `cssUrls` now reads it as the browser does, escapes included.

### Second round

1. A sender's `!important` scroller came back inside the full view, which exists to open it up. Sections now take the sender's layout without its `!important`, so the reflow always wins. e2e: a `max-height:40px!important` box is open in the full view.
2. `<style media="…">` lost its condition. It is now a query like `@media`, so a print-only sheet stays out of the reader.
3. Print's preview and its paper are not one width, so a width query could stack columns in the preview and not on paper. Print now leaves width queries out (`widths: false`): the desktop layout, scaled to fit.
4. `image-set()` takes a picture's address as a plain string, which the "Load content" check missed. It now reads those strings too (e2e).
5. Scoping `html body .x` took one type's weight off it, so a later `body .x` could win. `html body` and `html > body` are now the wrapper with two types' weight, and `:root` one class's weight (unit test compares specificities).

Left, as rare: a scroller that a width query turns on only after the reader is narrowed past its breakpoint stays a scroller until the mail is opened again, since the measure finds such boxes when the mail loads.

## Out of scope

- `:hover` and other interaction states.
- Web fonts (the CSP refuses them; plan 37).
- A sender's dark-mode stylesheet: the theme decides (plan 295).
