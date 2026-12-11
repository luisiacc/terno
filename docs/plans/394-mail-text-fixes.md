# Plan 394: five fixes to how mail text is read and shown

- **Status:** building.

## The request (verbatim)

> fix them all

The bugs, from our own audit of how Terno reads and shows mail text:

1. **Links in plain-text mail.** Only `http(s)://` URLs link, and a sentence's last `.`, `,`, `;`, `:`, `!` or `?` becomes part of the link. `www.` addresses and bare email addresses aren't linked at all (a click on an address should start a Terno draft, as a `mailto:` link's does since plans 284 and 311). URLs written as text inside HTML mail aren't linked either.
2. **Verification-code false positives.** Since plan 261 the six-digit number closest to a code word wins at any distance, so a mail that says "promo code" or "postal code", or whose footer says "Código …" near an invoice or registry number, shows a code chip for a number that isn't one.
3. **List previews show markup.** A newsletter's plain part carries `[text](https://…)` links, `<https://…>` URLs, stray tags and entities, and `#` heading lines, and the row's preview shows them as written.
4. **Answers written inside quoted history get folded away.** A reply whose sender answered inline, inside the earlier mail under its From / Sent / Subject header (often in colour), folds with that history, so the answers are hidden behind "Show quoted text". Plan 318 left this out; the owner wants it fixed.
5. **Quoted history from more mail programs.** Attribution lines are known only in English, Spanish, French and German, and the From / Sent / Subject header only in those four; Italian, Portuguese and Dutch mail, and the `---- On … wrote ----` form, keep their history unfolded. The code finder's own history rule knows only English and Spanish.

## What exists

- **Plain-text links** (`components/mail-body.tsx`, `TextBody`): `text.split(URL_RE)` with `URL_RE = /(https?:\/\/[^\s<>"')]+)/g`; odd pieces render as `<a>` whose click is `openLink`. `TextBody` gets no account, so it couldn't start a draft. Plan 284's line "Bare addresses in text aren't linked" and plan 311's out-of-scope note record that.
- **The composer's tokenizer** (`packages/richtext/src/links.ts`, plan 39): `linksIn(line)` finds `http(s)://`, `www.` (as `https://`), `mailto:` and bare addresses (as `mailto:`), trims trailing `.,;:!?…`, keeps a closing bracket only when it closes one opened inside, linear on hostile text, with its own unit and perf tests. Exactly what the reader needs.
- **A click on an address** (plan 311, `lib/write-to.ts`): `writeTo(link, accountId)` opens a new draft to it; the HTML frame's click and the menu use it. Which links are an address: `menuLink(href)` (`lib/menu-link.ts`).
- **HTML mail preparation** (`lib/mail-prepare.ts`, plan 360): one parsed DOM per mail, sanitized, styled, design-checked, remote-checked and quote-folded, cached in a bounded LRU by the HTML.
- **Codes** (`packages/core/src/codes.ts`, plans 72, 243, 261): `WORDS` from `CODE_WORDS` (`packages/i18n/src/code-words.ts`), `CANDIDATE` six digits standing alone, `closest()` takes the candidate nearest any word at any distance. `QUOTE_HEADER` ends the text read at English or Spanish history.
- **Snippets**: `makeSnippet` is written twice (`packages/db/src/ingest.ts`, `packages/idb/src/mail.ts`), and a third time as `prepareBodySnippet` (`packages/store/src/body-parts.ts`), which streams a large captured body; a fourth copy is the test reference (`packages/db/src/test/reference-ingest.ts`). All three: unquoted lines, whitespace collapsed, cut at 200 with "…". The text is `messageText` (`packages/mail/src/visible-mail-text.ts`), which prefers the plain part.
- **Quoted history**: `stripTrailingQuote` (`lib/quote-html.ts`) folds from the reply marker (`#appendonsend`, `#divRplyFwdMsg`) or the From / Sent / Subject header to the end (plan 318); `splitTextQuote` (`lib/quote.ts`) folds plain text from the "Original Message" rule, or a trailing `>` block under its attribution, and keeps a mail whole when quotes sit above its last words. The reader, printing (`print.ts`), copying as text (`thread-text.ts`) and the search's first-match look (`reader-marks.ts`) all use these two.

## Design

### 1. Links in mail text

- **Plain text.** `TextBody` splits each body with `linksIn` (one shared helper, `lib/text-links.ts`: `linkPieces(text)` gives alternating text and link pieces with each link's href, linear). The link's text is what the mail says; its href is the tokenizer's (`www.` → `https://`, an address → `mailto:`). A click on an address calls `writeTo(link, accountId)` (the reader passes the message's account, the held message its own); any other link goes to `openLink` as now. Middle click on an address is the same draft, as in the frame. `data-context-menu` stays `ownsLinkMenu(menuLink(href))`, so ⇧F10 and right-click give an address's items there too.
- **HTML mail.** Text written as a URL or an address inside HTML mail is linked in the prepare pass, after sanitizing: a walk over text nodes only, skipping anything inside `a`, `style`, `script`, `title`, `textarea`, `button`, `select` and `option` (`pre` and `code` are linked: a URL there is still a URL). A text node is looked at only when it holds `://`, `www.` or `@` (one `indexOf` each), so most nodes cost a scan of their characters. Each link found becomes `<a href>` around the same text; the frame's existing click, middle click and menu then treat it as any link (an address starts a draft). Nothing else is created: the href is the tokenizer's, which only makes `http(s)` and `mailto:`. The prepared result is cached as before, so it runs once per mail.
- **Plan 284's line** ("Bare addresses in text aren't linked") and plan 311's out of scope are superseded: plan 284 gets a note pointing here.

### 2. Verification codes: words that don't mean a one-time code

Plan 261's rule stays: a word that announces a code and a six-digit number are enough, at any distance (the owner asked for exactly that; the long-distance test stays). What changes is which words announce one and which numbers can be one:

- **Phrases that aren't a one-time code.** `CODE_NOT_WORDS` beside `CODE_WORDS` in `code-words.ts`, per language (the Record keeps a new language honest): promo, promotional, discount, coupon, voucher, gift card, gift, referral, postal, zip, area, country, tracking, product, item, SKU, tax, bank, SWIFT, IBAN, sort, QR, bar, source, dress, error, status, conduct, ethics in English ("promo code", "code of conduct" …); the same in Spanish ("código promocional", "código de descuento", "código postal", "código de área", "código de país", "código de seguimiento", "código de producto", "código de barras", "código SWIFT", "código de conducta", "código ético" …). A code word inside such a phrase announces nothing (`announcing(text)`: the word spans minus those inside a phrase span, one pass each).
- **Numbers with a label.** A candidate right after a label that names some other number is not a code: invoice, order, account, reference, ref, registry, registration, ISO, case, ticket, policy, customer, member, contract, tax ID in English; factura, pedido, orden, cuenta, referencia, ref, registro, expediente, póliza, contrato, cliente, CIF, NIF, NIT, RUT, RUC, DNI in Spanish; with an optional "no.", "nº", "number", "número" and punctuation between (`CODE_NOT_LABELS`). Such a number is not a candidate at all (so it doesn't block a subject's one-candidate rule either).
- **No distance limit.** Considered and not taken: plan 261 removed it on the owner's word, and the two rules above remove the cases found.
- `namesCode` (plan 243) uses the same filtered words, so "promo code" in an item doesn't count as naming a code.

### 3. Clean list previews, one function

- **One snippet function**, `packages/store/src/snippet.ts`: `makeSnippet(text)` (sync) and `prepareBodySnippet(text, yieldTo, parts)` (streamed, for a captured body) share one line consumer (`SnippetLines`): each unquoted line is cleaned, empty ones are skipped, and the result is collapsed and cut at 200 with "…", reading no further than needed. `@terno/db` and `@terno/idb` import `makeSnippet` from `@terno/store` (both already depend on it); their copies go. The test reference copy imports it too.
- **Cleaning a line** (`cleanSnippetLine`, pure, linear): `<https://…>` and bare `http(s)://…`, `www.…` and `mailto:` URLs go; `[text](url)` and `![alt](url)` keep their text (the URL inside goes first, then `[text]()` becomes `text`); empty `()`, `[]`, `<>` left behind go; leftover tags (`<b>`, `</td>`, `<br/>`: a `<` followed by a tag name, never `<ana@x.com>` or `a < b`) go; entities are decoded (numeric, and the common named ones: `&amp;`, `&nbsp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;`, quotes and dashes, `&hellip;`, `&copy;`, `&reg;`, `&trade;`; zero-width ones to nothing), any other named entity goes; a heading's `#` markers go and a line of only `#`s is dropped. A line is cleaned up to 8,192 characters (one long line is not read whole for a 200-character preview).
- **Existing rows:** not recomputed. New mail and newly arrived bodies get clean previews; there are no users yet (owner, 2026-11-23), so a background slice for old rows isn't worth its code.

### 4. Answers inside quoted history

The history is compared with the earlier mail it quotes, when the conversation holds it.

- **Which earlier mail:** the message the reply names last in its References (its In-Reply-To), if the conversation has it, else the newest earlier message (`repliedTo(messages, m)`, `lib/quoted-original.ts`). Its text is its plain body, or its HTML's text, read once and only when needed (cached per message).
- **The check** (`answersInside(historyLines, original)`, `lib/quote.ts`): the history's lines are normalized (letters and digits, lower case, URLs out) and each is looked for in the original's normalized text as a run of whole words. Header lines (From, Sent, To, Cc, Subject, Date in every language we know) are skipped. If at least half of the history's words are found (it is that mail), and some line of three words or more, or 15 letters or more, isn't (something was written into it), the history holds answers: the mail is kept whole, as an inline reply in `>` quotes already is. Partial folding (up to the first answer) isn't done: the question each answer replies to is the history just above it.
- **Where:** only for the reply-marker and From / Sent / Subject folds in HTML and the "Original Message" rule fold in plain text (a `>`-quoted inline reply is already kept whole: `splitTextQuote` keeps a mail whole when quotes sit above its last words). `stripTrailingQuote(root, keep?)` and `splitTextQuote(text, keep?)` take an optional `keep(historyLines) => boolean`; when it says keep, nothing folds. `prepareMailHtml` records the history's lines (cached with the mail) instead of deciding, so the cache stays keyed by the HTML; `HtmlBody` takes an optional `original` and drops the fold when `answersInside` says so. The reader, printing, copying as text and the search's first-match look pass the same original, so all four agree.
- **No original held** (the conversation starts with this reply, or the earlier mail is elsewhere): the history folds as before. The colour of inserted text was considered as a second signal and not taken: signatures and designed mail inside history are coloured too, so it would unfold far more ordinary history than it saves (Decisions for the owner).
- Plan 318's rule stands for ordinary history: folded by default, only ⌘F opens it.

### 5. Quoted history from more mail programs

- **Attribution lines** (`ATTRIBUTION` in `lib/quote.ts`, used by the HTML half): `ha scritto:` (Italian), `escreveu:` (Portuguese), `schreef … :` and `schrieb … :` (Dutch and German put the verb before the name), and the `---- On … wrote ----` form. The wrapped first line's openers gain `il`, `em`, `op`.
- **From / Sent / Subject labels** (`quote-html.ts`, `quote.ts`): `Da` / `Inviato` / `Oggetto` and `Data`, `De` / `Enviada` / `Assunto`, `Van` / `Verzonden` / `Onderwerp` and `Datum`; the rule lines "Messaggio originale", "Mensagem original", "Oorspronkelijk bericht" and their forwarded forms; `mayHaveQuote`'s cheap check knows the new labels.
- **The code finder's history** (`QUOTE_HEADER`, `codes.ts`): the same attribution words and header labels, in every language above.

## Tests

- `lib/text-links.test.ts`: pieces for `www.`, addresses, trailing punctuation and brackets, a URL inside a word. `text-body-links.test.tsx`: a plain-text mail's `www.` link, its address (click → `writeTo` with the account), its trailing period outside. `mail-prepare.test.ts` (or `linkify-html.test.ts`): text URLs and addresses inside HTML become links; text inside `<a>`, `<style>`, `<title>`, `<textarea>` doesn't; a node without `://`, `www.` or `@` is untouched. e2e `link-menu.spec.ts`: a click on an address in a plain-text mail opens a draft to it from its account (the flow plan 311 tests in HTML).
- `codes.test.ts`: every case of plans 72, 243 and 261 still passes; new negatives: "promo code SAVE20 … invoice 482913", "postal code 110001", "código postal 110001", a footer "Código de conducta … Registro 482913", "Invoice No. 482913", "Order number: 482913", "Factura Nº 482913", "NIF 482913"; a positive with a promo code and a real code in one mail.
- `packages/store/src/snippet.test.ts` (moved from `db`): the old randomized definition test (markup-free text is unchanged), plus markdown links, `<url>`, bare URLs, tags, entities, `#` lines; `prepareBodySnippet` equals `makeSnippet` on the same text, in parts too.
- `quote-html.test.ts` / `quote.test.ts`: an inline-answered reply under the header and under the reply marker is kept whole when the original is given, folds when it isn't, and an ordinary reply with its original folds; plain text the same under the rule; Italian, Portuguese, Dutch and the dashed attribution fold; Italian, Portuguese and Dutch headers fold.
- `codes.test.ts`: history in Italian, Portuguese, Dutch, French and German ends the text read.

## Perf

- Plain text: `linksIn` is linear (its own hostile-text tests). HTML: one text-node walk per mail, once (cached), each node checked with `indexOf` before the tokenizer. The text-node walk is the cost to watch: `pnpm test:ui-perf` (the reader) and `load.perf.test.ts`.
- Snippets: the cleaning runs on the lines the preview needs (each capped at 8,192 characters). The ingest gates (`pnpm test:perf`: `incoming-inline`, `import`, `load`) are the ones to run.
- Codes: two more spans lists, each one pass; the existing hostile-text test stays.
- Inline answers: only for mail that has a header fold, and the original's text is read only then.

## Out of scope

- Recomputing stored previews of old mail (no users yet).
- Partial folding of a history that holds answers.
- Codes other than six digits; a distance limit (plan 261).

## Decisions for the owner

- Inline answers are found only by comparing with the earlier mail we hold. Without it, the history folds as before (a coloured-text signal would unfold most designed or signed history).
- A history that holds answers is shown whole, not folded up to the first answer.
- Old previews stay as stored.

## Revisions after the Codex review

Codex read the plan against the code (12 points). Taken:

1. **The quoted mail.** Both stores put In-Reply-To first in `references` (then dedupe), so the last reference can be the wrong parent. `repliedTo` reads `references[0]`. Test.
2. **Short answers.** "Yes." fails a three-word rule. An unmatched line between two of the original's lines counts at any length. Tests in both header paths and plain text.
3. **Printing one message** resolves the quoted mail from the whole conversation before it narrows to "this message" (`print-sheet.tsx`).
5. **Bounded comparison.** The original is indexed once (its words, pairs and triples in sets, the last one cached), so each history line is a lookup per word, never a scan of the original; the original read is capped at 200,000 characters, the history at 100,000 characters and 2,000 lines; the history's lines count toward the prepare cache's budget.
6. **A `%` in a bare address** is a character: its `mailto:` writes it as `%25`. Test (`mailtoLink` reads the address back whole).
7. **A URL an element carries on** (`https://x/<b>reset</b>`) isn't linked in HTML mail: a link at a text node's edge whose neighbouring text, on the same line, would carry it on (a letter, digit or URL character) is left as text; a period after it is fine. Test.
8. **The find bar across a link's edge.** Plain-text marking now finds matches over the joined pieces (the reply and its history apart) and splits a match over the pieces it spans: a mark per piece in one group, the first counting, as HTML mail's (plan 317). Test.
9. **A line of 8,192 spaces then "Hello"** previews as "Hello": a line is read from its first non-space, and the search for it stops at the line's end. Test.
10. **The frozen ingest reference** (`packages/db/src/test/reference-ingest.ts`, which the ingest perf gate compares against) keeps its own copy, untouched.
11. **"Promo code: 482913 … your verification code … 654321"**: a number right after a phrase that names something else is no candidate either. Test.
12. **A wrapped attribution in the code finder**: its history rule now crosses one line break, as the reader's does. Tests for the Dutch and English wraps.

Not changed:

4. The search's first-match look checks `mayHaveQuote` on raw HTML where the reader checks it on sanitized HTML, and copying as text drops hidden elements first. Both are older than this plan (plan 318's search half); the quoted mail is now passed in all four places.

