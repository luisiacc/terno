# Plan 369: Ask reads what the question needs

- **Status:** planned.
- **Builds on:** plans 141 (Ask your mail), 162 (answers), 365 (Ask measured on real mail).

## The request

> yes plan and buld them, also not only for how much but also how many, and in general it should judge wether it needs to search on all or with a 30 limit is enough, also it should know if it should search more after getting the 30 limit, make it smart so it can answer any question withh the llm capacity

"Them" were the two fixes from plan 365's real-mail run: count a notice that arrived twice once, and read every matching receipt for a "how much" question instead of the 30 best.

## What exists

Ask is a plan, a search and one answer (`packages/backend/src/ask.ts`):

1. The planner (Haiku under Pro) writes up to a few searches, and says whether it's a question or a command.
2. Each search takes its 40 best threads; they merge by rank.
3. `readPassages` (`packages/store/src/ask.ts`) picks at most 30 messages (6 a thread until each thread had a turn), each its first 400 characters and 2,000 around the first word found, within about 24k tokens.
4. Sonnet answers. Counting and adding are the machine's (`<count>`, `<sum>`); `<shown>` says whether more matched, and the answer says "at least" when it did.

What goes wrong, from plan 365's run on the owner's mail ("How much did I add to my OpenAI API credit in December?"):

- One email arrived in two accounts (the same Message-ID in both). Both were shown and both were added.
- A $100 charge was never shown: the answer read what the 30-message page held.
- The 30 is fixed, whatever the question and whatever the model can read: a 200k-token model reads 24k tokens.

## Design

### 1. The planner judges how much to read

The plan gets `reach`: `"best"` or `"all"`.

- `"all"` when the answer depends on every message that matches: how many, how much in total, every time, how often, the first or earliest ever, a list of all, a comparison over time.
- `"best"` for a fact, a code, a date, where something stands: the best matches answer it.

The planner already reads the question to choose between a question and a command; this is one more field in the same call. A missing or unknown value is `"best"`, today's behaviour.

### 2. "All" reads every match the model can hold

With `reach: "all"`:

- Each search takes up to 400 threads instead of 40 (`ASK_ALL_THREADS`).
- `readPassages` takes every message the searches' predicates hold for, newest first, with no 6-a-thread turn and no 30 cap: up to `ASK_ALL_MESSAGES` (600), within the character budget.
- Each passage is shorter: the first 600 characters and 600 around the first word (`ASK_ALL_HEAD_CHARS`, `ASK_ALL_AROUND_CHARS`). A receipt says its amount near the top; a count needs only that the message is there. The same 4 MB read budget bounds the work.
- The budget comes from the answering model's window (`askBudget(contextTokens, fixedChars, reach)`): up to 120k input tokens for `"all"`. A window the provider doesn't report (`null`) is taken as 24k tokens, as today, except for the cloud providers, whose windows are all far larger (Anthropic, OpenAI, Terno AI): there, 120k.
- What doesn't fit is said as today: `<shown>` says more match, and the answer says "at least" and how far back it read.

Cost: a 120k-token question on Sonnet is about $0.24 of input, against $0.05 today. Only questions that need every match pay it.

### 3. One email is read once

Mail that reached two of the person's accounts is one email: the same Message-ID (RFC 5322, `messages.rfc_message_id`). `readPassages` takes the first of each Message-ID and skips the rest, in both stores (the passage io's `headers` returns it). A message with no Message-ID is never merged. Two notices with different Message-IDs stay two: two charges on one day are real.

### 4. The answer can ask for more

The answer model sees what was read and knows when it isn't enough. Before writing anything, it may answer only with:

- `<more>all</more>`: read every match, when it was given the best few and the question needs them all (`<shown>` says more match). Offered only when the reading wasn't already `"all"`.
- `<more>what to look for</more>`: search again, when what it was given doesn't hold the answer but other words would find it ("the dentist is Clínica Sonrisa in these replies"). The planner gets the words as a hint, with the searches already tried, and plans again.

The backend then reads again and asks for a new answer from the larger reading. At most one such round a question, so a question is at most 3 planning calls and 2 answers (today 2 and 1). The rules say when it's worth it; the prompt says whether it's offered (`<shown>` names what may be asked).

A `<more>` is honoured only when nothing of the answer was streamed yet: a tag after words is dropped like any other tag, and the words are the answer. Mail can't ask for more on the model's behalf in a way that matters: a round reads only more of the person's own mail, sends it only to the same provider, and is bounded to one.

