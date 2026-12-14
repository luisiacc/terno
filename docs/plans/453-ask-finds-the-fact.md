# Plan 453: Ask finds the fact inside each email

## The request

> i mean but i think this exposes possible issue as well, what happens when there are a lot of emails and the content is after 600 characters, we need something way smarter than this like a way to get the actual content better.
>
> form a council with neon, fable and astra to get a way to do this smartly so the grand majority of cases is handled and fetched accurately

## What exists

Plan 369's "all" reach reads up to 600 matched emails in about 120k tokens. `readPassages` (`packages/store/src/ask.ts`) cuts each one to a passage: its head, plus a window around the first search word `locate` finds. `readUntilFound` stops reading once that word and its window are in. With "best" the head is 400 characters and the window 2,000; with "all" the head is 600 and the window 600 to 2,000, as the budget share allows (f751376c6 and 4eb8c7d2f, written up at the end of plan 369).

That fixed the Temu case only because eight emails matched. The failure stays wherever many emails match and the fact sits away from the first search word:
- **The word that found the email isn't the fact's word.** "Temu" (the sender, at character 72) anchored the window; the code sat at 1,234 beside "seguimiento".
- **Search words aren't the mail's words.** The planner searched "tracking"; the Spanish body never says it.
- **The first hit isn't the best.** A word in a greeting or a footer wins over the same word beside the fact.
- **Templated mail spends the budget on the template.** 300 notices are about 2,600 characters each, mostly the same footer, so the prompt holds about 320 of them at 1,200 each, and each passage is mostly boilerplate.

## The council (Neon: Gemini 4 Neon, Fable: Claude Fable 5.2, Astra: GPT-6.3 Astra)

**They agree on the core:**
1. **Selection stays local.** None would add a model pass to pull facts out of each email: at 600 emails that is hundreds of thousands of tokens and seconds of fan-out for what selection mostly fixes. It would also break the single-source checks (`askSpecifics`, `askOperandsMissing`). There's no new provider, no new mail disclosure, no index and no migration.
2. **The planner says what fact is wanted, apart from what found the email.** The plan gains a field, such as `find: { words, kind }`. `words` holds up to 12 short literal cues for the fact as mail writes it, in the languages the mail may be in ("tracking number", "número de seguimiento", "guía", "rastreo"), never the sender or a search constraint. `kind` is `code`, `amount`, `date`, `address` or `text`. It never narrows the search. A missing or malformed value falls back to the search words. Never a model-written regex.
3. **Score the whole body, not the first hit.** Every line (or sentence, at most about 240 characters) is scored:
   - +8 for a `find` word.
   - +6 for the wanted kind's shape: a long mixed or numeric code that isn't a URL, a money format, the dates `askSpecifics` already knows.
   - +10 when a `find` word and the wanted shape sit within about 120 characters of each other.
   - A small score for a search word, and nothing for a word already in the headers (the sender, the subject).
   - A penalty for unsubscribe, legal and navigation lines.

   Windows are chosen from the best lines, merged, put back in document order and joined with the gap.
4. **Read the body, not up to the first word.** `readUntilFound` stops at its first word no more. Each email gets a fair share of the 4 MB budget, `max(32k, 4 MB / chosen)`, capped at 512k as now, so a few huge newsletters never starve the rest.
5. **Be honest about excerpts.** An email read only in part is marked in its `<mail>` block, and `<shown>` says how many were. A new answer rule says: never claim a partly read email lacks a fact; say it wasn't in what was read, or ask for `<more>` with the words that sit beside the fact. The existing hint round replans and refreshes `find`, so a wrong language mends itself.
6. **Measure first without spend.** The metric is how often the known answer string is in the fitted prompt, old against new, before any end-to-end run.

