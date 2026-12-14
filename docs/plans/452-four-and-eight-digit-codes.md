# 452 · Four- and eight-digit verification codes

## Request

> we currently have detection for 6 digit codes, lets add detection for 4 digit codes and 8 digit codes

## What exists

- `findCode(subject, body)` in `packages/core/src/codes.ts` (plans 72, 261, 394) reads six digits standing alone (together, 3+3 by one space or hyphen, or one per box) and takes the candidate closest to a word that announces a code (`CODE_WORDS`), at any distance. A subject that announces a code takes the body's only candidate. Numbers a label names (`CODE_NOT_LABELS`: "Invoice No.", "Factura Nº") or a phrase introduces (`CODE_NOT_WORDS`: "promo code") are no code.
- Plan 72 left 4- and 8-digit codes out of scope "rather than guessing".
- `namesCode(text, code)` (plan 243) builds its digit pattern from `code.slice(0, 3)` and `code.slice(3)`: six digits only.
- Every reader of a code takes it as a string: the store keeps each message's code (plan 261), the row chip (plan 72), notifications (plan 335), What matters (plan 243), People (plan 278), Today. None depends on its length.
- `code-watch.ts` (plan 304) checks `^\d{6}$`: that is Terno's own sign-in code, always six digits. It stays.

## Design (as revised after the Codex review)

Four- and eight-digit numbers are far more common in mail than six-digit ones: years ("© 2026"), times ("1730"), street and suite numbers, a card's last four, phone numbers written 4+4, amounts, ids and dates written YYYYMMDD. So six digits keep every rule they had, and the new lengths must be introduced by their word.

### Candidates

`CANDIDATE` reads, longest first (a longer number is never read as a shorter one): **eight** together, 4+4 by one space or hyphen, or one per box; **six** as before; **four** together or one per box (never 2+2). The surrounding guards are shared and unchanged.

On top, a four- or eight-digit candidate (`plainNumber`) is never:

- a year (1900–2099) for four; a date (YYYYMMDD, DDMMYYYY, MMDDYYYY) or two years ("2025 2026") for eight;
- after a currency sign or a card's mask (`$ 1250`, `₡5000`, `****4242`, `•••• 4242`);
- before a unit, a currency code or a time zone (`1250 USD`, `1440 minutes`, `5000 colones`, `1730 UTC`, `1250 %`), an id's suffix (`4829-AB`), or a snippet's `…`;
- a four-digit group of a longer number across a line break, a run of spaces or a spaced hyphen (`1234\n5678`, `4829 - 1307`), or boxed digits with one more box after them.

Any candidate, of any length, followed by a cut (`…`, `...`, as a snippet ends) is no code: its digits may not be all of it.

### Introduced by its word

A six-digit candidate counts at any distance from a word (plan 261). A four- or eight-digit one counts only right beside one (`nearGap`): after it ("Your code is 4829", "code:\n\n4829") or before it ("4829 is your code"), at most 40 characters apart with whitespace runs counted as one, and with no other number, no time or date word (`CODE_NOT_BEFORE`: "expires", "at", "until", "vence", "a las"…) and no sentence's end between them. A sentence's end is allowed only when the code follows its word alone on its line ("Your code is below.\n\n4829"). Whitespace is collapsed once per text (`flatten`, a position map), so every gap is measured in O(1) and read at most 40 characters long.

A six-digit code goes first, the subject's then the body's; then a four- or eight-digit one, in the same order. Bank mail often puts a card's last four or an amount closer to the word than the code itself ("Your code for the purchase with card 4242 is 482913").

### A subject that announces a code

It takes the body's only six-digit number, exactly as before. With none, it takes the body's only four- or eight-digit number, and only when that number stands alone on its line, so "Support: 6012 3456" or "Suite 1200" in a footer is never taken and never stops a six-digit code from being found.

### Catalog (`packages/i18n/src/code-words.ts`, en and es)

- New `CODE_NOT_LABELS_SHORT`, for four and eight digits only: a card ("card", "Visa", "ending in", "terminada en", "last four digits"), phones ("phone", "call us", "contact us", "teléfono", "llámanos"…), addresses ("suite", "apt", "piso", "oficina"…), "ID" and "PIN". With these, every label counts before four or eight digits, "your" or not ("your account 4242"), except after a verification verb ("verify your phone number: 4829"). Six digits keep plan 394's labels and rules ("verify your phone number: 482913" still gives the code).
- `CODE_NOT_LABELS` gains transaction and request ids, for every length.
- `CODE_NOT_WORDS` gains "customer code", "reference code", "código de cliente", "código de referencia" and kin. A phrase now wraps over one line break but never a blank line ("Dear Customer\n\nCode: 482913" is no customer code).
- New `CODE_NOT_BEFORE` (time and date words) and `CODE_NOT_UNITS` (quantities), `Record<LocaleId, …>` like the others, so a new language must add its own. Language-free units (currency codes, time zones, `am`, `h`, `km`…) live in `codes.ts`.

### Callers