While it reads, the page says so: the stream event gets `reading: n` (the messages being read), and the spinner line reads "Reading 214 emails…" instead of "Looking…". Only on the second round and on `"all"` readings, where the wait is longer.

### 5. Prompts

`ASK_PROMPT_VERSION` 9 → 10. The planner's rules get `reach`; the answer's rules get the `<more>` protocol and "a notice with the same amount, sender and day as another is still its own unless they're the same message". The `<shown>` line says which `<more>` is offered, if any.

## Tests

- `packages/ai`: `planAskTask` keeps `reach` and reads anything else as `"best"`; `answerFilter` reads `<more>` only at the start and holds it while it streams; `askBudget` for `"all"` (cloud with no window, a small local window, a reported large window); `answerPrompt` names what may be asked for.
- `packages/store` conformance (SQLite and IndexedDB): `"all"` reads every match past 30 and past 6 a thread, newest first, with the short passage; a Message-ID in two accounts is read once; none-Message-ID mail is never merged.
- `packages/backend/src/ask.test.ts`: `"all"` searches 400 threads a query; `<more>all</more>` reads again and answers again; `<more>words</more>` plans a third time with the hint; no second round after text streamed or after one round; `reading` events.
- `apps/web`: the spinner line with `reading`, in en and es.
- Perf: `ask-perf` gets an `"all"` reading of a 50k mailbox under the same limits (`load.perf.test.ts` / the Ask perf gate).
- Real mail (plan 365's eval): the same 68 questions, plus a set of counts and totals with exact answers, before and after.

## Perf

- Search: 400 threads a query instead of 40 is still one indexed page.
- Passages: up to 600 messages, but each read stops after its short window, and the 4 MB budget stops the whole. Measured in the Ask perf gate.
- Nothing runs unless a question is asked; the extra round is one bounded call.

## Out of scope

- Answering from more than one window (reading in batches and combining): 120k tokens is about 600 short passages, enough for a person's mail on one question. What doesn't fit is said honestly.
- "Search older mail" (the user's servers) keeps its 50 newest.
- Merging identical notices with different Message-IDs.

## Revisions after the Codex review

1. **A capped search never reads as complete.** Each search page says whether it stopped at its limit (`nextCursor`); `search()` returns that with the ids, and `<shown>` says more match when any page was capped, whatever the passages hold. Tested at the limit and one past it.
2. **Order is by date, not by id.** Backfilled mail can have a high id and an old date. `readPassages` reads every candidate's header first (`headers` is one indexed read in SQLite, memory in IndexedDB) and orders by date, then id. An "earliest" question over a capped reading is said as the earliest found: the answer rules already forbid saying nothing exists before the oldest seen.
3. **Duplicates go before the slots are spent.** Candidates are made one per Message-ID *before* any is taken, so a copy can't take a distinct receipt's place. Of two copies, one with text wins over one with only a snippet. Copies of a shown message don't count as omitted.
4. **Fitting is linear and sizes what's sent.** `fitAskPrompt` sizes each block once and drops from the end by subtraction (600 messages no longer re-serialize 600 times), and counts the `<shown>` line with its real `found` and `moreMatch`. An unknown window on a non-cloud provider stays as today; on a cloud provider an `"all"` reading has a finite 120k-token allowance.
5. **A long count fits.** `<count>` takes ranges of labels (`m1-m40 m45`), and an `"all"` answer gets 4,000 output tokens instead of 2,000. Tested with a 600-message range and a stop inside a tag.
6. **Citations survive the history.** `ASK_SOURCES_MAX` goes from 30 to 120; cited sources come before counted ones (they already do), and a citation past the cap is dropped and said as unlinked rather than left pointing nowhere. `askSpecifics` takes out citations by the answer's real source count, so `[100]` is a citation, not a number.
7. **Each amount names its message.** `<sum>` operands carry their label: `<sum>m1 120.50 + m3 80</sum>`. The check looks for each amount in its own message, so one `$100` can't stand for two, and the summed messages become sources like a count's. Unlabelled operands are still checked against all the material.
8. **Search older mail replays the reading.** A turn keeps its `reach` (SQLite `ai_turns.reach`, a shape-only column, v93; a field in IndexedDB; unknown or missing reads as `"best"`). `older()` reads locally with the turn's reach, and what the servers fetched still comes first, through the dedupe and the fit.
9. **The hint is untrusted data.** The `<more>` words are clipped to 200 characters, escaped like the rest of the planner's data, and given with the original question, which stays the question. A retry that comes back a command is ignored. The destination, the account gates and Stop are checked before each dispatch, as now, and every account read in either round stays a dependency of the conversation.
10. **`<more>` is the filter's.** `answerFilter` recognises a `<more>` only as the whole answer's start, emits nothing for it, and returns it as `more`; after any words it's dropped as a tag. One cancellation signal covers both rounds. A second round offers no `<more>`, and an empty answer is kept as not found, never an empty "answered".
11. **IndexedDB's candidate work.** Measured with `"all"` in the perf gate; the web build is low priority, and the gate decides whether its candidate sort needs slicing.
12. **The progress event reaches the page.** `reading` goes through the typed event, the listener in `apps/web/src/lib/ask.ts` and the running state; an e2e-free unit test drives the real listener, and a stale request's event is ignored.

## What the Codex code review changed

Fifteen findings; each fix has a regression test that fails without it (f8ccf83b4).

1. **A count's huge ids never loop.** `countLabels` takes only safe integers up to 100,000; past 2^53 `n++` stood still and froze the backend.
2. **Older mail never searches with another account's words.** A second round's hint can carry a word from mail; `older()` refuses a turn whose account's AI has gone off since (`errors.ai.askAccountOff`, en and es), before any server is asked.
3. **SQLite's match limit is reported.** `searchMessagesIn` limits rows before the full-text check; it now says when it reached the limit (`cut`), and the reading says more match.
4. **Older mail says when servers held more.** A server that stopped short, failed, or found more than the 50 fetched makes the reading capped, so the answer never calls it everything.
5. **Every match reads only matches.** An `"all"` reading no longer takes a thread's newest message when none of its mail matches (it moved to Trash, say).
6. **Reach is kept on every turn.** Not found, stopped and failed turns keep the reach too, so Search older mail after a count that found nothing reads every match.
7. **Older mail replays both rounds.** A turn's queries (the second round's first) are validated up to six, not cut at three.
8. **A hint that asks for every match reads the first searches that deep.** When the second plan says `"all"`, the original searches are run again at 400 threads before merging.
9. **An unoffered request costs nothing.** The filter gets the actual offer; a `<more>` of a kind not offered is dropped as a tag and what follows it is the answer, so no second reading or charge.
10. **The page waits for two rounds.** `ai.ask` waits 7 minutes (`ASK_RPC_TIMEOUT_MS`), and a page that gives up sends `ai.cancel`, so a retry never answers twice.
11. **What streamed is what's kept.** `ASK_ANSWER_MAX` is 20,000 characters, room for 4,000 output tokens.
12. **Citations agree while streaming and after a stop.** The stream uses the same 120 cap, and a stopped turn keeps the sources its shown numbers point at.
13. **An amount is its whole literal.** `0.1234` is one amount, never `0.123` and `4`.
14. **A bracketed number past the sources is a number.** `askSpecifics` exempts only `[1]`–`[n]` for the answer's own n sources, and the unlinked check ignores stray brackets.
15. **One date formatter per zone.** `materialOf` made an `Intl.DateTimeFormat` per message (about 28 ms for 600); one per zone is cached.
16. **Ids counted aloud aren't kept** (found on real mail, c11fd4dce). Despite the rule, Sonnet sometimes lists ids before a count ("Topaz Labs messages: m1-m12 and m14-m21 are from Topaz Labs…"); the old code did it as often. A sentence naming two ids, or a run, in words goes from the finished answer. The stream isn't touched, since it only grows; the kept turn replaces what streamed.

## Results on real mail (2026-12-09)

A copy of the owner's mailbox (plan 365's harness, `scripts/ai-real/ask-real-mail.real.ts`), Haiku planning and Sonnet answering, two runs each of the code before plan 369 (385ff9d2b, in a worktree) and after (f8ccf83b4). The cases have exact answers from the machine:

