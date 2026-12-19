# 499 · Links in text nobody typed

## Request (verbatim)

> when a link is generated inside an ai response, its not highlighted , same when its pasted sometimes along other text, we need to highlight the links still.

## What exists

Plan 39 made autolinks: a URL typed (then a space or Enter), pasted alone, or in a pasted plain text becomes a link whose href follows its text. Text that reaches the composer any other way never passed that step:

- **AI text.** `generatedTr` builds its lines with `fromPlainText`, which makes plain paragraphs. So do a prepared reply, a gap AI fills (`fillInto`), an agent's plain-text draft (`docOf`), a `mailto:` body and a hand-off line.
- **Pasted rich text.** Plan 39 left bare URLs in pasted HTML as text ("out of scope"). A browser, a chat or a document copies HTML beside the plain text, so a paragraph with a URL in it pastes unlinked, while the same words from a plain-text app link. That is the "sometimes".

## Design

- `linkedText(text, marks)` (`packages/richtext/src/autolinks.ts`): a line's text nodes, its links as autolinks (`linksIn`, plan 39's tokenizer and rules). `fromPlainText` and the plain-text paste both build lines with it, so every body made from plain text has its links. `toPlainText` still gives the same text back.
- `linkBareUrls(fragment)` (same file): the same on content that already has formatting. Each line is read as one text (a URL split by bold is one URL); existing links and fixed-width text are token edges and stay as they are. One pass per line.
- The editor's `transformPasted` runs it on pasted HTML. Not on a plain-text paste (its parser already decided, and ⇧⌘V stays plain) and not on text dragged within the editor (a move changes nothing).
- `fillInto` writes a gap's text with `linkedText`.

Unchanged: bare domains (`example.com`) don't link (plan 39), streaming text links when it's done (half a URL isn't one), and a link someone labelled is never touched.

## Tests

- Unit: `linkedText`/`fromPlainText` round trip with links; `linkBareUrls` (formatting kept, split URL, existing links, fixed-width, line breaks, nothing to do returns the same fragment); `generatedTr` (links, one undo step, a gap beside a link); `fillInto`.
- E2E (`autolink.spec.ts`): HTML pasted with a bare URL among text; ⇧⌘V still plain.

## Performance

One linear pass over what was pasted or written, once; nothing per keystroke. `autolink.perf.test.ts` gains a large pasted line.

## Out of scope

- Bare domains.
- The phone: its composer is plain text, whose links are made on sending.

## Codex review (plan and code, one round)

Nothing on slice depths, marks, undo, fill positions, gaps, snippets, kept drafts or signatures. Three corner cases, left as they are:

1. A URL whose end is in fixed-width text right against it (`https://example.com/<code>path</code>`): the live links (plan 39) carry the link over both, as they do while typing. It goes where the whole text says.
2. A gap inside a URL that was typed with nothing after it (so never linked), filled by AI: the address stays words until a space is typed after it. With a space after it, it was a link already and follows the fill.
3. A URL pasted alone loses its formatting: plan 39's paste-a-URL path, unchanged here.

## Ask's answers (second request)

> yes, link them in Ask's answers too

Plan 141 kept URLs in answers as plain text, so a phishing link quoted from mail wasn't one click away. The owner chose links, for addresses that really are in the mail the answer read:

- `quotedLinks` (`packages/backend/src/ask.ts`): when an answer is done, the web links in the mail it read that it may quote go into the turn's `checks.links`, each exactly as the mail has it.
- `linkParts(text, links)` (`@terno/client/ask-citations`, for the desktop, the pinned answer and the phone) draws words as a link only when they spell one of those exactly, whole and in the same case. So an address the model made up, or one carrying anything the mail's didn't (a code a hostile mail asked it to append), stays words, however it is written. Email addresses stay words.
- A stopped answer, one still streaming, and answers from before this have no `checks.links`, so no links.
- A click opens the browser (`openLink`; the phone's `Linking`). A quoted phishing link is as clickable as in the mail itself.

Tests: `quotedLinks` through a real question and a kept turn, `linkParts`, the answer drawn on the desktop and on the phone.

**Codex review of this part.** The first version linked every address the invented-specifics check hadn't refused. Codex found six ways past it (the refusal list is cut at 20, older answers never had `www.` checked, the check matches part of an address and ignores case, and emphasis marks and bold split an address differently when checked and when drawn) and one false refusal. Allowing only exact matches, kept with the answer, closes them all.

A second pass on the exact version found three more, fixed: an email read in part can be cut inside an address, so a link where a passage ends is looked for in the whole email first; bold around an address made the invented-specifics check warn about it; and the link is drawn in `--link`, blue on every palette (Graphite's primary is the text's own ink). Left as it is: an address with bold in the middle of it can link its first part, when that part alone is an address in the mail.
