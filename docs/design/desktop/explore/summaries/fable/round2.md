# The reader's Summary card: Fable, round 2

Mock-ups of the converged card: [`mockups-r2.html`](mockups-r2.html) (the invitation in four states, a person asking two things, a long thread, a newsletter; light and dark).

Checked for this round: `apps/web/src/components/thread-summary.tsx`, `apps/web/src/lib/reader-items.ts`, `apps/web/src/lib/summary-reply.ts`, `apps/web/src/components/ai-card.ts`, `packages/ai/src/summarize.ts`, `packages/store/src/today.ts`, `packages/backend/src/today.ts` (`summaryLine`), `packages/core/src/dated.ts`, `packages/client/src/dated.ts`, `when.ts` and `format.ts`, `apps/mobile/src/ui/reader-ai.tsx`. Nothing was run against a model. The three mock-up pages were opened and looked at.

## 1. Neon

### Strongest: take it

1. **"The summary summarizes the envelope and misses the body."** The best single line of diagnosis in the three proposals. The only new information in the invitation is Tristin's agenda, and today's card leaves it out. The sentence's rule becomes: say what the body adds.
2. **`summaryLine`.** `packages/backend/src/today.ts:1075` takes `firstSentence(body.summary)`, cut at 160 characters (`:98`, `:134`), for a waiting row's line in What matters (`:991-997`) and for People's "Last time" (`people.ts:156`). I named `summaryAsksNothing` and the phone and missed this one. It changes my sentence rule (section 3).
3. **Rows first in the answer, and an old card still draws.** Both are right and both are kept.
4. **The newsletter.** Three unrelated topics do read better as three lines than as one sentence with semicolons. I conceded this only under my B in round 1. The converged rule gets it without a new field (section 4, rule 2).
5. **The kind kept for screen readers** as a name on the row, while the visible label goes.

### Wrong or risky

1. **Retiring the `date` kind.** Prompt 10's measured gain was the rows as a checklist with every appointment a row of its own (`summarize.ts:202`, the note at `:124-133`), and the closing line still asks for "a row to every … deadline, payment or appointment" (`:285`). An appointment with nothing to do or answer (a lease signing) has no action to hang its `due` on. Under Neon it moves into a `points` line, where the model writes the date again, the app can't print it, and nothing can be compared with the reader's line. That brings back the long date in another place and puts the measured part of the prompt at risk.
2. **Dates still written by the model.** "Thu, Dec 17" in `<style>` is shorter, but it is frozen on the day the card was written: it can never say "Thursday" or "today" (the prompt bans both, `:250`), and it can't follow the reader's locale the way `format.ts` does. "Omit the timezone unless remote" can't be done: the prompt is told today's date and the language, never the reader's zone (`SummarizeInput`, `:78-90`).
3. **`points` is a second text about the same state.** The desktop shows `points`; the phone, What matters and People show `summary`. Two texts to get right and to judge, and the owner only ever sees one of them on a given screen. "Validate drops points that repeat items via `repeats()`" will almost never fire: `repeats` is literal containment of the whole row (`:338-341`), and a point is a paraphrase.
4. **A floor of two bullets invites filler.** The invitation's third bullet is "Google Meet link and phone dial-in included; can reschedule". That is the same fault as "one to three sentences" producing "the invitation includes an option to reschedule". In Neon's own drawing the invitation card is no shorter than today's paragraph.
5. **Three dot shapes as a legend** (•, ●, ○). A filled 5 px dot against a muted 4 px dot is not a difference anyone reads, less so in dark. Weight already says which rows are the reader's.
6. **Reply at the far right of each row.** At the card's width the button sits about 250 px from its words (mail 2 in Neon's page). Plan 162's fifth round settled that controls end the row's own line and wrap under its words (`thread-summary.tsx:81-83`). And two buttons that do one thing: see Astra, point 1.
7. **Direction 2 reopens two settled reviews.** A fixed label column is what plan 162 removed ("the item started 47 px in from the text above it", `thread-summary.tsx:50-52`), and the label "Question" is what the third round replaced because it read as an instruction (`:57-58`).
8. **"Suppress stored date rows for the same event or day"** names no mechanism. The card gets the reader's line as text only (`reader.tsx:1353`, `shownItems.map(readerText)`). It needs the day passed in, which is my step 1.

## 2. Astra

### Strongest: take it

