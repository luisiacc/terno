# Plan 318: quoted history always folds

- **Status:** built.
- **Request (verbatim):** "sometimes i enter an email and i see the quoted text expanded, it should always be collapsed by default, even if its the last." (with a screenshot of a reply whose "Show quoted text" is folded, the way it should always be)

## 1. What exists

The reader folds a mail's trailing history behind "Show quoted text" (`QuoteToggle`, `components/mail-body.tsx`). The toggle starts closed for every message, the newest included. Only one thing opens it on its own: a search whose words are only in the history (plan 158), and that stays.

What does show history is mail whose history `stripTrailingQuote` (`lib/quote-html.ts`) doesn't recognise. There's no toggle then, and the whole chain shows under the reply. A survey of the 388 HTML replies of the last 120 days in a copy of the owner's mailbox (structure only, no text read) found 295 folded. Of the rest, those with a real history fall into these groups:

| Shape | Seen | Why it isn't folded |
|---|---|---|
| Classic Outlook (Windows/Mac, "Microsoft Word 15"): a `border-top` divider, then a bold **From/De · Sent/Enviado · To/Para · Subject/Asunto** header, the earlier mail in plain paragraphs after it | 9 | No `#divRplyFwdMsg`/`#appendonsend` (that's Outlook on the web) and no blockquote; a blockquote deeper in its history has no attribution as its sibling |
| Outlook's "-----Original Message-----" line, then the same header in one paragraph | 2 | Same |
| A header in bare `<strong>` lines (no divider, no generator) | 1 | Same |
| A Gmail quote followed by its company's disclaimer, which the server appends to every message (so the same text is inside the quote too) | 9 | Something is said after the quote, so it reads as a reply written below it |
| A Gmail quote followed by the sender's signature (Gmail's "signature below the quoted text") | 2 | Same |
| Yahoo's `div.yahoo_quoted` (with an id/class prefix such as `ydp5446c53ayahoo_quoted`) | 2 | Its container isn't a quote selector |

The rest are kept whole on purpose: bare forwards (history is all there is), inline replies, and four messages where unrelated text follows the quote (it may be a reply written under the quote).

## 2. Design

One rule still decides, in `stripTrailingQuote`, so the reader, printing (`print.ts`) and copying a conversation as text (`thread-text.ts`) agree.

