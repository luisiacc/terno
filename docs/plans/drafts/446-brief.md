# Plan 446 brief: a versatile Ask (shared by every planner)

## The owner's request, verbatim

> our ai needs to be more versatile , i asked it to write a draft and it couldn't do it [screenshot: the ⌘K Ask bar, input "write a draft for an email for sam estrein saying we will give him an update this week", answered "Terno can't do that from a sentence. It can archive, delete, mark as spam, mark as read, star or move mail, one of these per sentence." with an "Ask AI: …" row under it].
>
> it needs to be way more versatile and do more stuff, it needs to be smart at it too, we could detect the type of question and change the model based on teh difficulty and change to a smarter orchestrator that upon that request it would have search the person we want to send the email, which one was the account of ours that wrote to it, and prepare an instruction to create a draft, and then use our existing drafting ai to do this, then redirect to a prepared draft with everything filled.
>
> like this and it should be smart enough to do a lot of stuff, we need a better/smarter implementation of this, our current orchestrator works with the current requests and it works very well, we need to maybe route harder ones to a better model like gpt sol for orchestating when that happens, we also need to give updates on the progress of the task when that happens since its going to take more time , and we don't want the user looking at a spinner for 10 seconds.
>
> the goal here is to make that flow not only do this but more stuff and we need to make it more versatile.
>
> you, get astra 6.3 and neon to think together and come up with a solid plan for getting this done, give yourselfes rounds of review until you agree on the best path here. feel free to tell each model to run its own experiments here for the planning with different models and orchestrators flows.
>
> lets take into account also money spend as our subscriptions are 15usd but hinking on lowering to 10usd.

## Who is planning

Three planners: Astra (GPT-6.3 Astra, Codex), Neon (Gemini 4 Neon) and Claude Opus 5.5, who coordinates and merges. Process: round 1 has Astra and Neon each write an independent draft. In round 2 each critiques the other's. Claude then merges them into `docs/plans/446-versatile-ask.md`, and rounds of review follow until all three agree.

## Ground rules (read `AGENTS.md` first; it overrides anything here)

- Checkout: `/Users/Luis/.t3/worktrees/emailclient/t3-77fcca84-43b06a4fbee38870` (branch `t3/versatile-ai-drafting`, current with main). **Plan only: change no product code, and make no commits.** Write only the file your task names, plus scratch files under `/tmp/terno-scratch/445-<yourname>/`.
- The plans in `docs/plans/` are why the code is the way it is. Most relevant: 131 (AI tasks base), 133 (AI drafting), 141 (Ask your mail), 143 (actions in plain English, which is where the refusal comes from), 165, 168 (no model choice), 270, 291 (prompt caching), 297/85 (Free and Pro), 362 (outage keeps the queue), 364, 365 (Ask model benchmark: Terra lost on real mail, so Ask stays Haiku+Sonnet and actions on Sonnet), 369 (Ask reads what it needs), 202 (OpenAI reasoning effort), 239 (no daily limits). Run `ls docs/plans` and grep for more.
- Code to read: `packages/ai/src/actions.ts` and `packages/core/src/writing/intent.ts`, which hold the refusal path; the Ask pipeline (find it from plans 141 and 369); the drafting AI (plan 133, and the "write in draft" of 163); how Pro routes through the relay; and the ⌘K Ask bar UI in `apps/web`.
- Owner rules that bind this plan (from memory; check them against the plans):
  - Never downgrade models to save cost. Pro+ tiers and limits can be switched server-side without an app update.
  - No new AI shortcuts. Checks never use AI.
  - No "Written with AI" labels.
  - Mail in Spam reaches no AI.
  - Composing is inline, never a modal.
  - No lazy loading.
  - No polling where an event exists.
  - Privacy (plan 97): mail goes only to the user's mail servers and the AI provider they chose.
  - Never auto-select local AI.
  - No undocumented provider behaviour: build only on what the docs state.
- Money matters. Pro is $15/mo and may drop to $10. Estimate the cost per request at each tier and the monthly cost for a heavy user, and show how a Pro user stays well under the price. Use current list prices; find them in the repo's pricing tables or the provider docs.

## Experiments (encouraged)

You may run real model calls to compare orchestrator designs and models: a cheap router or classifier versus one model doing everything; tool-calling agent loops versus plan-then-execute; Haiku, Sonnet, Sol, Terra and others as the orchestrator. Measure latency, the number of calls, tokens, dollars and correctness on a small set of representative requests that you write. Include the draft-for-Sam case, multi-step requests, ambiguous ones and ones that should stay on today's fast path.

- Use the existing eval harnesses where they fit (plans 299, 365, 369; `docs/` and memory mention `~/.terno-evals` and the fictional corpus in the repo). Prefer the fictional or demo corpus (plan 292).
- Set `TERNO_AI_LEDGER` to a fresh file under your scratch dir, and report the total spend. Spend is uncapped, but be sensible: a few dollars.
- Never print, log or copy a secret or key. Never touch `~/Library/Application Support/Terno*`.
- If you can't get keys or a harness working within a reasonable time, say so and reason from code and docs instead. Don't fake numbers.

## What every draft must cover

1. What exists today: the fast path, its models, its latency and why it refuses. Cite files.
2. The capability set the versatile Ask should cover, beyond the draft case: which intents and which tools (search people and threads, pick the sending account, draft, reply, forward, schedule or send later, remind, follow-up, filter or rule, category, summarize, answer, multi-step combinations). What it must refuse or confirm first, such as sending, deleting and bulk actions.
3. The architecture: how a request is routed (fast path vs. hard path), who decides, the orchestrator's tool loop, and how it reuses the existing drafting AI and Ask rather than duplicating them. It must fit the code's clean architecture. If a refactor is needed, say which.
4. Progress UX: what the user sees during a 5–15 s task (steps streamed as events, not polling); cancel; what they land on (the filled inline draft, opened in place); errors in plain English. Follow AGENTS.md's UI rules (BoardUI components, ≤100 ms motion, i18n in en and es).
5. Model routing and cost: which model at each stage and why, a cost table, and the impact on a $10 tier.
6. Tests and eval: unit, e2e and an AI eval set with pass criteria. Perf: the fast path must not get slower.
7. Staging: an order of atomic steps, and what is out of scope.
8. Open questions for the owner, kept few and real.

Keep it concrete and grounded in the code you read. Cite `path:line`.
