# Plan 446 round 2: cross-critique and real mail

Read `446-brief.md` (the owner's request and the ground rules still apply), then both round-1 drafts: `446-astra.md` and `446-neon.md`.

## Where the drafts disagree

| Question | Astra | Neon |
|---|---|---|
| Task engine | One structured proposal, then deterministic local resolution (person, From account, source) and a handoff to the existing writer. No loop. Astra measured a loop doubling planning time with no gain in score. | A structured-JSON tool loop over the text-only relay (v2 tools reusing `ask.passages`). Scored 8/8 on Sol and on Sonnet. |
| First call | Keep today's planner prompt byte for byte for clear questions, since changing it measurably hurt Haiku's first-pass search recall (27/33 → 22–23/33). A three-way variant runs only on the rest, chosen by a local prefix test. | Extend `planAsk` to three ways (`question / bulk_action / task`) for everything. 24/24 routing, but retrieval recall was not measured. |
| Task model on Pro | Sonnet low: one provider through the whole request, and the relay route it already uses. | Sol low: 43% cheaper than Sonnet and a better p90. |
| Price | Keep $15 until real per-account spend is replayed. Reading mail dominates the cost. | $10 is viable: blended cost $4.52 a month, $3.77 with a $25 server-side guard. |

## The owner adds (2026-12-13)

> you may use a copy of my local installation if you want to test on real email

A scrubbed copy is at `/tmp/terno-scratch/445-realmail/mail/terno.db`, with `terno.db.contacts` and `terno.db.search` beside it. It has 15 Gmail accounts, about 36k messages, English and Spanish. Secrets, the cloud sign-in, AI key hints, ops, the outboxes and scheduled sends were removed. `scripts/ai-real/ask-real-mail.real.ts` and plan 365 show how the real `Backend` runs on such a copy with only the chosen AI calls allowed out.

Rules for real mail. These are hard rules.

- **Copy the copy first:** `cp -R /tmp/terno-scratch/445-realmail /tmp/terno-scratch/445-<you>/realmail`, so the two of you never open the same SQLite file. Delete your copy when you are done, because the disk has about 12 GB free. Never open `~/Library/Application Support/Terno*`.
- Nothing may reach a mail server (use `demoRegistry` or something equivalent, as the script does). Nothing is sent or scheduled. AI calls go only to Anthropic or OpenAI, the owner's providers.
- **No real mail content in the repo.** Your round-2 file is committed eventually, so it may hold numbers, rates, model ids and failure categories only. No names, addresses, subjects or quotes from the real mail. Keep the cases, outputs and per-case notes under `/tmp/terno-scratch/445-<you>/`.
- Use a fresh `TERNO_AI_LEDGER` under your scratch dir and report the spend. A few dollars is fine.

## What to do

1. **Critique the other draft.** Hold it to the code and to the owner's rules (no model downgrades, one provider per request where the code requires it, privacy, Spam, inline compose, no polling, clean architecture). Say what it gets right that you missed and what you would take from it, then what is wrong or risky, citing `path:line`. Be concrete, and limit yourself to the 12 points that matter most.
2. **Settle the disagreements with real mail**, as far as a few dollars allows:
   - **Task set:** build 30–40 realistic tasks from the mailbox itself. For example, take people the owner actually wrote to (from sent headers) and write "write to <first name or full name> saying …", "reply to <name>'s last email about <topic> saying …", "forward … to …", "remind me … about …", plus Spanish ones. Add a few that should stay questions and a few bulk actions. The ground truth (the right address, the right From account, the right thread) comes from the mail, not from a model. Include people with namesakes, and people the owner wrote to from more than one account.
   - Run **both engines** on the same tasks: Astra's proposal plus deterministic resolution, and Neon's tool loop. Run each on Sonnet low and on Sol low, plus one more arm if you think it matters. Measure the right recipient, the right From, the right source thread, the correct clarification when it's ambiguous, wrong actions (which must be 0), calls, tokens, dollars, and p50/p90 latency up to "draft opens" and "first word".
   - **Router regression:** run plan 365's real-mail question set (or a sample of 40 from your own mailbox questions) through today's planner versus the three-way planner(s). Measure first-pass hit recall and retries, not only routing labels.
   - You may divide the work so that you don't duplicate it, but each of you runs at least the engine comparison on your own share of the cases. Astra runs the odd-numbered cases and Neon the even, or each builds its own 20 cases.
3. **Update your position.** Where the evidence moved you, say so plainly. Where you still disagree, say what would change your mind.

Write it to `docs/plans/drafts/445-<you>-r2.md`: critique, real-mail results (aggregate numbers only), revised recommendation, and the points still in dispute. No product code, no commits.