1. **One Reply.** Every Reply in the card calls `replyFromItem()`, which takes no argument and opens the conversation's ordinary reply (`summary-reply.ts:8-10`). Two buttons promise two targets and deliver one. Neon and I both drew a Reply per row. Astra is right.
2. **Shorter by the prompt, never by a cut.** I proposed `SUMMARY_MAX_CHARS` 800 to 320, cut at a sentence end. In the third worked example the scam warning is the second sentence (`summarize.ts:164`); in Spanish, or with a longer address, a 320 cut drops it. The ceilings stay where they are.
3. **Asks must not be dropped as repeats.** `validate` drops any row but a date whose whole text is already in the summary (`:442`). When the model repeats an ask word for word in the sentence, the ask leaves `items`, `summaryAsksNothing` turns true (`packages/store/src/today.ts:164`) and the conversation can leave Needs you. A shorter sentence makes that rarer, not impossible. Exempt actions and questions as dates are.
4. **The `dueWords` hole.** `thread-summary.tsx:40` hides the app's date when the row's words contain the day's number. "Pay $17", due 17 December, shows no date. It should need the month's name too.
5. **The summary must make sense away from the subject.** My round-1 rule ("never the subject again") would have produced first sentences that mean nothing on a What matters row or a person's page. Astra saw it; Neon found the code.
6. **Hanging markers only at two or more rows, in the inset.** The words keep one edge and a wrapped row is told from the next one. I drew no marker; I now would.
7. **"Never retry for style."** I proposed sending a row back when its words still name its day. The one repair (`told`, `:417`, `:462`) rewrites the whole card and can lose a row the first answer had right (the note at `:453-454`). The card's guard is enough.

### Wrong or risky

1. **The verbatim subject exception.** Asking the model for the subject's exact span ("Dec 17, 2026 3pm - 3:30pm (CST)") as the row's words, then hiding the row when it matches the subject:
   - it is Google's subject format and little else: Outlook's invitations carry no time in the subject;
   - the card is written in the app's language (`:250`), the subject in the sender's, so a Spanish reader's row never matches, or the row is in English;
   - when it doesn't hide (an updated invitation, a stale subject), the row shows the raw string, year and brackets included: longer than today's;
   - it is a rule for one screenshot.
   Astra's fear, "never infer equivalence from the day number", is right. The answer is to compare data: the row's `due` and the reader's line's `dueDay` (`packages/core/src/dated.ts:102`) are both calendar days.
2. **Refusing the reader's-line check for dates.** Astra's mock-up 7 ("Dec 17, 3–3:30 PM CST" as a row) is drawn without the reader's line above it. With the line, the screen is the owner's complaint again: two tinted boxes, one over the other, each starting with the same day. The real gap Astra names is identity: two things on one day. That is closed by one more key (section 4, rule 6), and by failing towards showing the row.
3. **Rules the code can't decide.** "Omit the prefixes where the wording is clear", "Waiting on, Overdue or Decision when they change the meaning", "in the reader, omit that lead only if it literally duplicates the visible subject". Each needs a judge. The card needs rules by kind.
4. **"You can reschedule."** A second sentence of filler in an 11-word summary. The length ("30-minute") is worth more to the reader and takes one word.
5. **All five kinds still asked for.** A decision is the sentence's job; two of three proposals say so.
6. **Reply always on a line of its own.** With one ask it adds 28 px for nothing. On its row when one row offers it; after the list only when two or more do.
7. **The proposal is hard to use.** No file and line references, no stated order of work beyond "bump 11 to 12", every rule in one voice whether it is a hard rule or a hope. It is the most careful of the three and the hardest to build from.

## 3. Where I changed my mind

1. **The sentence stands alone.** It still doesn't repeat the subject's date and time, but it names the thing, because its first sentence is shown without the subject in What matters and in People.
2. **One Reply, not one per row.**
3. **No hard cut.** `validate`'s ceilings stay at 800, 400 and 200. Length is the prompt's, and the eval measures it.
4. **No new fields.** I proposed `until` and `time`. Not needed: a row's words may keep a time of day or a range ("Lease signing at the notary at 10"); only the day that `due` holds leaves the words. Prompt 12 has no schema change.
5. **The header row stays.** The run-in title saved 30 px and made Summary the one AI card whose header wraps (`AI_HEADER`, `ai-card.ts:27`). Both others kept the header and the owner didn't complain about it. Not in this work.
6. **No 60-word floor for an automatic card.** That is eligibility, not the card. Out.
7. **No repair for style** (Astra, point 7).
8. **Markers at two or more rows** (Astra, point 6).
9. **Lines for a digest.** A summary of unrelated topics may be up to three short lines. I had this only under B.
10. **The hide rule needs a second key.** Round 1 hid a date row on the day alone. Two things on one day would have hidden the wrong one.

