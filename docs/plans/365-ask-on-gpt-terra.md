# Plan 365: Ask on GPT Terra, measured

- **Status:** measured on plan 141's set and on a copy of the owner's real mailbox. Built: actions plan and check on Ask's answering model (Sonnet), and half an emoji never reaches the wire. Ask itself stays on Haiku + Sonnet.
- **Builds on:** plans 141 (Ask your mail), 143 (actions in plain English), 168 (routing), 202 (Terra on summaries).

## The request

> could we use gpt terra for it instead? lets do some benchmarks

> i want accuracy and ability to use tools and do stuff the user wants

## What exists

Ask is two calls (`packages/core/src/ai-routing.ts`): a planner writes the searches (`askPlan`: Haiku, or Luna on OpenAI), and Sonnet answers from what they find (`ask`, low effort). The planner never leaves the answer's provider (plan 141 §6), so Terra answering under Pro means OpenAI plans too. The "do stuff" half, actions (plan 143: archive, trash, move, mark…), runs on the planner, not on Sonnet. Terra costs $1 in, $5 out per million, against Sonnet's $2 and $10 (`scripts/ai-real/harness.ts`).

## What changed in the evals

- `ask.real.ts`: models by `TERNO_ASK_PLANNER` / `TERNO_ASK_ANSWERER` (`provider:model`), the answer's effort by `TERNO_ASK_EFFORT`, plan and answer times, and the app's second plan when the first search finds nothing (the eval skipped it, so it undercounted: today's setup went from 33 to 36–37).
- `actions.real.ts`: the model by `TERNO_ACTIONS_MODEL`.
- `vitest.real.config.ts`: `@terno/db` and `@terno/store/conformance`, which the Ask eval imports and the root doesn't declare.

## Results

Plan 141's 40 questions (synthetic mail, English and Spanish, 7 with no answer, one prompt injection), each setup run twice, with the app's retry.

| Planner + answer | Right | Cited | Plan median / p90 | Answer median / p90 | $ a run |
|---|---|---|---|---|---|
| Haiku + Sonnet (today) | 36, 37 | 36, 37 | 2.0 s / 5.9 s | 1.2 s / 1.6 s | 0.049 |
| Sonnet + Sonnet | 38, 35 | 38, 35 | 2.6 s / 5.2 s | 1.2 s / 1.5 s | 0.20 |
| Haiku + Terra | 37, 34 | 38, 35 | 2.0 s / 6.2 s | 1.7 s / 2.6 s | 0.052 |
| Luna + Terra (the app's OpenAI routing) | 35, 37 | 36, 38 | 4.0 s / 8.0 s | 1.6 s / 2.4 s | 0.057 |
| Terra + Terra | **39, 39** | **40, 40** | 5.3 s / 11.8 s | 1.7 s / 2.9 s | 0.15 |

A correction: `TERNO_ASK_EFFORT` sets Anthropic's `effort` only, and OpenAI reads `reasoningEffort`, so every Terra answer here ran at OpenAI's default (medium). The "Terra at medium" rows first reported were the same setup run again, not a different one.

- **Answering:** with the same planner, Terra and Sonnet can't be told apart (37, 34 against 36, 37), and Terra is about 0.5 s slower.
- **Planning is where Terra wins.** Almost every miss is a search that never finds the mail: "dentist" when the mail says Clínica Sonrisa and Dra. Vega, "gym" when it says FitClub, an English question about a Spanish mail. Terra's searches reach those; Haiku's and Sonnet's often don't. The price is time: 5.3 s to plan, 12 s at p90, against 2 s and 6 s today.
- **Invented specifics:** every flag in every setup is benign: a year added to a date ("30 November 2026"), "3pm" written "15:00", a weekday turned into its date. No setup made up a fact.

Actions (plan 143's 40 sentences, and the check that drops groups that don't fit), twice each. The first table ran the check without the app's destructive prompt and budget; the corrected run is below it.

| Model | Right action | Meaning | Future | Refused | Kept wrong mail |
|---|---|---|---|---|---|
| Haiku (today) | 34, 33 / 34 | 32, 30 | 33, 32 | 6 / 6 | 0, 1 of 6 |
| Luna | 34 / 34, then cut off | 31 | 27 | 6 / 6 | 0, 1 of 6 |
| Terra | cut off both runs | – | – | – | 1, 1 of 6 |
| Sonnet | 34, 34 / 34 | 33, 33 | 32, 32 | 6 / 6 | 0, 0 of 6 |

Terra's action plans run out of tokens: its hidden reasoning counts against `maxTokens`, and the planner's budget is sized for Haiku. As things stand, Terra can't do actions at all.

Corrected (the check as the app sends it: destructive prompt and `checkBudget`'s output budget):

| Model | Right action | Meaning | Future | Refused | Kept wrong mail |
|---|---|---|---|---|---|
| Haiku | 34, 34 | 32, 31 | 33, 33 | 6 / 6 | 0 of 6 |
| Luna | 34, 34 | 30, 31 | 29, 27 | 6 / 6 | 0 of 6 |
| Sonnet | 34, 34 | **33, 33** | 32, 31 | 6 / 6 | 0 of 6 |

With the app's own check prompt, no model kept wrong mail; the first table's slips came from the eval. Sonnet's gain is in meaning, one or two sentences of 40, steady across runs: small, not a safety gain.

## Real mail

The owner's installed Terno, as a copy (credentials, cloud sign-in, ops, the sync outbox and scheduled sends removed; the real profile never opened): 12 accounts, English and Spanish. `scripts/ai-real/ask-real-mail.real.ts` does it in phases:

- `questions`: samples 68 messages from the last two years (no spam, trash or drafts; one per sender and subject; at most a quarter per account; 60 % from people, not bulk), and Opus writes a question someone would ask and its answer from that message.
- `run`: the real `Backend` on the copy, with only Ask's two calls allowed out (every other job is refused), so the search, the retry and the prompts are the app's.
- `judge2`: Opus and GPT Sol grade each answer blind, against the expected answer *and* the text of the threads it cited, since the mailbox often holds a newer message than the one the question came from and the app answers from the newest.

| Planner + answer | Not found | Both judges: right | Both judges: wrong | Typical / p90 wait | $ a run |
|---|---|---|---|---|---|
| Haiku + Sonnet (today) | 5, 3 | 39, 40 | 9, 10 | 4.3 s / 6.3 s | 2.78 |
| Sonnet + Sonnet | 4, 6 | 37, 40 | 6, 10 | 4.6 s / 6.1 s | 2.95 |
| Luna + Terra | 7, 11 | 36, 39 | 4, 2 | 6.6 s / 9.5 s | 0.92 |
| Terra + Terra | 12, 15 | 35, 37 | 5, 2 | 8.1 s / 11.4 s | 1.45 |

- **The order flips on real mail.** Terra planning, the winner on plan 141's set, finds the least here: 12 and 15 of 68 come back "not found", against 3 to 5 today. Its searches are narrower on a big, noisy mailbox.
- **Claude answers more and says more.** It gets the most right, and also the most judged wrong, nearly all from claims nobody asked for: a sum across receipts, an extra instance, a detail from a neighbouring thread. Terra is more careful (fewer wrong) and misses more, at about twice the wait.
- **Real errors exist in every setup**, a few each: a credit total added wrong, a receipt said not to name the plan it names. Some "wrong" verdicts are the judges' (they took a UTC date for today; they saw the cited mail truncated).
- **Cost on real mail** is the answer's input: Terra's half-price input shows (a half to a third of today's cost a run).

## A bug the real mail found

Ask failed every time on one question (a birthday mail with an emoji): a clip by UTF-16 length cut the emoji in half, and Anthropic refuses a lone surrogate as invalid JSON (400, the whole request lost). Both transports now turn any lone surrogate into U+FFFD where the prompt is sent, JEV's message is repaired before its body is written, and plan 320's request key reads text as it's sent (01fa873dd, ef174d301). After the fix that question answered three times of three.

## Reading

- On this set, Terra planning and answering is the most accurate Ask (39 of 40 both times), at about twice today's wait and three times its cost on short mail. On real mail the answer's input dominates the cost, and Terra's input is half Sonnet's, so it would be closer to even.
- Forty questions is small: one question is 2.5 points, and two runs of the same setup differ by up to three. The planner finding is steady across runs; the answer comparison is not.
- What the user would feel most is the search, not the answer: a synonym-blind search is the common failure. Better planning (any model) or a search that matches meaning would lift every setup.

- On real mail the picture reverses: Terra's planning misses the most, and Haiku + Sonnet finds and answers the most. The synthetic set rewarded searching for synonyms; a real mailbox rewards searching wide.
- Sonnet's weakness is answering past the question. That is a prompt fix (answer what was asked; no totals or extra items unless asked), testable on this set.

## Decision so far

1. Done: actions plan and check on Ask's answering model (6a8f38e65). Under Pro or a Claude key that is Sonnet; the question-or-action call stays on the planner.
2. Ask stays on Haiku + Sonnet. Terra isn't more accurate on real mail, and it is slower.
3. Next, if wanted: the answer prompt keeps to the question (measured on this set, both judges), and the planner searches wider on synonyms and the other language.

## Reviews

- Codex on the actions move: five points, all fixed (the eval's destructive flag and output budget, its default model, a test pinning the question-or-action call to Haiku, only the client in use resolved per batch, the routing comments).
- Codex on the emoji fix: three points, all fixed (JEV's path, plan 320's key, exact OpenAI assertions).

## Spend

About $40 in all, on fresh ledgers in the session's scratch directory: $3 on plan 141's and 143's sets, $37 on real mail (the questions, eight runs, two judgings of each). Mail and results stay in the scratch directory, never in the repo.