**Where they differ, and the pick:**
- **Templated mail.**
  - Fable: in a sender group of three or more, a line whose digit-free skeleton repeats with different values is a *slot* (the code line), and scores highest. A line that repeats exactly is *constant* and is sent once. The group's first email goes whole.
  - Neon: the same stripping of repeated lines, but a line with a `find` word or the wanted shape is always kept, so twelve identical $15.99 receipts still each show their amount for `<sum>`.
  - Astra: no reconstruction across messages, for fear of giving one shipment another's code.

  **Pick: Fable's slots with Neon's guard.** Each email keeps only its own lines, so nothing is moved between emails (Astra's worry). A constant line is dropped from the third email of a group on only when it has no `find` word and no wanted shape. The slot signal needs neither the planner nor any language: it finds the Temu code even with `find` empty.
- **Budget.**
  - Fable: one global pool after a floor.
  - Astra: coverage reserved first, then expansion, in the fitting layer.
  - Neon: a running share of what's left.

  **Pick: a floor for every email first** (a 160-character head and its best line with a neighbour on each side), **then the rest of `maxChars` to the best lines by score per character across all emails.** This stays inside `readPassages` with `messageOverheadChars` (4eb8c7d2f), so `fitAskPrompt` keeps its job. It replaces `ASK_ALL_HEAD_CHARS`, `ASK_ALL_AROUND_CHARS` and the share arithmetic.
- **"best" too.** Fable and Neon want one selector for both reaches. **Pick: yes**, with "best"'s larger budget, and today's `passageOf` when no line scores (plain prose with no cue), so a personal email reads as it does now.

## Design

1. **`packages/core/src/ask.ts`**: an `AskFind` type (`words`, `kind`) and its checks: clipped words, an unknown kind read as `text`.
2. **`packages/ai/src/ask.ts`**:
   - `PLAN_SYSTEM` asks for `find` in both the two-way and the three-way prompts.
   - `planWireOf` takes it as optional.
   - `planAskTask` validates it; `fakeAskPlan` gives one.
   - `ASK_PROMPT_VERSION` goes to 11 and `ASK_THREE_WAY_PROMPT_VERSION` to 2.
   - `mailBlock` writes `part="yes"`; `<shown>` counts those emails; `ASK_ANSWER_RULES` gains the partial-read rule.
3. **`packages/backend/src/ask.ts`**: `find` rides on `Reading` through the first round, the hint round and Search older mail, and goes to `store.ask.passages`. A turn keeps it beside its queries in `queries_json`'s turn record if it fits, or not at all; older turns replan as today. No schema change.
4. **`packages/store/src/ask-select.ts`** (new, pure): it splits into lines, makes skeletons, finds slots and constants per sender group, scores, then chooses under the floor and the pool. All of it is linear in the text read.
5. **`packages/store/src/ask.ts`**:
   - `readPassages` reads each chosen email's text in one pass within its share, then calls the selector over the whole set.
   - It yields every 16 emails, as the slicer requires.
   - `AskSource` gains `part`.
   - `packages/db` and `packages/idb` don't change (both call `readPassages`).

## Tests

- **`ask-select.test.ts`:**
  - The Temu shape at 8, 300 and 600 emails: every code is present.
  - The sender in the head doesn't anchor.
  - The constant footer is sent once; twelve identical $15.99 receipts each keep their amount.
  - `find` in Spanish against an English question.
  - A misleading early number (an order id before a tracking code) loses to the code beside its `find` word.
  - Every email gets its floor; the budget is never exceeded.
  - Prose with no cue falls back to today's passage.
- **Store conformance (both stores, because what the io returns decides it):**
  - Bodies spread over captured 32 KB parts, with a code past the first part.
  - Quotes are removed across parts.
  - A cancel closes the reader.
  - `part` is set past the read share.
- **`packages/ai`:**
  - `find` is clipped and defaulted.
  - `part="yes"` appears only when an email was read in part.
  - The answer rule is present.
- **Backend:** `find` reaches passages on the first round, the hint round and Search older mail.
- **Perf:**
  - `ask-perf.ts` gains 300 templated notices and 600 long bodies under "all", inside its current gates.
  - `pnpm test:perf` for Ask, with the machine to itself.

## Eval

On a temporary copy of the owner's mailbox (plan 365's harness, `scripts/ai-real/ask-real-mail.real.ts`), with the searches frozen so only selection differs:
1. **Fact present in the fitted prompt, old against new, no spend.** Groups of 8 to 300 same-sender emails (tracking codes, order and reservation numbers, amounts), the truth taken from the emails themselves. Target: at least 95% of matched, readable emails show their fact.
2. **End to end:**
   - A new "list every" set (English and Spanish questions), scored on exact recall of values and dates.
   - Plan 365's 68 questions and plan 369's counts and totals re-run, with no regression.
   - Spend reported, on a fresh `TERNO_AI_LEDGER`.

## Performance

- One extra linear pass over at most 4 MB of text already read, sliced.
- The planner writes about 30 more output tokens.
- The answer's input is the same size or smaller: templates shrink, so more emails fit.
- Nothing runs at idle; there is no migration.

## Out of scope

- A per-email extraction model pass.
- Embeddings.
- Attachments, images and OCR.
- Template reconstruction across emails.
- Changing search matching or `ASK_ALL_MESSAGES`.
- Answering across more than one window.

Revisit only if the eval shows a residue that selection can't reach.