What I keep: the app prints the day; a row is hidden by comparing data with what is on screen; the card ships first, alone.

## 4. The converged recommendation

Scope: the summary card. Not the reader's own line, not the invitation's answer line, not which mail gets a card.

### Prose or list

1. **Where things stand is a sentence.** One, 25 words at most. A second only for a conversation of four or more messages, a disagreement, or a scam; a scam comes first. It says what the body adds (who, what for, how much, why it changed), stands on its own without the subject, and has no filler clause. It never holds the reader's to-dos or questions (as today).
2. **Unrelated topics are lines.** When the mail is a digest of three or more unrelated things (a newsletter, a multi-item notice), `summary` may be two or three short lines, each a full sentence ending in a full stop, 12 words at most, separated by a line break. No new field: the card's paragraph already keeps line breaks (`whitespace-pre-line`, `thread-summary.tsx:200`), `clean` keeps them (`summarize.ts:324`), and `firstSentence` takes the first line for What matters and People. An agenda, or a receipt's amount and arrival, are related: one sentence.
3. **What's yours is a list.** The rows, in this order: asks (questions and to-dos, new mail's first as today), days to keep, what's owed to you. With two or more lines in the card's list, each has a small hanging marker in the inset, 6 px between rows; one row has none. Summary lines (rule 2) and rows share the one edge.

### Rows and labels

4. **No visible kind label.** A question ends in "?", a to-do starts with a verb. The kind is hidden text for screen readers and stays in Copy (`summaryText`).
   - Medium weight on actions and questions only. Dates, decisions (stored cards) and waiting rows are regular.
   - "Waiting on" is the one lead-in, muted, before "Dan: the signed contract".
   - Overdue is said in the row's when, not as a label: "· overdue, Mar 6".
   - Who asked is the source link, on a conversation of two or more messages (`messageSource`, as today), left out when the row is from the newest message: that one is open under the card.
5. **Prompt 12 stops asking for `decision`.** The five kinds stay on the wire and in `SUMMARY_ITEM_KINDS`; stored rows draw as regular rows. `date` stays asked for, as in prompt 11.

### Dates

6. **The app prints a row's day.** The row's words name the thing and may keep a time or a range; the day comes from `due`, after the words, muted: "Lease signing at the notary at 10 · Thursday". It is worded by the function the reader's line uses (`datedDay`, `packages/client/src/when.ts:136`), so both boxes speak one way: "today", "Thursday", then "Dec 17". An ask's day is "by Friday" (`summary.row.by`, as today).
   - `dueWords` stays as the guard for words that already name the day (every stored prompt 11 row), tightened to need the day's number and its month's name.
7. **Dates the model still writes** (in the sentence, in a since, a range in a row) are short: the day and the month's short name ("Dec 17", "17 dic"), a weekday only when the mail turns on it, the mail's own time and zone, no year unless the mail gives another year. The sentence gives a day only when the day is the news ("moved from Dec 12 to Dec 19") or no row has it.

### Saying it once

8. **Against the reader's line.** A date row is hidden when a line shown above the card has the same day (`due` equals `dueDay`, and the line is `dated`) and the two share a meaning word, names aside (`meaningWords` and `sameWord` in `reader-items.ts`). The existing rule for to-dos (`ASKED`) stays as it is. When the reader hides that line ("Hide follow-ups"), the row comes back.
9. **Against the card's own text.** A date row is hidden when the text on screen (the summary or the since) names its day and month and shares a meaning word with it. In that view only.
10. **Against the subject.** Nothing in code. The prompt says the subject is shown above the card and its date and time are not to be said again unless a later message changed them.
11. **When unsure, show.** With app-printed days a repeated row is seven words, not seventy-four characters. Hidden rows stay in storage and in Copy.

### Reply

12. **Only on a row answered by replying** (`offersReply`, as today). When one visible row offers it, Reply ends that row's line. When two or more do, there is one Reply after the list, at the words' edge. Never two.
13. **A calendar invitation's Yes, No or Maybe is one action, done outside the reply** (`byReply` false): "Answer the invitation". Never a question nobody wrote, never a Reply. It stays an ask, so `summaryAsksNothing` reads the conversation as it does today. A mail that asks "Can you join?" is still a question with Reply.

### Length

