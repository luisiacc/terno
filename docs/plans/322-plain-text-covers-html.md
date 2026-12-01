# Plan 322: a message's text is what the reader shows when the plain version leaves things out

## Request (verbatim)

> check out this, its my local isntallation [screenshot: What matters says "Cal.com confirms the IUS PRO demo with
> Roberto is scheduled, but the email does not show its date or time." while the reader shows "jueves, 3 de diciembre
> de 2026 6:00p.m. - 6:40p.m. (America/Costa_Rica)"], the 'what matters' say it didn't have date and time, but there
> was a clear date and time in the email,lets see why it said that and fix it

After the diagnosis below, the owner approved the proposed fix: "yes go ahead".

## What exists

- `parseRaw` (`packages/mail/src/mime.ts`) stores `email.text ?? htmlToText(email.html)`: when a message has a
  plain-text alternative, that is the message's text, whatever the HTML shows (plan 36 kept this "plaintext
  precedence"). Every reader of the text uses it: summaries, What matters, follow-ups, Ask, search, filters, the
  agents (MCP), snippets.
- The reader shows the HTML.
- Cal.com's booking mail has a plain alternative without the "Cuándo" row: the stored text goes Qué → Zona horaria →
  Quién → Dónde. The AI said, correctly for what it read, that the mail has no date. Search for "diciembre" misses it
  too.
- Measured on a read-only copy of the owner's mailbox (stays local), the 3,000 newest messages with both versions, by
  the share of the HTML's visible words that the plain version doesn't contain:
  - 692 identical, 1,659 none missing;
  - 450 under 5% (image labels, footer bits);
  - 199 at 5% or more: receipts, invoices, LinkedIn, GitHub, Sentry, OpenAI, Cal.com (11%, exactly its date).
- `htmlToText` (`visible-mail-text.ts`) returns the visible text as one line: every block boundary becomes a space.
  The summary's quote stripping (`withoutQuotes`, `packages/core/src/text.ts`) works on lines (`>` marks,
  attributions), so one flat line can't stand in for a plain part.
- Multipart mail is parsed in the incoming worker on desktop (plan 33: only single literal text/plain or text/html
  bodies parse inline), so `parseRaw` work for a message with both versions is off the backend's event loop.

## Design

(As first proposed; see the revisions at the end for what was built.)

1. **Lines.** `htmlToText(html, { lines: true })` keeps the same visibility rules and returns one line per block
   (`p`, `div`, `td`, `br`, …): spaces collapse inside a line, empty lines go, and a line inside `blockquote` starts
   with `> ` per level, the way a plain part quotes. The default stays the flat line plan 36 tests and the HTML-only
   fallback uses (unchanged here: its search and filter suites cover that shape).
   In the walker a separator fragment gains `line` (a block boundary passed through it) and `quote` (the depth of
   what follows); merging keeps the existing kind rules (gap over break), so the flat output and atomic trimming are
   byte-identical.
2. **Choice.** A new `messageText(plain, html)` beside `htmlToText`:
   - no plain → today's fallback (`htmlToText(html)`), no HTML → the plain part;
   - both → the HTML's visible text in lines, and its words (NFKC, lower case, letter and number runs) checked
     against the plain part's word set. When the plain part lacks at least `MISSING_SHARE` (5%) of the visible
     words, and at least `MISSING_MIN` (3) of them, the message's text is the HTML's lines; otherwise the plain part,
     exactly as sent (its line breaks, quotes and signature are often better than a conversion).
   - The minimum keeps tiny alternatives ("Author plain" / "HTML representation") on the plain part.
   `parseRaw` calls it in place of the `??` expression. The worker, inline parsing, Gmail, IMAP, Graph, mbox import
   and the demo all go through `parseRaw`, so every path gets the same text.
3. **Existing mail is not rewritten** in this plan (see Out of scope).

## Tests

- `visible-mail-text.test.ts`: lines mode gives a line per block and table cell, joins inline runs on one line,
  quotes `blockquote` levels with `> `, still drops hidden content; the default output for the existing review
  cases is unchanged (they keep running through `parseRaw`'s flat fallback).
- `mime.test.ts`: a Cal.com-shaped alternative (plain without the date row) gives text with the date, in lines; a
  plain part that covers its HTML is kept byte for byte; a plain part with fewer than 3 missing words stays; a
  quoted HTML reply chosen over a lacking plain part loses its quote to `withoutQuotes`.
- The existing MIME tree, precedence and visible-text suites stay green unchanged.

## Performance

- Extra work only for messages with both versions: one parse5 pass over the HTML and two word scans, in the incoming
  worker on desktop. The 3,000-message measurement above ran this conversion on every message; it ran in seconds.
- `incoming-processing-worker`, `incoming-worker.large`, `visible-mail-text.perf` and `incoming-inline.perf` gates
  are run.
- No schema change, no migration, nothing idle.

## Out of scope

- **Rewriting stored mail.** Mail already in a mailbox keeps the text it was stored with. Re-deriving it needs a
  store operation that replaces a body's text without re-running filters or categorizing (today's `setBody` does
  both) in both engines, for both body forms (columns and captured parts with prepared tokens), a background driver
  with the HTML work off the event loop, and re-running What matters' extraction for the threads it changes. The
  owner has no users yet (no legacy mailboxes to carry); this is offered as its own plan if wanted.
- The HTML-only fallback's flat shape (plan 36) stays.
- Showing the plain version anywhere.

## Revisions after the Codex review

Codex (read-only, 11 points) against the plan and code. What changed:

1. **Existing mail** (its 1): stays out of scope, now said plainly: this fixes mail that arrives after the update.
   The booking in the screenshot keeps its old text and card.