## Revisions after the Codex review

Codex (`codex exec -s read-only`) made 12 points against the code. Taken:

1. **Two budgets, stated apart.**
   - *Physical reads* stay within the 4 MB of UTF-16 units. Each email gets an equal share of the parts left, any it leaves unused goes to the rest, and it always gets at least its first part.
   - When not even one part each is affordable (600 emails of 32 KB parts would need 19 MB), the rest are read from their snippet and marked `part`.
   - *Scored text* is what's read.
   - The "32k minimum" above is withdrawn.
2. **The floor adapts.** The floor is `min(fixed floor, share after headers)`. When even that can't fit every email, the newest emails get their floor and the rest are left out and counted as omitted, never cut into a passage that holds nothing. Tested on the **fitted prompt**, with long headers, a follow-up's earlier turns and a 4k local window.
3. **The selector yields.**
   - `AskPassageIo` gains the store's `yieldTo` (both stores already have one).
   - Scoring and choosing check the slicer's clock and the cancel signal each line batch.
   - The global choice is a bucketed pass over the lines' scores, not a sort, so it stays linear; candidates are capped per email.
   - Both stores get a stall measurement in the perf gate.
4. **Attribution holds by construction, and is tested.**
   - Selection only picks spans of each email's own text and keeps emails in the order `readPassages` chose; no line moves between emails.
   - Adversarial tests: swapped codes between two notices, the same digits under different prefixes, swapped dates. Each passage must hold its own value only.
   - A whole-identifier citation check is a separate change, out of scope here.
5. **Qualifying lines stay with their amount.** A constant line is never dropped when it is next to a kept line (±1 line in the same paragraph), or when it holds a money, currency, refund, declined or failed word in either language. Tests: a refund, a failed charge, mixed currencies, repeated amounts.
6. **Slot rules made exact.**
   - Groups are by normalized sender address, over distinct emails after the Message-ID dedupe, three or more.
   - The skeleton replaces digit runs and keeps letters, so a varying alphabetic prefix is still a slot.
   - Quotes are removed before skeletons are learnt.
   - A `find` cue's proximity outranks a slot; footer numbers (unsubscribe ids, years) score as constant through the boilerplate penalty.
   - Tests: a label and its value on split lines, at a 240-character cut and across a 32 KB part; two shipments in one email; a quoted old code beside the current one.
7. **`part` means what the model sees.** It is set by the selector, by a snippet fallback and by `fitAskPrompt`'s own cut, and carried through `AskMaterial`/`materialOf`. `<shown>` counts the fitted blocks. `omitted` keeps meaning "matched and not shown"; `part` is "shown in part", and only `omitted` says "More match than these".
8. **`find` is a required nullable wire field** with preprocessing, as `reach` is (`withReach`). Missing, null, malformed or unknown values become null or `text`, never a repair. Tested through the ladder for both prompts, including command and task answers.
12. **An offline comparison first.**
   - Frozen candidates: the same message ids for old and new.
   - It scores exact `(messageId, value)` pairs in each fitted block: recall, precision, and values in the wrong block.
   - It runs on a temporary copy, never the real profile, with selection recall reported apart from answer recall.
   - The paid end-to-end run only uses the providers the harness already uses.
   - The conformance assertions on the old window sizes are replaced with coverage and budget invariants, and the series runs `pnpm test:all`, since it changes the store's conformance suite.

Taken narrowly:

9. **A hint's cues reselect.** When the hint round yields new `find` cues but no new hits, the first reading is selected again with them, within the one retry; broadening after zero matches carries `find` over.
10. **Older mail without cues.** `find` isn't saved; `queries_json` stays an array. Search older mail selects with the saved queries' words plus the question's own words, as today. Its fallback is tested.

Not here:

11. **The space scope on Search older mail is an existing bug** (`apps/web/src/lib/ask.ts` sends no window accounts on `ai.askOlder`, and the backend checks the replayed turn without the current scope). It is fixed on its own, with its own test, before this series.

## As built

