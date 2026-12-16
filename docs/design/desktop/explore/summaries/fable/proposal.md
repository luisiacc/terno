# The reader's Summary card: Fable, round 1

Mock-ups: [`mockups.html`](mockups.html) (six mails, today's card beside both directions, light and dark).

Read first: `thread-summary.tsx`, `summarize.ts` (prompt 11), plans 148, 241 and 279, `summaryAsksNothing` in `packages/store/src/today.ts`, the phone's card (`apps/mobile/src/ui/reader-ai.tsx`), plan 464's one-line decision. Nothing was run against a model.

## 1. Diagnosis

### Why it looks weird

1. **Three voices in one small box.** A regular paragraph, then rows made of a muted label, a middle dot, and the row's words in medium (`thread-summary.tsx:84-90`). The rows are heavier than the paragraph they sit under, so the appendix outweighs the statement.
2. **The labels are category words of different widths.** "Tristin asks ·", "Date ·", "To do ·", "Waiting on ·", "Decision ·". Each row's words start at a different place. On the long thread in the mock-ups there are five labels and five starting points.
3. **The label and the row disagree.** "Date ·" is followed by "Discovery meeting with Tristin Spruill, …": a name first, the date last.
4. **Weight means nothing.** Every row is medium, the two that are the reader's and the three that are not.
5. **A 44 px header row for two lines of text.** "Summary ⌃" and Copy take a row of their own above a card that is often one sentence.
6. **An invented quote with the wrong button.** Nobody wrote "RSVP yes, no, or maybe?". The prompt turns any choice into a question "as asked" (`summarize.ts:221`), and a question offers Reply. A calendar invitation is not answered by replying.
7. **Two tinted boxes, each with the date.** The reader's own line ("Thursday 3:00 PM · Invited: …") and the card are the same surface, stacked, saying the same day.

### Why it reads long

1. **The date is said twice inside the card by design.** Prompt 11 asks for every date "as a row of its own even when the summary names it" (`summarize.ts:202`), and `validate` exempts date rows from the repeat check (`summarize.ts:442`). That was a measured win for row recall (plan 279, versions 10 and 11), so the fix belongs in the card, not in telling the model to leave rows out.
2. **The card doesn't know what the page already says.** Only to-dos are checked against the reader's line (`ASKED`, `thread-summary.tsx:125`). A date row is never checked against the line above it, which comes from the dated pipeline and holds the same day. The subject is never considered at all.
3. **The model writes the date, in long form.** The style rule is "Friday 6 March" (`summarize.ts:250`), and a row's words carry what, who, day, time and zone: "Discovery meeting with Tristin Spruill, Thursday 17 December, 3–3:30pm CST" is 74 characters. The row already has its day as data (`due`), and the app hides its own short date whenever the words contain the number (`dueWords`, `thread-summary.tsx:37-44`). So the long form always wins.
4. **Four date voices on one screen.** "Thu Dec 17, 2026 3pm - 3:30pm (CST)" (Google), "Thursday 3:00 PM" (the app), "Thursday 17 December at 3pm CST" (the model), "Thursday 17 December, 3–3:30pm CST" (the model again).
5. **Loose caps.** The summary may be three sentences and 800 characters, a row 200 (`summarize.ts:22,28`). The card's other text, the "since", is held to "one short sentence, 25 words at most" (`summarize.ts:238`), and plan 279's panel scored it 8.6 to 9.0 for concision. The summary has no such discipline.
6. **Filler.** "the invitation includes an option to reschedule" is there because one to three sentences were asked for.

### The same faults on other mail

| Mail | What today's card does | Measured in the mock-ups (card height) |
|---|---|---|
| Invitation | date four times on screen, invented question | 192 px |
| A person asking two things | two labels, two start points, the same source link twice | 245 px |
| Shipping notice | the row is the sentence's second half again; the order number three times | 163 px |
| Long thread, five people | three sentences, then five rows, three of them the paragraph again | 362 px |
| Newsletter | a five-line paragraph listing topics the subject already lists | 152 px |
| Process with steps | fine in content (plan 241), same look | 163 px |

Heights are from `mockups.html` at a 609 px card; they compare the drawings, not the shipped app.

## 2. Should the summary become list items?

**Partly. The facts should be a list; the state should stay a sentence, and only one.**

- The card is already half a list: the rows. What reads badly is that the paragraph and the list say the same things. Turning the paragraph into bullets keeps the repetition and adds dots.
- "Where things stand" is a sentence because it has a cause in it: "Ana moved the signing a week because the notary cancelled". Split into points, the cause falls between two lines. The offsite mock-up shows it: "booked … on the budget Ken approved" becomes two unrelated lines.
- A list of one is not a list. Many cards have no row or one (plan 241 measured 64% with none at prompt 7; later prompts add rows, mostly Waiting on), and most mail is one message.
- Each point is a separate claim the model must get right alone. Plan 279's panel put "rows are right" at 5.3 of 10; more rows is more of the weakest part.
- Where a list does win: a receipt (amounts and days line up) and a newsletter (three topics, three lines). Both are drawn under B so the owner can see it.

So: yes to shorter, yes to a tighter list of what's yours, no to bulleting the sentence.

## 3. Direction A · Say it once (recommended)

**The idea.** Every fact has one home on the page. The card shows one sentence, then only the rows the page doesn't already say.

### Rules

1. **The sentence.** One plain sentence, 25 words at most, on where things stand. A second only for a conversation of four or more messages, a disagreement, or a scam. It says what the subject leaves out, never the subject again. No filler clause.
2. **The title runs into the sentence.** "**Summary** Tristin Spruill at Reddit booked…". The header row goes; Copy and the chevron sit at the top right. Closed, the card is the one row it is now. With plan 279's switch, the title and the switch share a line and the text starts under them.
3. **Rows, in this order:** what's asked of you (questions, to-dos), what to keep (days), what's owed to you (waiting). One grammar: **what, then when**.
   - No category label. A question ends in "?", a to-do starts with a verb. The kind stays as hidden text for screen readers and Copy.
   - Medium weight only on what is yours to do or answer. Everything else is regular.
   - "Waiting on" is the one lead-in left, in the muted ink, because "Dan: the signed contract" needs it.
   - Who asked is the source link ("Sofía · Yesterday →"), shown only when the row isn't from the newest message. The newest message is open right under the card.
   - A decision gets no row: what was decided is the sentence's job.
4. **Dates are printed by the app, not written by the model.** A row's words name the thing ("Lease signing at the notary"); the app adds the day from `due` in the same voice as the reader's line above ("Thursday", "by Friday", "Thu, Mar 19 · 10 AM", "overdue, Mar 6"). Because the app prints it when the card is read, it can say "Friday" this week and "Dec 18" afterwards: the frozen-words problem that bans "tomorrow" in the prompt doesn't apply.
5. **A row is hidden when the page already says it:**
   - a date row whose day the reader's line above shows (the dated item's day equals the row's `due`);
   - a date row whose day the sentence names;
   - a to-do the reader's line already says (this exists today).
   Hidden rows stay in storage and in Copy.
6. **The sentence gives a day only when the day is the news and no row has it** (a delivery window, a closing date, "moved from the 12th to the 19th" in a since).
7. **Less and nothing.** No rows when nothing is the reader's: the card is the sentence. No automatic card for a single message under about 60 words with nothing asked: the mail is its own summary (Summarize in the toolbar still works). I found no length gate in the code; this one is new.

### The invitation under A

- Step 1 (card only, today's stored words): the Date row goes, the header row goes, "Tristin asks ·" goes. 192 px to 106 px. The date is on screen three times, not four.
- Step 2 (prompt 12): "Tristin Spruill at Reddit booked a 30-minute discovery call to go over your business, your marketing goals and why Reddit." and one row, "Answer the invitation", with no Reply. The date is on screen twice: the subject and the reader's line. 102 px.

### What changes

**Step 1: the card, no prompt change, no eval.**

- `thread-summary.tsx`: `Item` without the visible label, weight by kind, the "what · when" order, the source link's rule; the run-in title in `SummaryCardView`; the hide rule beside `ASKED`. `reader.tsx` passes each shown item's day with its words (`said` carries text only today).
- `dueWords` stays as the guard for stored prompt 11 rows, whose words still contain the date.
- i18n, en and es together: `summary.kind.asks` leaves the screen; one new string for "overdue, {date}".
- Tests: the row helpers' unit tests, `summaries.spec.ts` (edges, the run-in line, a hidden date row, the narrow reader), axe in light and dark. The setup step's sample card (`packages/client/src/onboarding-sample.ts`, plan 297) draws through `SummaryCardView` and changes with it.
- UI rating (plan 158): the reader is a rated screen.

**Step 2: prompt 12.**

- `summary`: one sentence, 25 words, a second by the rule above; says what the subject leaves out; doesn't give a day or time a row gives. The rows are still written first (version 11's order), so the model knows them when it writes the sentence.
- `text`: under 10 words, without its day or time.
- Two optional fields beside `due`: `until` (the last day of a range, for "Thu, Feb 4 – Sat, Feb 6") and `time` (as the mail writes it, with its zone if it names one, 16 characters at most: "3–3:30pm CST"). The app does no zone arithmetic; it prints the mail's own time.
- An invitation's Yes / No / Maybe is one action, "Answer the invitation", `byReply` false. Never a question nobody wrote.
- `decision` is no longer asked for (the kind stays for stored cards).
- `validate`: `SUMMARY_MAX_CHARS` 800 to 320, cut at a sentence end with the existing `sentences()`; `ITEM_MAX_CHARS` 200 to 100; `until` a real day on or after `due`; a row whose words still name its own day goes back once through the existing one-repair path, then stays as it is. A row is never dropped for length.
- `AiSummaryItem` gains optional `until` and `time`. The body is JSON, so no migration.
- The compact prompt is at its window's floor and keeps its words, as in plans 241 and 279.

### What it costs

- **What matters.** `summaryAsksNothing` reads two things: `summary` is a string, and whether any item is an action or a question. A keeps both. The invitation's question becomes an action, still an ask, so Needs you sees no difference. The risk is the usual one for any prompt change: cards that lose every ask. Plan 279 counted them (9 to 12 on the corpus); that number must not rise.
- **Stored cards.** A prompt 11 card stays until its conversation is summarized again. The card draws both shapes: old rows keep their own date words and `dueWords` stops the app adding a second one.
- **The phone.** It draws `summary.summary` alone, no rows. Once days leave the sentence, the phone needs the rows too or it loses the day. That is a small follow-up, and a gap it has today for asks.
- **Eval.** The corpus (516) at 11 against 12 with `score.py`, the blind audit on changed cards, and the seven-person panel's "rows are right" and "look" scores. The harness must show the subject with each card, and hide the rows the page would hide, or a judge will mark the shorter sentence as missing facts. Plan 241's five corpus runs cost about $1.32. Not run for this proposal.
- **Anatomy.** Plan 161 gives every AI card a header: a title, then what it's about. A's run-in title is that header with the sentence as "what it's about", but it is the first card whose header wraps. If round 2 prefers the header row, A works with it at 30 px more.

## 4. Direction B · The list

**The idea.** The owner's question taken all the way: no paragraph. The card is a ruled list of one to six lines, each one point.

### Rules

1. **Lines, not sentences.** Up to three state lines (12 words each, one fact, who or what first), then the asks, then days, then waiting.
2. **Hairlines between lines, a right column for the when.** Words on the left at one edge; day, amount or name right-aligned in the muted ink. Reply follows its words.
3. **Medium weight on what's yours**, as in A.
4. **Dates printed by the app, and the hide rules, as in A.** A state line that carries a day shows it in the right column.
5. **The header row stays.** There is no sentence for the title to run into.
6. **One-message mail** gets one or two lines.

### What changes

- Everything in A's step 2, plus a new `points` array (up to three strings) written by the model. `summary` stays in the stored body as the points joined: `summaryAsksNothing` returns false for any body without a string `summary`, which would quietly stop it clearing Needs you, and the phone and Copy read it too.
- The card: a ruled list with a two-column grid; the since view stays a sentence above it.
- The summary half of the prompt and its three worked examples are rewritten.

### What it costs

- **The eval starts over for the state.** Prompts 10 and 11 were tuned and judged on a paragraph. Points are separate claims: more places to be wrong, in the part the panel already trusts least.
- **It is taller.** In the mock-ups: 164 px on the invitation (A: 102), 284 px on the long thread (A: 214), 164 px on the newsletter (A: 91).
- **It loses the because.** A cause sits between two lines, or a line grows a semicolon and stops being a point.
- **The phone** needs the list as well, not only the rows.
- **It looks like a table.** Six rules inside a tinted box is denser than the owner's "airy over dense", and a list of short lines is the most recognisable shape of machine-written text.
- What it does better: receipts and newsletters. Both are in the mock-ups.

## 5. Not touched, and questions for round 2

- The reader's own line (What matters) and the invitation's answer line (plans 464, 467) are drawn as they are. On plain IMAP, where Terno's own line carries the answer, the "Answer the invitation" row should hide through the same `said` path.
- The since switch and its text keep plan 279's rules.
- Open: the run-in title against the header row; whether the sentence may leave out a day that only a row carries; the 60-word floor for an automatic card.

## TL;DR

1. The card looks odd because it has three voices (paragraph, muted label, heavier row) and labels of five widths; it reads long because the prompt asks for each date twice and the card never checks what the subject and the line above already say.
2. List items: partly. Keep one sentence for where things stand; make what's yours a tighter list. Don't bullet the sentence.
3. A · Say it once: one 25-word sentence with the title run into it, rows without labels in a "what · when" grammar, dates printed by the app, and a row hidden when the page already shows it. The six mock-up cards fall from 1,277 px to 714 px in total.
4. B · The list: no paragraph, a ruled list with a right column. Better on receipts and newsletters, taller everywhere else, and it restarts the eval for the part of the card that is already weakest.
5. A lands in two steps: the card alone first (no prompt change, no eval, no effect on What matters), then prompt 12.

**Recommendation: A, starting with step 1.** It removes the row the owner pointed at this week, with today's stored summaries, and leaves prompt 12 to be judged on its own.
