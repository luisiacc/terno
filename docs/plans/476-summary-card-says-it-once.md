# Plan 476: the Summary card says it once (stage 1, the card)

- **Status:** planned.
- **Builds on:** plans 148 (the card), 162 (rows on the paragraph's edge), 210 (the reader's line and `said`), 241 (asks, not steps), 279 (since, row days, Reply where replying does it).
- **Council:** Fable, Neon and Astra, two rounds (`docs/design/desktop/explore/summaries/`: BRIEF, each one's proposal, round 2 and mock-ups). All three converged on this card and on the two-stage order; this plan is stage 1. Stage 2 (prompt 12) is its own plan.

## The request

The owner, on a Google Calendar invitation in the reader (`docs/design/desktop/explore/summaries/owner-screenshot.jpg`):

> we need to improve these summaries, they are kind of wierd looking, and this date is way too long.
> also should we do list items so the summary is more concise?
> get astra,neon and fable to discuss about these summaries, i think they can be better than this

After the council: "1. invitation gets [no] summary row at all 2. do what fable wants. start doing this".

## What exists

- The card (`apps/web/src/components/thread-summary.tsx`): a paragraph, then rows "Label · words · day", each with its own Reply when `offersReply`, and a source link on a conversation of two or more messages. Labels: "To do", "{name} asks", "Question", "Date", "Decision", "Waiting on", "Overdue" (`itemLabel`). Every row's words are medium.
- `dueWords` prints a row's day unless the row's words hold the day's number anywhere ("Pay $17" with a due of the 17th loses its day).
- `said` (`reader.tsx:1353`): the reader's shown lines' words; a to-do the line already says is hidden in the card's view (`repeatsItem`, plan 210). Dates aren't checked.
- On the owner's invitation the same day is on screen four times: the subject, the reader's line, the sentence and the Date row ("Discovery meeting with Tristin Spruill, Thursday 17 December, 3–3:30pm CST").

## Design (card only: no prompt, schema or stored-data change; works on every stored card)

1. **No visible kind label.** A question ends in "?", a to-do starts with a verb. The kind stays as hidden text for screen readers (`sr-only`, the same words as today, so a screen reader hears "To do, Send the contract") and in Copy (`summaryText`, unchanged).
   - "Waiting on" stays, the one visible lead-in, muted.
   - Overdue moves into the row's when: "· overdue, Nov 13" (`summary.row.overdue`), muted like the other days.
   - `summary.kind.asks` leaves the screen: the source link names whose message it is (below).
2. **Weight by kind.** Medium on actions and questions (the reader's asks), regular on dates, decisions and waiting rows.
3. **Markers at two rows or more.** A small muted hanging marker in the card's inset, outside the words' edge, so the paragraph and every row's words keep one left edge (AGENTS.md alignment). One row has no marker. 6 px between rows when listed.
4. **One Reply per card.** When one visible row offers Reply (`offersReply`), Reply ends that row's line, as today. When two or more do, one Reply after the list, at the words' edge (it opened the same ordinary reply from each row anyway: `replyFromItem()` takes no argument).
5. **Source link.** On a conversation of two or more messages, the full source ("Yuki's message, Yesterday, 9:12 AM →", `messageSource`) on every row that has one, since no label names the person now. The short form (`messageSourceShort`, used only beside a named label) goes.
6. **A row's day in the reader's line's words.** `dueWords` speaks as the reader's line does (`datedDay`): "today", "tomorrow", "yesterday", the weekday within six days ("Thursday", "by Friday"), further the date ("Dec 17"). It stays quiet only when the row's words already name that day: the day's number **and** its month's name (en, es and the UI locale, long or short), or the weekday's name when it's within six days. "Pay $17" keeps its day.
7. **A date row the screen already shows is hidden** (in this view only; it stays in storage and in Copy):
   - **Against the reader's line:** a shown line above the card has the same day (the item's `due` equals the line's day, and the line shows a day) and the two share a meaning word, names aside (`meaningWords`, `sameWord`). Two things on one day both stay unless the words match. When the reader hides its lines ("Hide follow-ups") they're not shown, so the row comes back.
   - ~~Against the card's own text~~: dropped after the code review (below).
   - Nothing is matched against the subject in code (stage 2's prompt handles that). When unsure, it shows.
   - The existing rule for to-dos (`ASKED` + `repeatsItem`) stays as it is.
8. `said` becomes `{ text, day }[]`: each shown line's words and its day key (`YYYY-MM-DD`) when the line shows a day, else `null` (a promise with no day). A helper in `reader-items.ts` reads it from a `ReaderItem`.

On the owner's screenshot after stage 1: "Tristin asks ·" goes, and so does the Date row (the line above shows Thursday the 17th and shares "Discovery Meeting"; the sentence names 17 December too). "RSVP yes, no, or maybe?" stays (no label) with its Reply, and the sentence stays as long as it is: both are the prompt's, stage 2.

### Stage 2, for the record (its own plan, prompt 12 with the eval)

From the council, with the owner's answers: one sentence of 25 words that says what the body adds; a digest of three or more unrelated topics as two or three short lines inside `summary` (Fable, owner: yes), drawn as list lines then; short model-written dates; the subject not repeated; **an invitation gets no summary row at all** (owner, against Fable/Neon's "Answer the invitation"); no new `decision` rows; asks exempt from the repeat check in `validate`; the phone draws rows before prompt 12 ships. Stage 2 has to check what dropping the invitation's ask does to `summaryAsksNothing` (Needs you) before it ships.

## Tests

- **Unit** (`thread-summary-label.test.ts`, extended): `dueWords` keeps "Pay $17"'s day, is quiet for "Thursday 17 December" and "17 dic", speaks in `datedDay`'s words ("by Friday", "Dec 17", "tomorrow"), "overdue, Nov 13"; the hide helper: same day + shared word hides, same day + different words keeps (two things on one day), a line without a day never hides, the card's text naming day and month hides, naming only the number doesn't; the one-Reply rule (one row → on the row, two → once after the list, none → none).
- **Unit** (`reader-items` test): the line's day key for a dated line, a dated promise, a promise without a day.
- **e2e** (`summaries.spec.ts`, existing cases updated): no visible "To do"/"asks" label but the accessible text keeps it; two answerable rows give one Reply; a date row repeated by the reader's line is hidden and comes back with Hide follow-ups (merged into an existing scenario); the source link keeps whose message. The Spanish case reads the hidden kind.
- **axe** in light and dark on the card (existing `summaries.spec.ts` axe step).
- Setup's sample card (`packages/client/src/onboarding-sample.ts`) looked at in a screenshot.
- **Screenshots** light and dark of the invitation and a two-asks card; then the UI rating (plan 158): the reader is a rated screen.

## Perf and resources

Render-only. The hide helper runs per row over at most a handful of lines and words (no regex built per keystroke; month names from `Intl` cached per locale). No new state, no request, no timer.

## Out of scope

The prompt and its words (stage 2), the phone card (stage 2's prerequisite), the header, which mail gets a card, the reader's own line, the invitation's answer line.

## Revisions after the Codex review (plan critique, 12 points)

1. **One shared word isn't the same thing** ("Board meeting", "Dentist meeting"). Against a line above: two shared meaning words, or every one the shorter text has when it has only one. A name in both texts never counts ("Lunch with Tristin", "Call with Tristin").
2. **The day's own words never count** as shared meaning: month and weekday names (en, es, the UI's) and any word with a digit are left out of the comparison.
3. **A row that says more stays.** Against the card's text, every meaning word of the row but its names must be in the text, and every number but the day's (a time, "at 10"). "Lease signing at the notary, Thursday 19 March at 10" stays beside "The signing moved to 19 March".
4. **A day is named only as a date:** its number beside its month's name, in either order, "17 de diciembre", "December 17th"; a currency keeps its amount ("$17 December invoice" isn't the 17th); "December 3 and January 17" isn't the 17th of December. Near days by their own word ("today", "tomorrow"), a weekday only within six days.
5. **Overdue never disappears:** a to-do past its day whose words name the day says "· overdue" alone. The hidden kind is "To do", never "Overdue", so it's said once.
6. **Near days and Spanish:** `datedDay().near` is worded by `summary.row.today|tomorrow|yesterday`; "by" for a near day is its own key (`summary.row.byNear`, es "para hoy", "para mañana"), the others keep "para el jueves", "para el 17 dic".
7–8. **Which day a line shows:** no day key derived from the row (moved deadlines, a promise's needed day, travel's wall clock, an ask with a stored but unshown day). `said` carries each line **as drawn** (`readerLine`, `SaidLine.shown`), and the row's day is looked for in those words with the same date rule: whatever the line's rules for which day it shows, the card checks what the reader sees.
9. **The hide rule is tested at the component** (`preview-views.test.tsx`, the card from props with a real `due` and a line as drawn), not e2e: the fake model gives no `due`. Copy keeps every row (`summaryText` is given `all`, unchanged).
10. **Both views keep the same rows:** against the card's text, a row is hidden only when every text the card can show (the summary, and a since's) says it.
11. **Focus follows the one Reply** when it moves between a row and after the list (both carry `data-summary-reply`; a layout effect on its place refocuses it when it had focus and focus fell to the page). A render test fails without it.
12. **The source link can truncate its words** (`max-w-full`, the words in a `truncate` span); its accessible name stays whole.