14. **Targets in the prompt, ceilings in `validate` unchanged** (800, 400 and 200 characters; six asks, six dates, two waiting).
    - sentence: 25 words; a second by rule 1
    - digest line: 12 words, three lines at most
    - row: under 10 words, without its `due` day
    - since: 25 words (as today)
15. **The eval reports length** (median and 95th percentile words for the sentence and the rows). A prompt 12 whose 95th percentile sentence is over 40 words doesn't ship.

### Build order

**Stage 1: the card. No prompt change, no eval. Works on every stored card.**

- `thread-summary.tsx`: rows without the visible label (kind as hidden text), weight by kind, the marker and gap at two or more, "Waiting on" and overdue as in rule 4, the source rule, one Reply (rule 12), summary lines drawn as list lines (inert until prompt 12).
- The day through `datedDay`; `dueWords` tightened.
- The two hide rules (8 and 9) as one helper in `reader-items.ts`. `reader.tsx:1353` passes each shown line's `dueDay` and `dated` beside its words.
- i18n, en and es together: `summary.kind.asks` leaves the screen (removed if nothing else reads it); one string for "overdue, {date}".
- Tests: the helpers (two things on one day stay; the reader's line hidden brings the row back; "Pay $17" keeps its date), `summaries.spec.ts`, axe in light and dark, the setup step's sample card (`packages/client/src/onboarding-sample.ts`), then the UI rating: the reader is a rated screen.
- On the owner's screenshot: the Date row and "Tristin asks ·" go. The date is on screen three times, not four. The invented question and the long sentence wait for stage 2.

**Stage 2: prompt 12, with the eval.**

- The `summary` rule (rules 1 and 2), the row's words (rule 6), the date style (rule 7), the subject (rule 10), the invitation (rule 13), no `decision` (rule 5). The three worked examples rewritten to match; the scam example leads with the scam. The closing line and the compact prompt keep their words.
- `validate`: actions and questions are exempt from the repeat check (Astra). Nothing else.
- No schema change, no migration. `SUMMARY_PROMPT_VERSION` 11 to 12; `SUMMARY_WHO_ACTS_SINCE` stays 7.
- Eval, 11 against 12 on the corpus: the cards that lose every ask must not rise (plan 279 counted 9 to 12), rows right, serious misses, the blind audit on changed cards, length. The harness shows the subject with each card and hides what the page would hide, or a judge marks the shorter sentence as missing the date.
- **The phone first.** It draws `summary.summary` alone (`reader-ai.tsx:143`): no rows, so no asks today. Once a day lives only in its row, the phone loses appointments too. The phone card draws the rows before prompt 12 ships, with the row's wording shared in `packages/client`.

**Not in this work:** the header's anatomy, which mail gets a card, the reader's own line, the invitation's answer line, a `points` field, new item fields.

## 5. Scores

| Proposal | Score | Why |
|---|---|---|
| Fable · A · Say it once | 7 | The right mechanism (the app prints the day, rows hidden by data, the card ships first), but it missed `summaryLine`, drew a Reply per row, proposed a cut that can drop a scam warning, and added two fields it didn't need. |
| Neon · 1 · Unified Bullet Brief | 6 | The best diagnosis (the card misses the body) and honest work on the couplings; but it retires the row kind the last two prompts measured, adds a second state text, leaves dates to the model, and is no shorter on the invitation. |
| Astra · A · In context | 7.5 | The safest and the closest to what should ship (one Reply, ceilings kept, asks protected, the `dueWords` hole); held back by the verbatim-subject exception, rules code can't decide, and a mock-up that leaves out the reader's line it argues about. |

## TL;DR

1. Where things stand stays one sentence of 25 words that says what the body adds and stands without the subject; only a digest of unrelated topics becomes two or three lines, with no new field.
2. What's yours is a list without kind labels: asks in medium, a marker at two or more rows, "Waiting on" the one lead-in, one Reply per card and none for a calendar answer.
3. The app prints each row's day in the reader's line's own words ("Thursday", "by Friday", "Dec 17"); a date row is hidden when the line above or the sentence already shows that day and thing, and shown when in doubt.
4. Stage 1 is the card alone (no prompt change, no eval) and removes the row the owner pointed at; stage 2 is prompt 12 with the eval, no schema change, and the phone's rows first.
5. From Neon: say what the body adds, and `summaryLine`. From Astra: one Reply, no hard cut, asks never dropped as repeats. Scores: Fable 7, Neon 6, Astra 7.5.