- **The mark is `read="in part"`**, not `part="yes"`: it says what it means to the model in the words of the rule beside it. `<shown>` is unchanged. Each block says whether it is in part, and `<shown>` keeps saying only whether more mail matched; a count of in-part emails there told the answer nothing the blocks don't.
- **The planner's `find`** is a required nullable field (`askFindOf` in `packages/core`): words deduped, clipped to 12 of 60 characters each, an unknown kind read as `text`, nothing usable null. Search older mail passes none and reads by its queries' words, as before.
- **Selection** (`packages/store/src/ask-select.ts`), per email whose text is longer than its share:
  - Lines split at every newline, sentence end, run of three spaces and hair or zero-width space, and a piece over 240 characters is cut at a space near its end.
  - Scores:
    - each `find` word on the line +8 (two at most);
    - the wanted shape +6, or any shape +2 when no kind is given;
    - the shape beside a `find` word, on its line or the next, +10;
    - a search word the headers don't already say +2;
    - in a group of three or more emails from one sender: a line in half of them −2; a template line whose numbers vary +10 when it holds what's wanted, +3 when not; a line of its own +3;
    - a qualifier (refund, failed, currency) +4 for money or no kind;
    - boilerplate −6.
  - A code is never a date, a ZIP+4 or a value the subject or sender already shows.
  - Choosing:
    1. The best line, with its likeliest short neighbour first.
    2. The opening (non-boilerplate, at most 15% of the share).
    3. The other good lines with theirs.
    4. What lies nearest them.
  - Each addition is counted exactly as it will be joined. With no line worth anything, it reads the start and the stretch around the word, as before.
- **Reading** (`packages/store/src/ask.ts`):
  - Each email takes its header cost (`headerChars`, from the answer's own block, `askHeaderChars`) and then at least 240 characters. Those that don't fit at that are left out and counted as omitted.
  - What's left after the headers is shared, up to 2,400 an email.
  - Bodies are read in whole parts up to an email's fair share of the 4 MB of work, and every part read is chosen from.
  - Mail past the work's limit, or with no text, shows its snippet and is in part.
  - `omitted` now means only that matches went unread or the search stopped at its limit.
- **Budget** (`askBudget`): passages and their headers share the room after the fixed prompt, less 600 for the `<shown>` line's offer and date. This replaces "80% of the room" for every match and "less 720 a message" for the best few.
- **The space scope on Search older mail** (point 11 of the critique) is fixed in its own commit. The window sends its space's accounts on `ai.askOlder`. A turn that drew on mail outside the space is refused there (`errors.ai.askOutsideSpace`), never searched again.

## Eval

- **Offline, no model** (`select` phase, on a sanitized copy of the owner's mailbox in `~/.terno-evals/ask-mail-453`):
  - The cases are the four Temu questions, `temu.json`: the owner's own question, its Spanish twin, one order's code, and the delivered packages.
  - The searches are frozen as the bad turn wrote them, and the mail is 44 matched notices holding 31 (email, code) pairs.
  - Before: 5 of 8 codes. After: 8 of 8, 31/31 pairs, with or without the planner's `find`, at the app's share and at 640 an email.
  - The order question at 640 without `find` shows 2 of its 4 emails' copies of the code; it is still answered.
  - No code ever showed in an email that doesn't hold it.
- **Live** (`run` then `grade`, Haiku plans, Sonnet answers): all four right, before Codex's review and again after it. The owner's question lists all eight codes with their dates, in English and Spanish.
  - The delivered question's second answer also listed the four packages still in transit, with their real codes. The grader now takes codes the mail holds (`known`) as not made up.
  - That answer opened with "Four" and then said three. This is the model breaking the answer's write-a-number-once rule, not a reading problem.
  - Spend: $1.92 for both runs, on a fresh ledger.

## What Codex's code review found

Codex made 12 points; all were taken, each with a test that fails without its fix:

1. **A stored body is charged whole** against the 4 MB of work, as before plan 453, and a captured one stops at the work's limit.
2. **Every part read is chosen from.** A fact at 21,600 characters of a 32 KB part was being cut at 16 KB.
3. **Text with no space** is cut where it stands. The search back for a space was quadratic.
4. **Bounded memory.** One sender's lines are counted by hash, distinct lines are cached up to 4,096, and an email's lines are let go before the next.
5. **The best line and its likeliest neighbour go first**, ahead of the opening, so "Payment failed" stays beside its amount.
6. **A passage's size is counted exactly** as it is joined. A 240-character best line fits a 240 share, and the trimming loop is gone.
7. **The selector yields inside one email** (every 256 lines). The perf gate's stall measurement now covers 600 notices and a 400,000-character body with no space.
8. **Headers come out first** (`headerChars`, `askHeaderChars`). Ten notices with long headers in a 4k window all fit.
9. **A body stored in part is in part**, and snippets past the work's limit no longer say more matched.
10. **No line limit**: a code after line 4,000 is read.
11. **A search again that finds nothing new, but now needs every match**, reads every match of the first search.
12. **The offline eval counts (email, code) pairs**, frozen before fitting, with emails left out in the denominator and the in-part mark in the prompt.