- **14 small counts**: 5–25 emails from one sender in a month or a year. The count is SQL over the copy, deduplicated by Message-ID.
- **14 long counts**: 31–114 emails, made with `TERNO_ASK_COUNT_MIN=31`.
- **12 totals**: Opus lists each charge, and the code adds them.

Grades are by number: right, right but hedged ("at least" with the true number), short ("at least" fewer), wrong.

| | before 1 | before 2 | after 1 | after 2 |
|---|---|---|---|---|
| Small counts right (+ hedged) | 6 (+4) | 6 (+4) | 8 (+4) | 8 (+5) |
| Long counts right (+ hedged) | 0 (+3) | 0 (+1) | 9 (+2) | 5 (+5) |
| Totals right (+ hedged) | 12 | 11 (+1) | 9 (+2) | 9 (+1) |

- **Long counts are what changed.** The old code read its best 30 and said "at least 10" of 31 BAC alerts, or "at least 27" of 114. The new code reads every match and gives the exact number in 10–11 of 14.
- **Most remaining "short" grades are the test's.** "How many from OpenAI" counts the display name "OpenAI" only, while the answers also count the mail OpenAI sends as "ChatGPT" (17 vs 14, 131 vs 110). "IusPro" in June stayed short (10–16 of 31). One run of "Practice test" planned no July date and found nothing.
- **The "wrong" totals are mostly the expected value's mistake.** For Voyage AI, the answer found all seven 2026 charges through the bank's card alerts and counted the receipts that duplicate alerts once: USD 1,383.94. The expected $452.75 came from the two receipts under the "Voyage AI" name. Payoneer once gave both payments without a total, because "what did Payoneer charge" reads as fees. The OpenAI-credit failure that started this (a receipt counted twice across two accounts) is what the Message-ID dedupe fixes.
- **No regression on plan 365's 68 questions.** They were judged by Opus and GPT Sol with the cited mail:

  | | after 1 | after 2 | plan 365 (1 / 2) |
  |---|---|---|---|
  | Right by both judges | 43 | 39 | 39 / 40 |
  | Not found | 3 | 2 | 5 / 3 |
  | Median time | 4.3 s | 4.4 s | the same |
