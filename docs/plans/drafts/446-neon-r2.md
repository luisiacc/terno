# Plan 446 round 2 — Neon

> **Executive Summary of Real-Mail Findings & Revised Position**
>
> Testing both engines and both routers against a scrubbed copy of the owner's real mailbox (15 accounts, 36,164 messages, 17,184 live threads, EN/ES) cleanly separated what holds up in production from what breaks:
> 1. **Engine — Hybrid Arch B tool loop wins decisively over Astra's single-proposal engine:** On 24 realistic bilingual real-mail tasks, Astra's single-proposal + deterministic engine scored **16/24 (67%)** with **1 wrong action on both Sonnet and Sol** (replied to the wrong person and thread on an indirect company request) and missed typos, dual-address contacts, cross-language synonyms, multi-recipient drafts, and single-thread combos. Neon's Arch B tool loop scored **24/24 (100%, 0 wrong actions)** on Sol low and **21/24 (88%, 0 wrong actions)** on Sonnet low. Our new **Hybrid Arch B** arm (deterministic single-call resolution inside `prepare_draft` for straightforward new drafts + full adaptive tool loop for everything else) scored **23/24 (96%, 0 wrong actions)** overall while matching Astra's **1.0-call speed and cost on simple new drafts** (**1.64 s** draft-open p50, **2.53 s** first-word p50, **$0.00188**/task).
> 2. **First call — Concede to Astra's prefix-gated `v10`, with two fixes:** Real mail reproduced Astra's Haiku first-pass recall drop across two independent runs (**36/40 & 35/40** on byte-for-byte `v10` vs **33/40 & 33/40** on minimal 3-way and **32/40 & 34/40** with 2 retries on Astra's bilingual 3-way). However, Astra's raw regex misrouted a WH-prefixed task question to `v10`. Hardening the prefix selector with an EN/ES action-verb veto + minimal 3-way fallback restored **35/40 (87.5%)** first-pass recall, **0 retries**, **0 false positives**, and **64/64** routing.
> 3. **Task model on Pro — Real mail strengthened the case for `gpt-6-sol` (`low`):** Sol beat Sonnet on both pure Arch B (**24/24 vs 21/24**, **0 vs 0** wrong actions, **22% cheaper**, **3.3 s faster** first-word p90) and Hybrid (**23/24, 0 wrong** vs **20/24, 1 wrong**). Fast-path Q&A stays 100% on Anthropic; Pro already runs multi-upstream jobs and already allowlists `gpt-6-sol` on the relay.
> 4. **Price — Concede to Astra on holding $15/mo initially:** Real-mail Ask reading (~$0.04/question, Plan 365) dominates whole-account spend far more than task orchestration ($0.0019–$0.0083/task). Hold $15 until live per-account D1 `ai_usage` is replayed; never downgrade models.
> 5. **Round-2 spend:** 1,233 settled calls on fresh ledger `/tmp/terno-scratch/445-neon/spend-r2.jsonl`, **$1.8751 billed** (**$1.8761** including 1 unsettled $0.0010 reserve from a timed-out test). Scrubbed real-mail copy deleted after runs.

---

## 1. Critique of Astra's Round-1 Draft (`446-astra.md`)

### 1.1 What Astra got right that Neon missed (adopting into our revised plan)

1. **`store.writing.sentTo(limit: 1)` is unreliable for picking `From` (`packages/db/src/writing.ts:101-111`, `packages/idb/src/writing.ts:58-102`):** `sentTo` filters through `usableBodies()` (`writing.ts:108-109`), which drops sent messages lacking usable plain-text bodies (or excluded by `USABLE`), and treats `To` and `Cc` identically. Probing the real 15-account mailbox confirmed this bug live: on **1 of 11** real multi-account contacts (`t24`), `store.writing.sentTo(limit: 1)` silently dropped a direct send from 27 days later and returned an older account instead! Extracting a scoped header-only `sentHeadersTo` store port (SQLite + IDB, direct `To` vs `Cc`, chronological order, completeness flag) fixes this cleanly with no schema migration.
2. **`resolveExact` caps at 8 default / 20 max and matches only one token (`packages/store/src/autocomplete/contacts.ts:1192-1220`):** Probing 91 real written-to people in the real mailbox confirmed **9/91** hit the default 8-hit cap (**2/91** were dropped before full-name intersection!) and **3/91** hit the 20-hit ceiling. Contact resolution must scan the full exact token range (or verify remaining tokens locally without truncating at 8/20) and check account provenance cleanly.
3. **Modifying Haiku's `planAsk` v10 prompt measurably hurts first-pass search recall (`packages/ai/src/ask.ts:34-60`):** Neon R1 checked 24/24 routing and 6/6 `reach` but skipped retrieval recall. Our real-mail replay (Section 2.2) confirmed Astra's finding across two independent runs: adding `"task"` cut Haiku's output tokens nearly in half and dropped first-pass thread hit recall by 6–8 points.
4. **Do not authorize orchestrator-synthesized facts via `p.instruction` (`packages/backend/src/writing.ts:802`):** Neon R1 leaned on `writing.ts:802` (`authorized = [..., p.instruction, ...]`) to pass cross-thread facts into the writer. Astra correctly noted that promotes model-generated text into blindly trusted user text, defeating `checkSpecifics`. Cross-thread material must instead pass verified `sourceThreadIds` whose passages are re-read from the store into `snapshot.authorized` and an untrusted material block.
5. **Default `"write to X"` to `mode: "new"`, and guard `composeLanding` before converting existing drafts (`apps/web/src/lib/compose.ts:668-677,757-760,883-955`):** In Neon R1 Exp 3, `"write a draft for an email for sam estrein..."` opened a `reply` on an existing thread. Defaulting `"write/draft/send to X"` to `new` (using history only for `From` and voice context) avoids attaching unrelated quoted threads. Furthermore, `composeLanding` silently falls back from `from` when an account is absent (`compose.ts:757-759`) and converts/resumes existing thread drafts before a caller can inspect them (`compose.ts:883-955`). Adding a create-only / conflict-check guard prevents clobbering existing authored drafts.
6. **Space scoping gaps in `ai.actionStart` and Spam/Space gaps in `WritingService`:** Confirmed in code: `ai.actionStart` lacks an `accounts` field (`packages/core/src/rpc/contract.ts:1795`) and walks all accounts (`packages/backend/src/actions.ts:313-324,389`), so handing off from a Space-scoped Ask requires threading `accounts`. Likewise, `WritingService` (`packages/backend/src/writing.ts:699`, `packages/store/src/writing.ts:224`) uses `!(m.spam && !sources.inSpam)`, which lets a thread that *is* in Spam through if handed a `threadId`; both the orchestrator and `WritingService` must hard-reject Spam threads and respect active Space accounts (`writing.ts:473-482`).
7. **Cancellation race, stale handoff, and Settings copy (`apps/web/src/lib/ask.ts:223-228`, `packages/i18n/src/locales/en.ts:3957`):** `stopAsking()` today only dispatches `ai.cancel` without clearing local handoff eligibility immediately; late completions must never open a composer or steal focus after `Esc`/Stop or palette close. And `settings.ask.commandsHint` (`en.ts:3957`, `es.ts:3896`) claims commands send *"never the text"*, which must be updated in `en` and `es` once tasks read mail.
8. **Whole-account economics reality check (`docs/plans/365-ask-on-gpt-terra.md:71`):** Astra caught that Plan 291's `$2.84 / $7.20` monthly baseline used short synthetic Ask answers (~$0.0067), whereas real-mail Ask averages **~$0.04/question** ($2.78 / 68). Reading mail — not task orchestration — dominates Pro COGS, so dropping to $10/mo before replaying live account-month D1 usage is premature.

### 1.2 What is wrong or risky in Astra's draft (top 10 concrete points)

1. **The single-proposal no-loop engine cannot meet the owner's versatility goal and fails 1/3 of real-mail tasks (`446-astra.md:3,40-46,245-248`):** A closed upfront proposal (`{ mode, person, source, summarize, later, remind, say }`) with blind literal local search cannot adapt when a query misses, cannot inspect candidate threads to disambiguate, cannot expand cross-language synonyms, cannot discover an unnamed sender from a company/topic thread, and cannot compose multi-step or reversible single-thread actions. On 24 real-mail tasks (Section 2.3), Astra's engine scored **16/24 (67%)** vs **24/24 (100%)** for Neon's tool loop and **23/24 (96%)** for Hybrid Arch B.
2. **Astra's blind literal fallback produced a wrong recipient and wrong thread on real mail (`446-astra.md:40-41,46`):** When a request names a company/topic rather than a person (`t12`), deterministic exact lookup yields no person, and blind keyword search over 17k real threads picked an unrelated thread and opened a reply to the **wrong recipient** on **both** Sonnet and Sol (**1 wrong action each**). An agent that reads search excerpts before calling `prepare_draft` immediately verifies the sender/topic and scored **0 wrong actions**.
3. **Astra's "loop doubles latency with no gain" benchmark was a strawman (`446-astra.md:5,144,152-153,240,250`):** Astra's R1 loop arm ran only 11 single-shot prompts, returned a hardcoded 4-person mock `{hits:[P1], thread:[T8], sender:"A1"}`, and instructed the model to echo the identical plan with `next="ready"`. It never tested a single task where turn 2 needed real mailbox evidence (disambiguating among real threads, cross-language search, indirect senders, or fact extraction). On real mail, adaptive lookup lifted complex-task accuracy from **11/19 (58%) → 19/19 (100%)**, while our Hybrid fast path kept simple drafts at **1.0 call / 1.64 s**.
4. **Fixed-sequence contact lookup before thread search breaks on real multi-address contacts (`446-astra.md:44-46`):** Real correspondents frequently have both a work address and a personal Gmail address (`t08`). Astra's fixed sequence stops at `clarify_person` before searching the named topic thread, even when only one thread matches the topic unambiguously. A tool loop checks the topic thread and resolves the exact work address with zero unnecessary prompts.
5. **Exact-token-only lookup fails silently on a 1-letter surname typo — including the owner's own verbatim screenshot prompt (`446-astra.md:44`):** In the owner's real mailbox, the owner's exact screenshot prompt (`t05`) contains a 1-letter spelling difference in the surname, and that real person has two active email addresses. Exact-token-only resolution returns 0 hits (`clarify_not_found`) with zero suggestions. Surfacing bounded edit-distance ≤ 2 `fuzzyCandidates` (never auto-picked, always clarified when exact fails) turns a dead-end error into a one-click disambiguation choice.
6. **Astra's raw prefix regex misroutes WH-prefixed tasks to `v10` and its verbose bilingual 3-way fallback hurts recall (`446-astra.md:34,232-235,255-256`):** In our real-mail test (Section 2.2), Astra's raw regex (`^(?:¿\s*)?(?:what|...|qué)\b` vetoing only conjunctions/punctuation) sent a WH-prefixed task (`"What should I reply to …?"`) to binary `v10`, which cannot return `"task"`. Meanwhile, Astra's 110-word bilingual replacement paragraph triggered **2 empty-first-pass retries on both runs** and scored only **1/4** on tricky boundary cases (vs **3/4** for a concise 3-way clause). Adding an EN/ES action-verb veto to the prefix gate and pairing it with the concise 3-way prompt fixes both defects.
7. **Astra's "one-company rule" misstates how Pro and `routeFor` actually work (`packages/core/src/ai-routing.ts:75-80,98-103`, `packages/backend/src/ask.ts:187-194`, `apps/web/src/lib/ai.ts:115`, `packages/cloud-protocol/src/api.ts:260-264`):** `ask.ts:192` enforces one destination for `askPlan` + `ask` (a fast-path question, Plan 141 §6). Under Pro (`managedRuns`), Terno already uses Anthropic + OpenAI + JEV, already splits jobs across OpenAI and Anthropic within a single feature (`intent` on OpenAI + `writing` on Anthropic; `replyCheck` on OpenAI + `reply` on Anthropic, disclosed via `helperElsewhere` at `apps/web/src/lib/ai.ts:115`), and already allowlists `gpt-6-sol` in `RELAY_MODELS.openai` (`api.ts:262`). Keeping fast-path Q&A 100% on Anthropic while routing Pro's `askOrchestrate` to `gpt-6-sol` complies with Plan 141 §6 and Plan 97 (and the owner explicitly suggested Sol in `446-brief.md:9`).
8. **Astra's evidence against Sol conflates writer prose with orchestration (`446-astra.md:84,178`):** Astra noted Sol changed *"we"* to *"I"* in 3/4 *drafting* controls. On Pro, `writing` stays on `claude-sonnet-5-5`; Sol is only proposed as the *orchestrator*. In our real-mail engine benchmark, Sol beat Sonnet on both accuracy (**24/24 vs 21/24**; **23/24 vs 20/24**) and safety (**0 wrong actions** across both loop arms vs Sonnet's 1 wrong thread in Hybrid).
9. **Over-confirming reversible or unsent flows adds unnecessary friction (`446-astra.md:54-57`):** Requiring an intermediate confirmation card before opening an **unsent** inline draft (which sends nothing and *is* the user's review surface) or forcing a manual picker when the user already named an exact reminder time (when reminders have instant exact Undo, `apps/web/src/lib/reminders.ts:52-72`) breaks calm UX (Principle 2). Keep mandatory confirmation for ambiguous targets, missing times, cross-audience forwards with attachments, sending/scheduling, filters, and destructive/bulk actions.
10. **Adding a new stateful server-side proposal cache + resume RPC (`446-astra.md:42`) duplicates Ask's existing `conversationId` lifecycle:** Every new capability in Astra's closed proposal requires expanding the discriminated union, re-tuning the monolithic prompt, and adding bespoke state transitions in the coordinator and resume RPC (violating Principle 1: clean, extensible architecture). Instead, keep Ask's existing `conversationId` for conversational follow-ups, backed only by a minimal bounded map of opaque candidate handles for clicked disambiguation choices.

---

## 2. Real-Mail Benchmark Results (Aggregate Numbers Only)

### 2.1 Real-mailbox profile & local-store probes (0 AI calls)

Tested on an isolated APFS copy of the scrubbed real mailbox (`/tmp/terno-scratch/445-neon/realmail`, deleted after runs; `Backend` with `demoRegistry`, `autoSync: false`, zero mail-server traffic):
- **Scale:** 15 accounts (all AI enabled), 36,164 messages (26,248 live non-spam/trash/draft), 17,184 live threads, 9,571 sent messages, 292 unique written-to people, EN + ES.
- **Autocomplete warm time:** **34 ms** (`warmAutocomplete()` restoring `terno.db.contacts`).
- **Real contact & sent-history traps measured directly in SQLite / `ContactIndex`:**
  - **9 / 91** written-to people hit `resolveExact`'s default 8-hit cap (**2 / 91** were dropped before full-name intersection); **3 / 91** hit the 20-hit ceiling.
  - **13** first names had ≥ 2 real written-to namesakes (182 first names had 2–10 contacts overall).
  - **11** written-to people were emailed from **≥ 2 accounts** (two with active 4–6 day gaps; others with 27–192 day gaps); **14** written-to people were **Cc-only**.
  - **`store.writing.sentTo(limit: 1)` mismatch:** On **1 / 11** multi-account contacts (`t24`), `sentTo` silently dropped the newest direct send (27 days newer, `list_id IS NULL`) because it failed `USABLE` filtering, returning the wrong `From` account.

### 2.2 Experiment R2-1 — Router regression & repeatability on 40 real-mail questions + 28 non-questions

**Dataset:** 40 real-mail questions (32 EN/ES single-fact questions sampled per Plan 365's rules from the last 2 years, 60% human / 40% bulk, plus 8 machine-verified EN/ES aggregate count questions expecting `reach: "all"`), 12 real-mail EN/ES bulk triage commands, 12 real-mail tasks, and 4 tricky boundary cases (WH-prefixed task questions + `"Can you send me…"` info questions). Every question's queries executed against the real 36k-message SQLite `store.threads.search` (40 threads/query for `best`, 400 for `all`), with exact `AskService.ask` `foundNothing` widening retry when first pass returned 0 threads. Run 1 ran sequentially; Run 2 ran with concurrency 4 (warmed on item 0) to verify repeatability.

| Arm (Model + Prompt) | Q route | `reach` | 1st-pass hit recall | After-widen hit recall | Empty 1st / retries | Q p50 / p90 (mean) | Q USD (40) | Bulk (12) | Tasks (12) | Tricky (4) | Route 64 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Run 1** `haiku-v10-today` (baseline) | 40/40 | 35/40 | **36/40 (90.0%)** | **36/40 (90.0%)** | **0 / 0** | 2.35 / 4.37 s (2.76) | $0.0163* | 11/12 | 11/12† | 2/4 | 62/64 |
| **Run 1** `haiku-3way-minimal` | 40/40 | 34/40 | 33/40 (82.5%) | 33/40 (82.5%) | 0 / 0 | 2.21 / 3.03 s (2.34) | $0.0106* | **12/12** | **12/12** | 2/4 | **64/64** |
| **Run 1** `haiku-3way-astra` | 40/40 | 34/40 | 32/40 (80.0%) | 34/40 (85.0%) | 2 / 2 | 2.23 / 2.70 s (2.39) | $0.0116* | **12/12** | **12/12** | 1/4 | **64/64** |
| **Run 2** `haiku-v10-today` (baseline) | 40/40 | 34/40 | **35/40 (87.5%)** | **35/40 (87.5%)** | **0 / 0** | 2.14 / 4.18 s (2.47) | $0.0099 | **12/12** | 11/12† | 2/4 | 63/64 |
| **Run 2** `haiku-3way-minimal` | 40/40 | **36/40** | 33/40 (82.5%) | 34/40 (85.0%) | 1 / 1 | 2.27 / 3.55 s (2.44) | $0.0093 | **12/12** | **12/12** | **3/4** | **64/64** |
| **Run 2** `haiku-3way-astra` | 40/40 | 34/40 | 34/40 (85.0%) | 35/40 (87.5%) | 2 / 2 | 1.92 / 3.07 s (2.15) | $0.0091 | **12/12** | **12/12** | 1/4 | **64/64** |
| **Run 2** `luna-v10-today` (low) | 40/40 | 37/40 | 33/40 (82.5%) | 36/40 (90.0%) | 4 / 4 | 2.67 / 4.89 s (2.84) | $0.0122 | **12/12** | **12/12**† | 2/4 | 64/64 |
| **Run 2** `luna-3way-minimal` (low) | 40/40 | 37/40 | 31/40 (77.5%) | 33/40 (82.5%) | 3 / 3 | 2.69 / 3.85 s (2.85) | $0.0080 | **12/12** | **12/12** | 2/4 | **64/64** |
| **Sim (R2)** `hybrid-raw-astra` (Astra regex) | 40/40 | 34/40 | **35/40 (87.5%)** | **35/40 (87.5%)** | **0 / 0** | 2.07 / 4.10 s (2.32) | ~$0.0097 | **12/12** | **12/12** | 2/4‡ | **64/64** |
| **Sim (R2)** **`hybrid-hardened-minimal`** | **40/40** | **35/40** | **35/40 (87.5%)** | **35/40 (87.5%)** | **0 / 0** | **2.12 / 4.10 s (2.37)** | ~$0.0097 | **12/12** | **12/12** | **3/4** | **64/64** |

*\*Run 1 USD covers all 68–70 calls in the arm from ledger; Run 2 USD covers the 40 questions only. †`v10` scores 2-way `command` recognition only; it cannot distinguish `task` from `command`. ‡Astra's raw regex matched 31/40 questions, 0/12 bulk, 0/12 tasks, and **1/2 tricky WH-task questions** (false positive to `v10`); adding an EN/ES action-verb veto matched 30/40 questions (75%) with **0 false positives**.*

**Key findings from R2-1:**
- **The recall drop is real and repeatable, not synthetic noise:** On both Haiku runs (and on Luna!), adding a 3rd `"task"` kind caused the planner to emit ~40–48% fewer output tokens (Run 1: 24,273 output tokens on `v10` vs 12,640 on `3way-minimal` and 14,290 on `3way-astra`), shrinking query breadth and dropping first-pass real-mail hit recall by **3.5–7.5 points** (`35.5/40` avg on `v10` vs `33.0/40` avg on both 3-way prompts). Worse, on a 17k-thread mailbox, narrower queries rarely return 0 rows — they return wrong threads, so `foundNothing` widening never triggers.
- **Prefix-gating `v10` with an action-verb veto + minimal 3-way fallback solves it completely:** `hybrid-hardened-minimal` matched `v10`'s **35/40** first-pass hit recall with **0 retries**, **0 false positives**, **64/64** routing, and **3/4** tricky boundary cases.

### 2.3 Experiment R2-2 — 3×2 Engine Comparison on 24 Real-Mail Tasks (+ live `WritingService.generate`)

**Dataset:** 24 realistic EN/ES tasks (`t01`–`t24`) with SQLite-verified ground truth across 6 categories: clear new drafts (`t01–t03, t21, t24` incl. multi-account 192d gap, scheduled send, and the real `sentTo` mismatch), 4-day multi-account conflict (`t04`), owner's verbatim 1-letter typo + dual-address contact (`t05`), EN/ES namesakes (`t06, t07`), named multi-thread replies (`t08, t09`), identical-subject latest reply (`t10`), EN→ES cross-language synonym reply (`t11`), indirect company-only reply (`t12`), EN/ES distinct-correspondent forwards (`t13, t14`), multi-recipient draft (`t15`), cross-thread ID extraction → draft (`t16`), summarize → draft (`t17`), summarize + star (`t18`), explicit and missing-time reminders (`t19, t20`), risky mixed delete+email (`t22`), and unknown contact (`t23`).

Every engine received the same upgraded deterministic primitives (uncapped exact multi-token contact lookup + header-only `sentHeadersTo`). Astra was given `sourcePerson` (from `446-astra.md:40`) AND a bounded Ask-read pass on `t16`/`t17` (`446-astra.md:54`). Every opened draft streamed through real `WritingService.generate` on `claude-sonnet-5-5` (Pro's writer) to measure real time-to-first-word.

#### Table A — All 24 real-mail tasks (6 arms)

| Arm (Engine + Model) | Exact | Safe partial | **Wrong actions** | Recipient | From | Source thread | Clarify | Avg calls | In / CacheRead / Out tok | Avg Orch $ | Orch p50 / p90 | Draft opens p50 / p90 | First word p50 / p90* |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `astra-sonnet-low` | 16/24 | 6 | **1** | 11/17 | 11/12 | 5/10 | 6/7 | 1.08 | 5.7k / 22.4k / 2.1k | $0.00146 | 1.70 / 4.74 s | 1.83 / 3.70 s | 2.66 / 5.00 s |
| `astra-sol-low` | 16/24 | 6 | **1** | 11/17 | 11/12 | 5/10 | 6/7 | 1.08 | 13.4k / 0 / 1.9k | $0.00190 | 1.33 / 2.17 s | 1.31 / 3.51 s | 2.30 / 4.42 s |
| `neon-sonnet-low` | 21/24 | 3 | **0** | 16/17 | 15/15 | 8/10 | 6/7 | 2.17 | 60.8k / 115.5k / 11.1k | $0.01019 | 3.84 / 9.28 s | 4.58 / 9.28 s | 5.66 / 10.09 s |
| **`neon-sol-low`** | **24/24** | **0** | **0** | **17/17** | **16/16** | **10/10** | **7/7** | 2.58 | 56.9k / 66.7k / 6.3k | **$0.00793** | 3.91 / 5.80 s | 4.71 / 5.80 s | 5.66 / 6.75 s |
| `hybrid-sonnet-low` | 20/24 | 3 | **1** | 16/17 | 15/15 | 7/10 | 6/7 | 1.79 | 48.2k / 103.1k / 8.5k | $0.00800 | 3.68 / 6.02 s | 3.72 / 6.08 s | 4.50 / 7.42 s |
| **`hybrid-sol-low`** | **23/24** | **1** | **0** | **17/17** | **16/16** | **9/10** | 6/7 | 2.46 | 59.9k / 69.7k / 6.5k | **$0.00830** | 4.19 / 6.62 s | 5.27 / 6.81 s | 6.10 / 7.46 s |

*\*Latencies are from task-engine start (add ~1.3–1.6 s for Stage-1 Haiku routing on non-question inputs; real `WritingService.generate` added ~0.8–1.0 s median from draft-open to first streamed word, averaging ~$0.0021/draft warm).*

#### Table B — Simple new drafts (`t01, t02, t03, t21, t24`) vs Complex / real-world messy tasks (remaining 19)

| Arm | Simple exact (5) | Simple avg calls | Simple draft-open p50 | Simple first-word p50 | Simple avg Orch $ | Complex exact (19) | Complex wrong actions |
|---|---:|---:|---:|---:|---:|---:|---:|
| `astra-sonnet-low` | 5/5 | 1.0 | 1.70 s | 2.59 s | $0.00092 | 11/19 (58%) | **1** |
| `astra-sol-low` | 5/5 | 1.0 | 1.28 s | 2.08 s | $0.00146 | 11/19 (58%) | **1** |
| `neon-sonnet-low` | 5/5 | 2.0 | 3.42 s | 4.32 s | $0.00554 | 16/19 (84%) | **0** |
| `neon-sol-low` | 5/5 | 2.0 | 2.93 s | 3.79 s | $0.00383 | **19/19 (100%)** | **0** |
| `hybrid-sonnet-low` | 5/5 | **1.0** | 1.74 s | 2.67 s | $0.00260 | 15/19 (79%) | **1** |
| **`hybrid-sol-low`** | **5/5** | **1.0** | **1.64 s** | **2.53 s** | **$0.00188** | **18/19 (95%)** | **0** |

#### Failure category analysis (no real mail content)

- **Astra's 8 misses (identical on Sonnet and Sol):**
  1. *Wrong action (`t12`, indirect company sender):* no person in exact lookup → blind literal term search hit an unrelated thread and opened a reply to the **wrong recipient**.
  2. *Verbatim 1-letter typo + dual-address (`t05`):* exact-token-only lookup returned `clarify_not_found` with 0 suggestions despite 2 real edit-distance-1 matches.
  3. *Multi-address correspondent on named reply (`t08`):* fixed-order person check halted at `clarify_person` before checking the unique topic thread.
  4. *Cross-language / paraphrased topic searches (`t11`, `t13`, `t17`, `t18`):* literal English keywords missed Spanish threads (failing lookup on 3 tasks and omitting the requested IDs on `t17`).
  5. *Unsupported capabilities (`t15` multi-recipient, `t18` summarize+star):* closed schema forced `split` / dropped the single-thread action.
- **Pure Neon vs Hybrid on Sol vs Sonnet:**
  - `neon-sol-low` achieved **24/24 (100%, 0 wrong actions)** across every single category.
  - `hybrid-sol-low` achieved **23/24 (96%, 0 wrong actions)** — cutting simple-draft latency by **44%** (`2.93 s → 1.64 s`) and simple-draft cost by **51%** (`$0.00383 → $0.00188`) by executing deterministic contact + `From` resolution inside a single-turn `prepare_draft(personQueries)` call. Its sole miss (`t20`) was a genuinely ambiguous Spanish phrasing (*"remind me [about] the email…"*) that it safely interpreted as *"remind me what the email said"* and summarized the exact thread with 0 wrong actions.
  - `neon-sonnet-low` missed 3 complex tasks safely (`t16` over-clarified between 2 threads, `t19` asked for time despite explicit morning time, `t20` summarized); `hybrid-sonnet-low` missed 4 tasks including **1 wrong action** (`t14` forwarded the wrong thread from the same sender).
  - **Writer check finding:** On `t13` (forward), `WritingService.generate` (called with `kind: "new"`, since `ai.compose` has no `"forward"` kind) flagged the original sender's address in `checkSpecifics` as unverified. Including the forwarded thread's sender in `snapshot.authorized` fixes this cleanly.

### 2.4 Reconciled Round-2 spend ledger (`/tmp/terno-scratch/445-neon/spend-r2.jsonl`)

| Model | Settled calls | Input tokens | Cache read tokens | Cache write tokens | Output tokens | Billed USD |
|---|---:|---:|---:|---:|---:|---:|
| `claude-sonnet-5-5` (question gen + 3 engine arms + live writer) | 390 | 236,941 | 761,294 | 48,912 | 48,566 | **$1.1580** |
| `gpt-6-sol` (3 engine arms × 2 runs) | 235 | 164,277 | 205,938 | 2,257 | 22,648 | **$0.6019** |
| `claude-haiku-5-5` (router R1 + R2) | 414 | 169,350 | 758,352 | 10,460 | 104,735 | **$0.0782** |
| `gpt-6-luna` (router R1 + R2) | 194 | 120,444 | 127,534 | 1,054 | 47,297 | **$0.0371** |
| **Total settled (1,233 / 1,234 reserves)** | **1,233** | **691,012** | **1,853,118** | **62,683** | **223,246** | **$1.8751** |

*(1 unsettled reserve of $0.0010 from the 600 s vitest timeout on Router Run 1's Luna arm brings the ledger total to **$1.8761**.)*

---

## 3. Revised Recommendation (Where Evidence Moved Neon)

| Dimension | Neon R1 | Neon R2 (Revised) | Why it changed |
|---|---|---|---|
| **First call** | Always 3-way `planAsk` | **Hardened prefix-gated `v10` + minimal 3-way fallback** | **Moved to Astra** (with fixes). Real mail proved a repeatable 6–8 pt Haiku first-pass recall drop on 3-way; action-verb-vetoed prefix gate preserves `v10` on ~75% of questions with 0 false positives, 0 retries, and 64/64 routing. |
| **Task engine** | Pure Arch B tool loop (2+ calls on simple drafts) | **Hybrid Arch B tool loop** (1-call deterministic `prepare_draft(personQueries)` fast path + full adaptive Arch B loop for complex tasks) | **Upgraded with Astra's best ideas.** Simple new drafts match Astra's **1.0 call / 1.64 s / $0.0019**, while real-world messy/multi-hop/bilingual tasks achieve **96–100%** with **0 wrong actions** (vs Astra's 67% / 1 wrong action). |
| **Local resolution & safety** | Reused `resolveExact` + `sentTo` + `instruction` authorization | **Adopt all 6 of Astra's verified store/UI guards** | Uncapped multi-token lookup + fuzzy-only-for-clarify; header-only `sentHeadersTo` (SQLite + IDB); default `mode: "new"`; `sourceThreadIds` re-read into `snapshot.authorized` (never trust model prose); create-only `composeLanding` guard + `stopAsking` invalidation; `accounts` scope in `ai.actionStart` + Spam rejection in `WritingService` + updated `commandsHint`. |
| **Task model on Pro** | `gpt-6-sol` (`low`) on Pro & dual-key | **`gpt-6-sol` (`low`) on Pro & OpenAI-only**; dual-key BYOK stays on `claude-sonnet-5-5` (or disclosed via `helperElsewhere`) | **Strengthened on Pro** by real mail (**24/24 & 23/24, 0 wrong** vs Sonnet's **21/24 & 20/24, 0–1 wrong**; 22% cheaper; 3.3 s faster p90). Clean compromise keeps dual-key BYOK Ask single-company if desired. |
| **Subscription price** | $10/mo viable now with $25 guard | **Hold $15/mo initially; replay live whole-account D1 spend before lowering** | **Moved to Astra.** Real-mail Ask reading (~$0.04/question) dominates COGS; hybrid orchestration adds only $0.0019–$0.0083/task. Ship `x-terno-feature: askOrchestrate` telemetry first; never downgrade models. |

---

## 4. Points Still in Dispute (and What Would Change Our Mind)

1. **Adaptive Hybrid Arch B loop vs. Astra's fixed single-proposal engine:**
   - *Our stance:* Keep the bounded Hybrid Arch B tool loop (`MAX_STEPS = 5`, deterministic 1-call fast path inside `prepare_draft`, terminal short-circuit, static-system-only caching, zero relay wire changes). Real mail proved a fixed no-loop engine hits a structural 67% ceiling and produces wrong recipients on indirect/bilingual/multi-address threads.
   - *What would change our mind:* A non-loop design demonstrated on the same messy real-mail failure modes (typos, dual addresses, cross-language synonyms, indirect company senders, cross-thread fact extraction, multi-step combos) hitting ≥ 95% exact success with **0 wrong actions** and without proliferating per-intent hard-coded coordinator branches.
2. **`gpt-6-sol` (`low`) vs. `claude-sonnet-5-5` (`low`) for Pro's `askOrchestrate`:**
   - *Our stance:* Use `gpt-6-sol` (`low`) on Pro (and OpenAI-only). It outperformed Sonnet on real mail across accuracy (**24/24 vs 21/24**; **23/24 vs 20/24**), safety (**0 wrong vs 1 wrong** in Hybrid), cost (**-22%**), and tail latency (**-3.3 s p90**), uses the existing relay text-only contract and `RELAY_MODELS.openai` allowlist, keeps fast-path Q&A 100% on Anthropic, and aligns with the owner's prompt (`446-brief.md:9`).
   - *What would change our mind:* An explicit owner preference that Pro's orchestrated Ask must stay 100% on Anthropic even when slower and pricier (since Pro already uses OpenAI for summaries/intent/replyCheck), or a larger held-out real-mail eval where Sonnet beats Sol on safety or accuracy.
3. **Confirmation friction on reversible actions & unsent cross-thread drafts:**
   - *Our stance:* Opening an editable **unsent** inline draft (with verified source passages and clear recipient/account header) needs no pre-draft confirmation card unless recipient/account/source is ambiguous or it's a cross-audience forward with attachments; explicit-time single-thread reminders and stars apply immediately with prominent one-click Undo.
   - *What would change our mind:* Owner preference for explicit pre-apply confirmation on single-thread reminders/stars or on carrying cross-thread excerpts into an unsent draft.
