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