- `namesCode` reads the said text with `CANDIDATE` and the label check instead of its own six-digit pattern, so any length works and "sign contract 4829" never names the code 4829.
- `groupCode` gives a code as people read it: four together, six 3+3, eight 4+4. The notification title uses it (`packages/core/src/attention.ts`, was 3+3 always).
- The desktop's notification check (`apps/desktop/src/attention.ts`) accepts four, six or eight ASCII digits (was six: a four-digit code's notice would have been dropped).
- `code-watch.ts` (Terno's own six-digit sign-in code) and the Pro and device code schemas stay six.

## Tests

- `packages/core/src/codes.perf.test.ts` (new perf gate): the hostile-text linearity check moved here from the unit file (a wall-clock assertion belongs in a perf gate), plus four- and eight-digit shapes near many words, with an empty subject so the body is read.
- `packages/core/src/codes.test.ts`, "four and eight digits (plan 452)": positives in English and Spanish, together, split, per box, in the subject, alone on a line under a subject; the 40-character reach (38 in, 40 out, 5 000 newlines count as one); years, dates, times; amounts, quantities, card endings and masks, phones, customer codes, ids, suites, card numbers, wrapped groups, 2+2, 5 digits; no number, time word or sentence end between; six digits never displaced and footers never taken; truncated snippets; `namesCode` and `groupCode`. The hostile-text test gains three four-digit shapes.
- `packages/core/src/attention.test.ts`: the title for four and eight digits.
- `apps/desktop/src/attention.test.ts`: `parseCode` takes four and eight digits; a four- and an eight-digit notice shows grouped and Copy copies the digits.

## Perf

Still one regex pass over at most 20 kB, once per message when its text arrives. The position map is built only when a text has both a word and a four- or eight-digit candidate.

## Out of scope

Alphanumeric codes, 5- and 7-digit codes, recomputing codes already stored for old mail (a code is offered for two hours only).

## Revisions after the Codex review

The plan review made twelve points; all are in the design above:

1. The desktop dropped any notice whose code wasn't six digits: it takes four and eight.
2. The notification title split every code 3+3: `groupCode`.
3. A closer four-digit time could displace a six-digit code ("expires at 1700 UTC. Enter 482913"): four and eight now need their word right beside them, with no time word, number or sentence end between.
4. The subject's rule took a footer's phone or suite: four and eight only alone on their line, and only as the body's only such number.
5. Dates, year ranges and clock times: `DATE8`, two years, `CODE_NOT_BEFORE`, time zones.
6. Amounts with a space, other currencies, suffixes and spaced percentages: `MONEY_OR_MASK_BEFORE`, `UNIT_AFTER`.
7. Card endings and masks: labels and the mask characters.
8. Customer codes, ids, suites and suffixes: catalog entries and `UNIT_AFTER`'s id suffix.
9. Groups across a line break or double space: `GROUP_BEFORE` and `GROUP_AFTER`; a numbered step after a code still leaves it.
10. The reach is measured on a whitespace-collapsed map built once: linear, tested on hostile text.
11. `namesCode` shares the candidate and label rules.
12. Snippets cut inside a number (`…`) give nothing; callers reading snippets get the same strict rules.

## What the Codex code review changed

Round 1 (12 points):

1. "Verify your phone number: 482913" and "code for Apple ID: 482913" lost their code to the new labels: those labels moved to `CODE_NOT_LABELS_SHORT`, four and eight digits only.
2–4. A card's last four ("Visa XXXX 4242", "card 4242"), a currency code before an amount ("USD 1250") and "your account 4242" beat a six-digit code: six digits now go first, and four and eight digits get the `x` mask, currency codes before them and every label "your" or not.
5. "Reference code: 8912" beat the code: "reference code" and "código de referencia" are phrases that announce nothing.
6. The subject's rule took "expires at\n1730" and "Contact support:\n6012 3456": a lone number needs no time word just before it, and contact labels count.
7. Cut snippets ("4829-…", "4829 …", "482913…") gave partial codes: `CUT_AFTER`, for every length.
8. "4829\n    1307" and boxes followed by one more box gave four digits: any whitespace run, and `BOX_AFTER`.
9. "**4829**" read as a mask: emphasis on both sides is not one.
10. `namesCode` took amounts and ids: it now applies the same rules (`standing`).
11. The date tests passed without `DATE8`: each date shape is tested bare.
12. The hostile-text tests missed their paths and timed in a unit test: a perf gate with an empty subject and asserted results.

Round 2 (6 points): a mask with a hyphen ("****-4242") in the subject beat the body's six digits (masks take separators; six digits now go first across subject and body); "Dear Customer\n\nCode: …" read as a customer code (phrases never cross a blank line); a transaction id's six digits beat an announced four-digit code (transaction and request id labels); "verify your phone number: 4829" (a verification verb keeps it); "Call us:\n6012 3456" under a code subject (contact phrases); "4829 - 1307" (spaced hyphens). Each has a test. Two rounds, then stopped (the review-round cap).

Known misses, kept on purpose: four-digit codes that look like a year (1900–2099), eight-digit ones that read as a date, four or eight digits separated from their word by a time word, a number or a sentence's end ("Your code (valid for 10 minutes): 4829"), and a subject's four-digit code when the body carries an announced six-digit number.
