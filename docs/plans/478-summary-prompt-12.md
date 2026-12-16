# Plan 478: the summary says what the subject leaves out (stage 2, prompt 12)

- **Status:** built (prompt 12, both clients' rows); the phone card checked on a simulator (2026-12-16); the UI rating could not run, since the AI set's capture stops at ⌘J and the follow-up line (see "What was owed, done").
- **Builds on:** plan 476 (stage 1, the card), 241 (asks, not steps), 279 (rows first, since, version 11), 153 (facts), 202 (who acts).
- **Council:** Fable, Neon and Astra (`docs/design/desktop/explore/summaries/`); Fable's round 2 §4 is the source of these rules.

## The request

The owner, on a Google Calendar invitation: "we need to improve these summaries, they are kind of wierd looking, and this date is way too long. also should we do list items so the summary is more concise?" After the council: "1. invitation gets [no] summary row at all 2. do what fable wants." After stage 1: "do the stage 2 now fully".

## What exists

- Prompt 11 (`packages/ai/src/summarize.ts`): "summary" is one to three sentences; rows are the reader's checklist, every deadline or appointment a row "even when the summary names it"; row text under 15 words "keeping its deadline"; dates written long ("Friday 6 March"). Kinds asked: action, question, waiting, date, decision. Three worked examples.
- `validate` drops an action, question, waiting or decision row whose words the summary already holds (`repeats`); a date row is exempt (plan 279).
- On the owner's invitation prompt 11 wrote a sentence restating the subject, an invented question ("RSVP yes, no, or maybe?") for the calendar's own buttons, and a 74-character date row.
- The desktop card (plan 476) draws rows label-free and prints a row's day from `due`. The phone (`apps/mobile/src/ui/reader-ai.tsx`) draws `summary.summary` alone: no rows.
- What matters reads the summary: `summaryAsksNothing` drops a conversation from Needs you when its current summary has no action or question (from version 7); `summaryLine` shows its first sentence.

## Design

### Prompt 12 (the full prompt; the compact one keeps version 7's words)

1. **The sentence says what the body adds.** "summary" is one sentence of 25 words at most: who, what for, how much, why it changed. It makes sense without the subject but doesn't repeat the subject's title, date or time unless a later message changed them; the subject is shown above the card. A second sentence only for four or more messages, a disagreement, or a scam (the scam first). It never holds the reader's to-dos or questions (as today).
2. **A digest is lines.** Mail of three or more unrelated topics (a newsletter, a multi-item notice) gets two or three short lines in "summary", each a full sentence of 12 words at most, separated by a line break. An agenda, or a receipt's amount and arrival, are related: one sentence. No new field.
3. **A row names the thing; the app prints its day.** Row text under 10 words; it may keep a time or a range ("at 10", "3–3:30pm") and a condition, but when "due" has the day, the text leaves the day out. A row with no day keeps how the mail puts it ("before the meeting").
4. **Short dates.** In the sentence, a since or a row: the month's short name and the day ("Dec 17"; Spanish "17 dic"), a weekday only when the mail turns on it, the mail's own time and zone, no year unless the mail gives another year. A day goes in the sentence only when it's the news ("moved from Dec 12 to Dec 19") or no row has it. Still never "today", "tomorrow" or "next week" (`FADES`, `FLOATING` unchanged).
5. **An invitation makes no row** (the owner). A calendar invitation's own Yes / No / Maybe, its join link and its reschedule link ask nothing of the reader: no question, action or date row for the invitation or the event it books. A request written in the invitation's message by its sender ("please bring the Q4 deck", "send me the screenshots before Thursday") is still the reader's. A person's mail asking "can you come?" is a question, as today.
6. **No new `decision` rows.** The prompt stops asking for them; the kind stays in the schema's enum and in `SUMMARY_ITEM_KINDS`, so stored rows still read and draw (regular weight, plan 476).
7. **The worked examples** are rewritten to these rules: short sentences, rows without their day in the text, short dates; the scam example leads with the scam. The closing line keeps its words.

### `validate`

8. **Asks never drop as repeats** (Astra): actions and questions are exempt from `repeats`, as date rows are. A shorter sentence shouldn't take a row with it, and Needs you reads them. Waiting and decision rows keep the check. The ceilings stay: 800 / 400 / 200 characters, six asks, six dates, two waiting.

### The cards

9. **Desktop:** a summary of two or more lines (rule 2) is drawn as list lines with the rows' markers, on the same edge (`thread-summary.tsx`).
10. **The phone draws the rows** before prompt 12 ships (Fable): once a day lives only in its row, a phone card of the sentence alone would lose appointments. Under the sentence (or the digest's lines), the rows as the desktop draws them: no kind label (the kind said to VoiceOver), asks in medium, a marker at two or more, "Waiting on" the one lead-in, the day muted after the words. No Reply and no source link on the phone: its reader has its own reply bar and the message is below. The row's day words move to `packages/client` (`summary-rows.ts`: `dueWords`, `namesDay`, the month and weekday names), shared by both clients; the desktop's hide rules stay in the web app.

### What matters

11. **An invitation with no ask usually leaves Needs you, and that's right.** Needs you is mail where someone waits on the reader's reply; a calendar invitation is answered by the calendar's own buttons. What decides is unchanged and not the summary's alone (Codex's critique 6): `summaryAsksNothing` drops a conversation whose current summary has no action or question, an always-shown sender's mail stays regardless, and the dated reader (plan 204) adds the event as an "Invited: …" item when it is on and reads the message. A request in the invitation's message makes a row, and the conversation stays. No code in What matters changes; `SUMMARY_WHO_ACTS_SINCE` stays 7: version 12 keeps plan 202's rule.

### Version

12. `SUMMARY_PROMPT_VERSION` 11 → 12: a stored version 11 summary isn't reused when its conversation is summarized again; a card already made stays until then (as every bump). No schema change, no migration.

## Eval (real model, before it ships)

GPT Luna (what summaries run on), at the task's settings, on 102 conversations: plan 279's 96 (the panel's 42 with read flags, 54 fictional with a since boundary) and six new fictional ones in `synthetic/cards.jsonl` (two Google Calendar invitations, one with a request in its message and one moved; a Spanish one with a request; a friend's "can you come?"; a newsletter; a shipping notice). Prompt 11 and prompt 12, **two runs each**, judged by GPT Sol (`summaries-judge.real.ts`, plan 279's rubric; Claude judges favour Claude's cards, and Luna's runs move "rely" by up to 0.17).

Ships when, across both runs:
- **rely** and **rows right** don't fall beyond the runs' own spread; **concise** rises;
- **serious misses** and **serious wrong claims** don't rise beyond it;
- **cards that lose every ask** (an action or question in prompt 11's cards, none in 12's, both runs) are read by hand: each must be an invitation's buttons or a real non-ask;
- **length:** the sentence's median and 95th percentile words reported; a 95th percentile over 40 doesn't ship;
- **the six new cases** read by hand: no row for cards-001; the deck and the screenshots kept (002, 006) with no RSVP row; Maya's question kept (003); the newsletter as lines (004); no to-do for the shipping notice (005).

Spend on its own ledger (`/tmp/terno-ai/spend-p478.jsonl`).

## Tests

- **Unit** (`summarize.test.ts`): version 12; the prompt holds the sentence, digest, row, date and invitation rules and no longer asks for "decision"; an action or question the summary repeats survives `validate`, a waiting row doesn't; examples parse and follow the rules (no day in a dated row's text, sentence ≤ 25 words).
- **Unit** (`packages/client` `summary-rows.test.ts`): the moved day words and day naming (from plan 476's tests).
- **Unit** (phone, `reader-ai` render or its pure row model): rows drawn under the sentence, kind for VoiceOver, markers at two, digest lines.
- **Render** (`preview-views.test.tsx`): a two-line summary drawn as list lines on the rows' edge.
- **e2e:** `summaries.spec.ts` runs unchanged (the fake and the stub keep their shapes).

## Perf and resources

The same one call per summary; the prompt is about the same length (rules replaced, not added). The phone renders a handful of rows more. No new state.

## Out of scope

The compact prompt, which mail gets a card, the header, the reader's line, the invitation's answer line (plan 464/467), the hide rules (plan 476).

## Revisions after the Codex review

Codex (`codex exec -s read-only`) on the plan, 12 points, all taken:

1. **"Before Thursday" isn't "by Thursday".** A row keeps its day in its words when the mail puts the deadline as before or after it ("Send the screenshots before Dec 17"); the app's day words then stay out (`namesDay`).
2. **`due` is the day's only home, so it's checked.** `isDay` never throws (a month 13 was a `RangeError`) and a day that isn't one (Feb 30) is none; tested. Wrong or missing days are read by hand in the eval.
3. **Copy keeps the day.** Each copied row carries its day as a date that stays true where it's pasted ("To do: Bring the Q4 deck (Dec 17)"), not "by Friday"; none when its words give it (`dueDate`).
4. **A dated row never drops as a repeat**, whatever its kind: the shorter summary could otherwise take the only day with it. (The desktop's hide against a reader's to-do line, plan 210, compares the task and not the day; that's unchanged here and was so before.)
5. **The invitation rule says it comes first**, before the choice rule and the closing line's "every appointment", and a worked example shows it. An invitation whose body adds nothing: say who sent it and who else is on it.
6. **Needs you isn't the summary's alone**: rule 11 rewritten to say what decides (above).
7. **Date grammar:** a weekday goes before its date ("Thursday, Dec 17", which `FLOATING` accepts; "Dec 17 (Thursday)" it doesn't); a loose day the mail gives is written as the day it means or left out, never "this week".
8. **A since with a figure the summary lacks stays.** `alike` dropped "moved from Dec 12 to Dec 19" beside a summary that said only "to Dec 19"; now a number the summary doesn't have keeps the since. Tested.
9. **The digest's contract:** `clean` makes every break one `\n` (CRLF, `<br>`), drops blank lines and keeps a row on one line; the prompt puts the most important line first, which is what What matters' and People's `summaryLine` (the first sentence) shows. Tested.
10. **The phone's rows follow the desktop's order**: `newFirst` moved to `@terno/client/summary-rows` with the day words, and the reader passes its messages. The render test checks VoiceOver's label, the markers, the lines, a since's order and a stored decision row.
11. **The repeat exemption:** asks and dated rows are exempt in both prompts' answers (the compact prompt still asks for no repeats; keeping an ask it repeats costs nothing). The same row twice now takes one place, so a seventh distinct ask isn't pushed out; a question from the reader's own message still goes. The two tests that expected a repeated ask to go now test a repeated waiting row, and the fake's summary leaves its asks to their rows, as the prompt asks.
12. **The eval:** the prompt 11 runs were made before any code changed (their own validator); prompt 12's with its own. The judge now sees each message's recipients and list flag (it judges whose an ask is); both versions are judged by the same judge, on the ids both have. Asks lost or gained in either run are read by hand.

## Revisions after the Codex code review

Codex on the two commits, 12 findings; 11 fixed, each with a regression test that fails without it, and one declined:

1. **A friend's invitation with its own reply-by day** ("Can you come Dec 19? Let me know by Dec 12") was due the event's day: the question is due the day they want the answer by, else the event's day.
2. **The desktop hid a dated to-do behind a reader's line of another day** (plan 210's match compares words only): with prompt 12 its day was then nowhere. A dated to-do is hidden only by a line of its own day.
3. **Two people asking the same thing** were deduplicated into one row: the cited message is part of the key.
4. **An ask with a day that fades** ("Send the report this week") went with its row after the repair, which could take a conversation out of Needs you: an action or question keeps its row without the fading words ("Send the report"); other rows still go. The prompt says a fading day is left out, a condition kept.
5. **Rows of one message differing only by day** shared a React key on both clients (and the desktop's focus signature): the day is part of it.
6. **Prompt 12's system prompt is 35% longer** (9,395 → 12,656 characters), which took about 30% of an 8k window's room for mail. A window under 16k tokens now gets the three worked cards that teach the most (the lease, the invitation, the scam): at 8,192 tokens it keeps 83% of version 11's room for mail (10,428 of 12,540 characters; 81% with a since, 8,832 of 10,872), where all five cards kept 74% and 70%. `summaryBudget` says `lean`, the backend passes it as it does `compact`.
7. **"After Dec 17" isn't a deadline**: a day something can only start after stays in the words with `due` null (it would otherwise read "overdue" on its first allowed day). The invitation example's "before the sync" now has `due` null, as the rule for "before the meeting" says.
8. **A since lost to a date the summary lacked** when its numbers appeared there as other things ("from Dec 12" beside "at 12"): `alike` compares calendar dates ("Dec 12", "12 de diciembre") as well as figures.
9. **Copy kept "by Thursday" as it was**: only a date in the words ("Dec 17") stands in for Copy's date; a weekday doesn't.
10. **What matters' and People's line cut a digest at its first period** ("U.S."): a digest's line is its first line, whole (`summaryLead`).
11. *Declined:* **the phone's digest lines are three selectable texts**, not one run. Each is one fact, selected alone; one run can't hang a marker beside each wrapped line.
12. **Tests that didn't test their claim**: the e2e now measures a digest's lines against real rows' words in the page, and the phone test's view only exposes a label VoiceOver would read (`accessible`).

## Revisions after the Codex re-check

Codex on the fixes, 8 findings, all fixed with a regression test:

1. **Cutting a fading day could turn an ask around** ("Do not send the file until tomorrow" → "Do not send the file"; "pasado mañana" → "pasado"). Only a deadline at the very end of the ask is cut, alone or after "by", "before", "para", "antes de"; an ask with a "not", "until", "hasta", "after" or "pasado" in it is never cut, and goes as any row still wrong does.
2. **A one-word ask lost its row** ("Reply today", "¿Vienes mañana?"): what's left is kept when it says anything ("Reply", "¿Vienes?").
3. **An undated reader line carries a day inside it** and hid a dated to-do: a line stands in for a dated to-do only when it shows the day (`namesDay`), as for date rows.
4. **A row's own time or date** ("after Dec 17", "by 10 AM") was hidden behind a line without it: a line stands in for a to-do only when it gives every time and date the row's words do (`mayStandFor`, plan 476's `figuresOf`).
5. **The small-window figure compared two modes**: measured in the same mode, 83% and 81% (above); the test holds both.
6. **`datesIn` missed "Dec 19th" and a range sharing its month** ("del 12 al 19 dic", "Dec 12–19"); the tests now use sentences as alike as words go, so they fail without the dates.
7. **An ask that became another's twin once its day was cut** held a place: the rows are deduplicated and given their places again after the cut.
8. **The e2e measured boxes, not words**: it measures where the digest's and the rows' words start.

Review rounds stop here (plan 279's cap: what's left is rare).

## As built

- `packages/ai/src/summarize.ts`: prompt 12 (five worked cards, three for a window under 16k), the validator's changes above.
- `packages/client/src/summary-rows.ts`: a row's day words (`dueWords`, `namesDay`, `overdue`), Copy's date (`dueDate`), `newFirst`, `asksOfReader`, `summaryLines`; both clients.
- Desktop (`thread-summary.tsx`): a digest as list lines on the rows' edge, Copy with each row's date, the hide rule above (`mayStandFor`). Phone (`ui/summary-body.tsx`): the sentence or the digest's lines, then the rows.
- What matters and People lead with a digest's first line (`summaryLead`).
- The judge (`summaries-judge.real.ts`) sees each message's recipients and list flag, and is told the reader sees the subject above the card and each row's day beside it.

## What was owed, done (2026-12-16)

Both checks ran from a clean worktree at main's head, so no one's unfinished work went into a build.

**The phone card on a simulator** (a Release build, the sample mailbox, light and dark: `/tmp/terno-ai/478-phone-light.png`, `-dark.png`). The card draws as designed: the sentence, then the rows with markers hung inside the card's inset, an ask in medium weight, nothing named by kind. What it showed wrong was the offline demo model's words, which anyone looking around with sample mail reads: a sign-off, signature and quote header as one "To do", and the summary's sentence again as a date row (this plan keeps dated rows from being dropped as repeats, so the fake has to leave them out itself). Fixed in the fake (95d683203), then after Codex's review of that fix (675bc3662): it reads a message's own words with `withoutQuotes` (a reply under a quote had come back "No text." on 31 sample conversations), line by line; a fading date stays in the summary instead of becoming a row the checks drop; a date is said once when every sentence is a row, and asks alone leave "Ana wrote."; what's new is the reply's own first sentence. Codex's re-check of that (six findings, the last round): an ask or a date that can't be a row (a day that fades and isn't an ask's deadline at its end, the reader's own question) is said in the summary and always keeps a place there; greeting lines and everything from a sign-off down are left out, an unpunctuated line that says something isn't.

Also behind: the `thread_summary` request vector and the phone's copy of the vectors still held prompt 11 (`shared-requests.test.ts` failed at e043680db), and the phone's worker bundles still carried the catalogs from before plans 476 and 478 (65d990582, 95d683203).

**The UI rating** (`--screens ai`). The summary shots (`a01-summary`, with `-small`) were captured in both attempts. No round reached the raters: the capture stops at later AI states this series doesn't touch, so there are no scores.
- On real models (`ai-478-r01`, twice): ⌘J's second press never writes. The model asks back "Olivia isn't on this conversation" about the capture's fixed instruction ("…ask her to send the address of the cabin"), so `ai-strip` never shows.
- On the stand-in (`ai-478-s01`): the follow-up line with Nudge (`a09`) isn't reached in Sent.

Both are other features' problems and wait for their owners.

The capture's summary shot found one real bug on the card: a "Waiting on" row's source read "Lucas's message, 3:22 …" with room beside it. The source hangs into the row's edge (`-ms-2`), and a cap of 100% measured against a box that is the button less that margin cut 8 px of its words. The cap is now that box plus the margin (f764fda7c, with an e2e test that fails without it).

## Eval results

GPT Luna at the task's settings, 102 conversations, judged by GPT Sol; scores on the 100 conversations every run has (one prompt 12 card was cut off at the answer's ceiling, 1 of 612 prompt 12 cards over six runs; the judge failed to parse one). Spend $10.01 on its own ledger.

The first prompt 12 runs (v12a, v12b) fell on "whole accurate" (8.23 → 7.81) and "rely". Reading the losses: the judge didn't know the subject is shown above the card, and marked down every card that left the subject's title, day or time out, which is the owner's rule; and three real misses: a friend's dinner lost its day, a calendar's reply-by deadline vanished, rows dropped their time. The judge was told what the screen shows (both versions judged again), and the prompt was fixed: a friend's invitation is due by its reply-by day or the event's, a calendar's reply-by deadline goes in the summary, rows up to 12 words and never without a time the mail gives.

| | prompt 11 (a, b) | prompt 12 final (e, f) |
|---|---|---|
| rely | 8.38, 8.31 | **8.59, 8.52** |
| rows right | 8.59, 8.30 | **8.85, 8.75** |
| whole accurate | 8.57, 8.60 | 8.59, 8.73 |
| concise | 9.62, 9.51 | **9.79, 9.84** |
| since needed | 8.60, 8.70 | 8.43, 8.40 |
| serious wrong claims | 7, 15 | **6, 7** |
| serious misses | 60, 53 | **50, 45** |
| summary words, median / p95 | 32, 51 | **24.5, 41–43** |
| a sentence's words, p95 | 30–31 | **26** |
| rows / asks | 211–218 / 125–127 | 178–190 / 118–128 |

Every gate holds: rely and rows right rise, concise rises, serious wrong claims and misses fall; a sentence's 95th percentile is 26 words. "Since needed" is a little lower (0.24): a shorter since says less of what changed.

**Asks lost** (an action or question in both prompt 11 runs, in neither prompt 12 run), read by hand: vex-025, a calendar system's invitation with a reply-by deadline (the owner's rule: no row; prompt 12's summary says the deadline); cards-006's RSVP (by design; Pablo's screenshots kept); sam-6's thesis chapter (never asked of the reader; the answer key agrees); margaret-3's "call if the new time doesn't suit you" (an "if this happens" step, plan 241).

**The six new cases**, read by hand on every prompt 12 run: no row for the invitation (cards-001; prompt 11 gave it a 74-character date row); the deck and the screenshots kept with no RSVP row (002, 006); Maya's question kept, due her dinner's day in the final runs (003); the newsletter as three lines (004); no to-do for the shipping notice (005).