2. **Assembled representations** (2): kept whole-message. PostalMime hands `parseRaw` one assembled text and one
   assembled HTML, and the reader shows that HTML; comparing per MIME group needs its private tree (plan 36 refused
   that). The wide-alternatives fixture now gives its HTML the plain parts' words, so it still checks assembly.
3. **Same words, swapped values** (3): not handled; a plain part that relabels values with the same words is
   contrived next to the measured case (a whole row left out).
4. **Thresholds** (4): the 5% share is gone (a missing row in a long template stayed hidden). Re-measured on the
   5,000 newest messages with both versions and the search tokenizer: at ≥ 3, ≥ 2 and ≥ 1 missing words, 542, 673
   and 1,241 switch, and none of the 215 replies between people (not bulk, no list, In-Reply-To) is missing even
   one word. The rule is 3 missing words; 1–2 is mostly a logo's or a button's label.
5. **Quoted history in the comparison** (5): measured above, no person-to-person reply switches; not split.
6. **`blockquote` as the only quote mark** (6): kept; it is what the summary's and snippet's line rules need, and the
   reader's own quote detection is DOM code in `apps/web`. A standalone quotation in chosen HTML is marked `> ` and
   so is left out of an older message's summary reading and the snippet; the newest message is read whole.
7. **Quote scope on separators** (7): moved onto text. A line is `> ` only when all its text is inside a blockquote,
   so atomic trimming can't leave a quote mark on the sender's words. One `> ` whatever the depth (bounded output,
   all the line rules need). Tested with Codex's inline-block case.
8. **Plain-only content** (8): kept as a trade. When the HTML wins, link targets the plain part wrote out (tracking
   URLs, "reschedule" links) are not in the text, as plan 36 decided for HTML-only mail; the reader has the links,
   and the AI's reading budget isn't spent on URLs.
9. **Tokenizer** (9): `iterateBodyTokens` from `@terno/core`, the one search and filters fold with (accents, marks).
10. **Memory** (10): HTML over `COMPARED_HTML_MAX` (1 Mi units, 256 Ki after the code review) isn't parsed for the comparison; the plain part
    stands. Output is bounded by the input (one `> `).
11. **Product-path tests** (11): the stored text is `parseRaw`'s output on every path (worker, inline, Gmail, IMAP,
    Graph); search, filters and AI reading of stored text are tested where they live. `incoming-exact-body.int`
    (worker, parts, SQLite, filter, search) runs with this change; its fixture's HTML now shows its plain part's
    words, so its exact-plain-text assertion still holds.

## Revisions after the Codex code review

Five findings; four fixed, each with a test.

1. **A huge plain part could exhaust the worker's heap** (P1): the comparison held every distinct plain word. It now
   holds the HTML's words only (bounded by `COMPARED_HTML_MAX`) and crosses them off while reading the plain part,
   stopping as soon as fewer than 3 can remain. Not unit-tested (an 11-million-word part is the case); the bound is
   structural.
2. **Deep nesting is quadratic in the parser** (P2): 12,000 nested `div`s in 132 Ki units took 615 ms, and the old
   1 Mi bound allowed ~95,000 levels (tens of seconds, past the worker's 30 s job deadline). The bound is now 256 Ki
   units, and `message-text.perf.test.ts` holds the deepest HTML at the bound under 6 s (measured 2.5 s with the
   machine at load 10).
3. **Whitespace could unmark a quote** (P2): an em space outside the blockquote counted as the sender's text but was
   trimmed away, so the quote lost its `> ` and `withoutQuotes` stopped at the attribution, dropping the reply under
   it. Provenance now uses the whitespace `trim` drops. The test fails without the fix.
4. **A literal `>` starting an authored line reads as a quote** (P2): declined. It is the plain-text convention every
   plain part already lives by (a sender's `> 100 units` line in a plain part is read the same way); carrying quote
   provenance to every reader of stored text is a separate refactor.
5. **The worker-to-store fixture bypassed the choice** (P3): its HTML is over the bound, so the edit to it is
   reverted, and `incoming-exact-body.int.test.ts` gains a booking through the Gmail provider and the incoming
   worker: the stored text has the date in lines, the HTML is untouched, a body filter on the date stars it and a
   search for it finds it.

## Revisions after the Astra review

GPT-6.2 Astra (high effort, read-only) reviewed the three landed commits: four findings, all fixed, each test failing
without its fix. It found no change to the flat output and no break in cross-line phrase matching in SQLite or
IndexedDB.

1. **The plain part was folded whole before the comparison could stop** (P2): `iterateBodyTokens` folds its whole
   argument first, so a 5-million-unit plain part settled by its first words cost ~100 ms and ~87 MiB. `plainTokens`
   folds 64 Ki units at a time, cut at ASCII whitespace (no word, fold or recomposition crosses it), and the choice
   stops reading once it's settled. A unit test holds it to the same words as folding whole, at segment sizes down to
   1; the perf gate holds the settled case under 25 ms (91 ms before).
2. **A `<pre>` reply lost its answer** (P2): `<pre>&gt; Old date?\nConfirmed…</pre>` became one `> …` line, and
   `withoutQuotes` dropped it all. Text inside `<pre>` keeps its line breaks as lines.
3. **An Apple Mail forward lost what it forwarded** (P2): under "Begin forwarded message:", the `blockquote` it
   introduces is the forward, and the reader keeps it as such (`quote-html.ts`). Its lines are no longer marked `> `,
   the way a plain part's forward stays (`withoutQuotes`: "a forward stays"). The introduction's wording
   (`FORWARDED`) moved to `@terno/core`, shared by the reader and the text.
4. **The worker test left its `fetch` spy installed** (P3): restored in its `finally`.