Decided while building:

- The answer check skips the history's own header (up to its subject line, near the top) and every label or rule line in it, and strips links, `[cid:…]` placeholders and bracketed addresses before comparing, so a wrapped To line or a link rewritten by a server doesn't read as an answer.
- A security banner some servers insert at the top of quoted mail reads as an answer when the mail we hold doesn't carry it: that history is shown whole. Rare, and it errs toward showing.
- Codes: a label right after "your", "my", "the", "tu", "su"… doesn't count ("verify your account: 482913" introduces a code).
- Attribution lines in HTML are read as their whole line (back to the block's start or a `<br>`), so "… schreef Ana <ana@x>:" with the address as a link folds.

## What the Codex code review changed

Two rounds (the owner's cap). Every finding came with a regression test that fails without its fix.

**Round 1** (12 findings, all fixed):

- Codes: a label with its number sign (`your invoice number: 482913`) never introduces a code, even after "your"; a code word or phrase wrapped onto the next line (`postal\ncode`) is still read; the code finder's history header knows Date, Fecha, Datum and Data, as the reader's does.
- Previews: a Markdown link's target may hold one balanced pair (`a_(b)`), and a broken one fails at once instead of rescanning a run of spaces; a line that fills its 8,192 characters counts at once, so a preview it completes doesn't wait for the line's end.
- Links: an address starting with `_` links whole (the tokenizer read it as emphasis), in plain text and HTML; in HTML mail a URL that punctuation and another element's text carry on isn't linked short, and one ending its block links; parts that don't spell the text read mark nothing.
- Inline answers: the quoted mail is the newest earlier one a reply's references name (References alone lists them oldest first), indexed once per conversation; a line of one or two words is the original's only as one of its lines or as the end of the line above, so "Yes." between two questions is an answer even when "yes" is elsewhere; the history's lines end at a block's end as well as its start; an attribution's fold leaves a picture on its line; a `[cid:` run with no end is read at once, and the history is read to 100,000 characters.

**Round 2** (8 findings, all fixed):

- A plain-text body is linked as written. Round 1 normalized it to NFC first, which was slow on a hostile run of combining marks and sent a link somewhere its text didn't say. A body whose search matcher reads a different length now goes unmarked (the guard from round 1) rather than mis-marked.
- In HTML mail, the punctuation a URL's own text ends in counts together with the next element's text (`https://example.com.` then `au`).
- Inline answers: an answer on its question's line (`Can you deploy? Yes.`) keeps the history, because the question's three-word runs count as the original's; a parent dated after its reply by a sender's clock is still the one it quotes; an address bracket with no end (`<@@@…`) is read at once.
- Codes: a history header reads with no space after its colons (`Date:Monday`); a number sign alone (`Your invoice # 482913`) marks a label.
- Previews: a Markdown link with a bracketed target (`[Docs](<https://…>)`) or a target padded with spaces keeps its words (the bracketed-URL rule had run first and eaten the target).

## Astra review

**Medium.** An invoice, order or postal number on the line below its label could appear as a verification code or prevent the real code from appearing. The existing 48-character label check now treats a line break and its indentation as a space. The regression in `codes.test.ts` covers a wrapped invoice number and a real code alongside a wrapped order or postal number in both languages.