## As built

- `apps/web/src/lib/summary-rows.ts`: `namesDay`, `shownElsewhere`, `replyPlace`, month and weekday names from `Intl` per locale set, cached.
- `apps/web/src/lib/reader-items.ts`: `SaidLine`, `saidLine` (task words and the line as drawn), `sharedMeaning`, `saysNothingMore`, `contentWords`.
- `thread-summary.tsx`: rows without a visible kind (`sr-only` "To do: "), "Waiting on" visible, medium on asks only, `list-disc` markers hung in the inset at two rows or more, one Reply (`summary-item-reply` on its row, `summary-reply` after the list), full source links, `dueWords` in `datedDay`'s words with "overdue". `itemLabel` and the short source are gone; `summary.kind.asks` and `summary.kind.overdue` removed; `summary.row.tomorrow`, `byNear`, `overdue`, `overdueBare` added (en, es).
- Screenshots of the owner's invitation with its stored summary, light and dark: `docs/design/desktop/explore/summaries/476-invite-light.png`, `476-invite-dark.png` (the Date row and "Tristin asks ·" gone; the RSVP row and the long sentence are stage 2's).

## Revisions after the Codex code review (12 findings)

1. **A past weekday hid a future row** ("Was due Thursday" for the 10th hid the 17th's), and a text naming another date counted. `SaidLine` carries the item's own day (`dayKeyOf(item.dueAt)`) and it must equal the row's `due`, as well as the line's words naming it; a weekday only names a day ahead (1–6 days); a text that gives a date names only that date.
2. **A matching line hid a row with a different time** ("Board meeting at 2 PM" beside "9:00 AM · Board meeting"). The row's numbers (times by their start, amounts with their currency, the date's own number left out: `numbersOf`) must all be in the line as drawn.
3–5. **The card's own text no longer hides a row.** Date and event from two sentences, a duration's digits read as a time, a capitalised place dropped as a name: each made the card-text rule hide a row with information. "When unsure, show" wins; the reader's line is the one source, and stage 2's prompt stops the sentence repeating the day. (On the owner's real screen the line above is there and hides the row.)
6. **Spanish "esta mañana" / "por la mañana"** isn't tomorrow: "mañana" counts as tomorrow only when not after la/esta/por/de/en.
7. **The line's own "Due" counted as a shared word.** Meaning is compared on the tasks' words (`SaidLine.text`), the day on the line as drawn (`shown`).
8. **A past question read "by Friday"** for last Friday. A past day beyond yesterday is worded by its date ("by Nov 20").
9. **Relative days go stale across midnight** while a card stays open: pre-existing (`dueWords` read the clock in render before this plan too); not changed here.
10. **Focus on a row that's hidden** fell to the page. Focus recovery covers any control in the card's panel: when the rows or the Reply's place change and focus fell to the page, it goes to the Reply, else the card's title.
11. **A wrapped source link** started 9 px right of the words: it hangs its padding (`-ms-2`) when it leads its controls, as Reply does.
12. **Tests that couldn't fail:** the e2e asserts the computed `list-style-type: disc`, every row's words on the paragraph's edge, and Reply's glyph (its svg) on that edge.

## Revisions after the Codex re-check (8 findings, all fixed)

- **Figures, not digits** (1–4, 6–7): `figuresOf` reads times with their half of the day ("9 PM" isn't "9:00 AM"; "at 9" matches either; "3:00pm" is "3 PM"; a range by its start), amounts whole ("$100" isn't "$100.50"), a room or count as a plain number (never an hour), ordinals ("17th December"), and any other day the row names ("Dec 17–18", "Dec 17 and Dec 18"): a row with a figure the line doesn't give stays.
- **A trip's day** (5): `SaidLine.day` is a dated item's own `dueDay` (its place's wall clock), a promise's from its `dueAt`.
- **A source link wrapped under Reply** (8): every control hangs its padding (`-ms-2`), with the gap between them widened to match, so whichever starts a line sits on the words' edge.

Review rounds stop here (two rounds, plan critique aside).
