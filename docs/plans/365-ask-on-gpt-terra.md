# Plan 365: Ask on GPT Terra, measured

- **Status:** measured, nothing in the app changed. The owner decides.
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

Terra at medium for the answer (without the retry) scored as at low.

- **Answering:** with the same planner, Terra and Sonnet can't be told apart (37, 34 against 36, 37), and Terra is about 0.5 s slower.
- **Planning is where Terra wins.** Almost every miss is a search that never finds the mail: "dentist" when the mail says Clínica Sonrisa and Dra. Vega, "gym" when it says FitClub, an English question about a Spanish mail. Terra's searches reach those; Haiku's and Sonnet's often don't. The price is time: 5.3 s to plan, 12 s at p90, against 2 s and 6 s today.
- **Invented specifics:** every flag in every setup is benign: a year added to a date ("30 November 2026"), "3pm" written "15:00", a weekday turned into its date. No setup made up a fact.

Actions (plan 143's 40 sentences, and the check that drops groups that don't fit), twice each:

| Model | Right action | Meaning | Future | Refused | Kept wrong mail |
|---|---|---|---|---|---|
| Haiku (today) | 34, 33 / 34 | 32, 30 | 33, 32 | 6 / 6 | 0, 1 of 6 |
| Luna | 34 / 34, then cut off | 31 | 27 | 6 / 6 | 0, 1 of 6 |
| Terra | cut off both runs | – | – | – | 1, 1 of 6 |
| Sonnet | 34, 34 / 34 | 33, 33 | 32, 32 | 6 / 6 | 0, 0 of 6 |

Terra's action plans run out of tokens: its hidden reasoning counts against `maxTokens`, and the planner's budget is sized for Haiku. As things stand, Terra can't do actions at all. Sonnet is the only model that never kept mail that didn't fit a trash or spam request.

## Reading

- On this set, Terra planning and answering is the most accurate Ask (39 of 40 both times), at about twice today's wait and three times its cost on short mail. On real mail the answer's input dominates the cost, and Terra's input is half Sonnet's, so it would be closer to even.
- Forty questions is small: one question is 2.5 points, and two runs of the same setup differ by up to three. The planner finding is steady across runs; the answer comparison is not.
- What the user would feel most is the search, not the answer: a synonym-blind search is the common failure. Better planning (any model) or a search that matches meaning would lift every setup.

## Options for the owner

1. Keep Ask as it is and move actions to Sonnet: the only clear, steady gain here, and the part that throws mail away.
2. Run Ask on Terra (plan and answer): most accurate here, slower. Needs actions' token budget raised before Terra can plan them.
3. Before deciding, a harder benchmark on real mail (the demo mailbox, questions people ask) with the same five setups.

## Spend

About $2.50 in all, on fresh ledgers in the session's scratch directory.