1. **Outlook's header.** The first header outside any quote: a line starting with a from-label (`From`, `De`, `Von`) followed, within the header's next pieces (80 pieces, 3,000 characters: a long Cc list runs long), by a date-label (`Sent`, `Date`, `Enviado`, `Enviado el`, `Fecha`, `Gesendet`, `Datum`, `Envoyé`) and a subject-label (`Subject`, `Asunto`, `Betreff`, `Objet`). An "Original Message" rule just above it is part of it. The fold starts at the highest element that starts with the header and holds nothing of the reply (so Outlook's divider `div` goes with it, and a header sharing a block with the reply cuts only from its own line), with a `<hr>` right before it, and runs to the end, as `#divRplyFwdMsg` does. Nothing said before the header means a bare forward: kept whole. When a Gmail/Apple quote starts before the header, that quote's rule decides (the header is in its history).
2. **Boilerplate after the quote.** Trailing text after the last quote doesn't stop the fold when it is boilerplate: its text is also inside the quote being folded (a disclaimer every message carries), or it is in a signature element (see the revisions: only marked ones, and 40 characters or more of repeated text). Only the quote goes: the boilerplate stays where it was, so nothing the sender wrote under the quote is ever hidden. Anything else after the quote keeps the mail whole, as today.
3. **Yahoo.** `[class*=yahoo_quoted]` is a quote container, as `.gmail_quote_container` is (its attribution is inside it).

`withoutTrailingQuote`'s cheap test, which spares most mail the parse, gains `yahoo_quoted` and the header labels (a from-label and a subject-label both present).

## 3. Tests

`lib/quote-html.test.ts`, one case per shape, each built from the survey's structure with made-up text: classic Outlook with its divider (en and es), "Original Message" in one paragraph, a bare `<strong>` header after the reply in the same block, an Outlook header under a Gmail quote (the Gmail rule decides), an Outlook forward with nothing above (kept whole); a disclaimer repeated after a Gmail quote (quote folded, disclaimer kept); a signature below the quote (kept, quote folded); unrelated text after a quote (kept whole); Yahoo's container. Each new case fails before the change.

## 4. Performance

Per message, once (`useMemo`), only for mail that passes the cheap test. The header search walks the leaves the function already collects. No hot-path change.

## 5. Out of scope

- The plain-text half (`lib/quote.ts`) already knows Outlook's rule and header.
- Zendesk's `zendesk_quote` with its ticket token after it, and text after a quote that isn't boilerplate: kept whole, since folding could hide what was written.
- Outlook replies written inline inside the earlier mail (coloured comments under the header): they fold like Outlook on the web's do today.

## Revisions after the Codex review

Codex read the plan and a first draft of the code (12 points). Taken:

1. **A `From:` mid-sentence isn't a header** ("I changed the **From:** field"): every label must start a line, either in another block than the piece before it or after a `<br>`. Test: that sentence keeps its mail whole.
2. **A header can't borrow its fields from a quote below it** (`From: our records, …` above an Apple quote holding `Sent:` and `Subject:`): the scan ends at a quote, and at a piece over 300 characters (prose). Test: the line stays, and the quote below still folds by its own rule.
3. **A short answer isn't boilerplate** ("Yes" under a quoted "Yes or no?"): the repeated text after the quote is 40 characters or more, all found in the quote. Signatures are only those mail programs mark (`.gmail_signature`, `.gmail_signature_prefix`, `.moz-signature`, `#Signature`), not any class holding "signature". Test: the "Yes" mail stays whole.
4. **Yahoo by id alone** (`id="…yahoo_quoted_…"`): matched by id as well as class. Test.
5. **Bounded:** the boilerplate check is skipped past 200 pieces after the quote, and reads the quote's text once.

Not taken: a label split from its colon (`<b>From</b>:`) and a header inside one `<pre>` (not seen in the survey; they stay whole, as today); an invisible preheader above a bare forward (rare, and the fold only hides history); inline answers inside classic Outlook history (the same trade as `#divRplyFwdMsg` today, see Out of scope); the plain-text half's header without a rule line, Apple Mail's attribution block holding an image, the cid budget spent on history and the search pre-check's raw-HTML cap (all from before this plan; noted for later).

**Measured on the mailbox copy afterwards** (19,315 HTML messages of the last 120 days, old rule against new): 32 more fold, none fold less, and no bulk mail is touched. Two fold earlier than before: a Yahoo reply whose container held a deeper Apple quote, and an Outlook reply with an image signature. In both, what's left is the whole reply. Of the 388 replies, 327 fold now (295 before). The rest are forwards with nothing above them, text after a quote that may be the reply, and a plain-text history inside a `<pre>`.

## Revisions after the Codex code review

Eight findings, all fixed, each with a regression test that fails without it:

1. **The reply's own `From:` line** (`From: my inbox, this is the one.` above a divider and the real header) borrowed the real header's Sent and Subject. The scan stops at the next line-start From; that one is judged on its own.
2. **A header in a table cell beside the reply** would have taken the other columns with it (`removeFrom` climbs through the cell). Kept whole.
3. **An attribution's block holding a picture** (`<img><br>On Monday, Ana wrote:`) was removed whole, picture included (reachable before this plan too). It's removed only when it holds no picture; else only the attribution's own text goes.
4. **A line ending in "wrote:" above a container that has its own attribution** (a heading over a Yahoo or Gmail container) was taken for the attribution. Not when the container's opening says "… wrote:" itself.
5. **An underscore rule inside a sentence** (`Use account <b>________</b>`) counted as Outlook's rule line. The rule must start a line.
6. **Line starts were quadratic** (every candidate rescanned the block's every `<br>`). Now only the nodes between two pieces are walked.
7. **The footer match depended on node boundaries**: a disclaimer split into lines in the quote and joined after it stayed open, and "OK" plus the disclaimer under "Is it OK?" plus the disclaimer folded the question. The pieces after the quote are compared as one run, spaces removed.
8. **The cheap pre-check missed `From&nbsp;:`**, which the DOM rule accepts (so print and copy would fold what the reader showed). It accepts `&nbsp;` before the colon.

The mailbox comparison after these: the same 32 gained, none lost; 0.02 ms more per message on average (7.0 s against 6.6 s for 19,315 messages, jsdom).