- **Cost.** An aggregate question costs about $0.07 against $0.04, because it reads more. The evals spent $18.88: aggregates $1.19, baseline $2.96, after $5.89, the 68 questions $5.62, judges $3.21.

## Regression: a short list lost its codes (2026-12-13)

The owner asked "get me all the recent temu tracking numbers they have sent me, from december only, give me a list with the tracking codes only and the date". On 2026-12-08 (prompt v9, the best few) the answer listed seven codes. On 2026-12-13 (v10) the planner read "a list" as `reach: "all"`, the same eight shipping notices were found, and the answer said they held no code.

- **What happened.** Each `"all"` passage was its first 600 characters and 600 around the first word found. In Temu's notices that word is the sender's name, at character 72, inside the head, so the window added nothing past it: the passage ended at 1,200 and the code sits at about 1,234 ("El número de seguimiento asignado por GOFO es GFUS…"). Reading every match made eight emails shorter than reading the best few would.
- **The fix.** The short window is for a long read only. `readPassages` gives each chosen message its share of `maxChars` and sizes the window to it, from 600 up to the 2,000 the best few get. 600 messages in 384k characters still read 600 each (the perf gate's numbers are unchanged); eight notices in the same room read 2,000 each.
- **Tests.** A conformance case in both stores: three notices with the code past 1,200 characters and the searched word in the head, read with `"all"`, each passage holds its code (it fails without the fix). The 41-receipt case now states the budget that makes its windows short.
- **Codex's code review** (three findings, two fixed):
  1. *The gap counted.* A window apart from the head adds `\n…\n`, which the share didn't count: at 300 matches the total ran out and the last passages were clipped. The share now takes the gap off. Tested with 20 receipts whose windows stand apart: none is clipped.
  2. *Headers come first.* With a small local window, wider passages pushed a receipt out of the prompt at `fitAskPrompt`. The backend now passes each message's prompt cost (`ASK_MESSAGE_OVERHEAD_CHARS`, 720) as `messageOverheadChars`, and the window grows only into what's left: 1,300 a message less 720 keeps the short window. Tested in the same case.
  3. *Not fixed: a read past a 32 KB part.* `readUntilFound` reads until 2,000 characters past the word, and the window only needs about 1,000 past it, so a match just before a part's end reads one more part. That only matters when 4 MB runs out across dozens of long bodies. Stopping at the window's exact end would cut it short wherever quotes are removed after the word, so the read keeps its slack.
