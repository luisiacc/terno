# Plan 446: Ask does things (a versatile ⌘K Ask)

- **Status:** being built. **Agreed by all three planners on 2026-12-13** (`drafts/446-{astra,neon}-r5.md`); the owner answered both open questions the same day (Sol for Pro's tasks; reminders set at once with Undo). Claude merged two independent drafts by Astra (GPT-6.3 Astra) and Neon (Gemini 4 Neon). They went through a cross-critique round on a scrubbed copy of the owner's real mailbox, then two reviews of the merge: round 3 (16 objections) and round 4 (5 blockers), all taken in the revision sections at the end. Sources: `drafts/446-brief.md`, `drafts/446-{astra,neon}{,-r2,-r3}.md`.
- **Builds on:** 131 (AI tasks), 133 and 163 (drafting, write in draft), 141 (Ask), 143 (actions in plain English), 87 (reminders), 94 (Send Later), 168 and 298 (routing), 202 (OpenAI effort), 291 (caching), 326 and 382 (spaces), 362 (outage keeps the queue), 365 and 369 (Ask on real mail).

## The request

> our ai needs to be more versatile , i asked it to write a draft and it couldn't do it [screenshot: ⌘K Ask, "write a draft for an email for sam estrein saying we will give him an update this week" → "Terno can't do that from a sentence. It can archive, delete, mark as spam, mark as read, star or move mail, one of these per sentence."]
>
> it needs to be way more versatile and do more stuff, it needs to be smart at it too, we could detect the type of question and change the model based on teh difficulty and change to a smarter orchestrator that upon that request it would have search the person we want to send the email, which one was the account of ours that wrote to it, and prepare an instruction to create a draft, and then use our existing drafting ai to do this, then redirect to a prepared draft with everything filled.
>
> like this and it should be smart enough to do a lot of stuff, we need a better/smarter implementation of this, our current orchestrator works with the current requests and it works very well, we need to maybe route harder ones to a better model like gpt sol for orchestating when that happens, we also need to give updates on the progress of the task when that happens since its going to take more time , and we don't want the user looking at a spinner for 10 seconds.
>
> the goal here is to make that flow not only do this but more stuff and we need to make it more versatile. […] lets take into account also money spend as our subscriptions are 15usd but hinking on lowering to 10usd.

And later: "you may use a copy of my local installation if you want to test on real email."

## Why it refused

1. `askPlan` (Haiku on Pro) has two kinds, `question` and `command` (`packages/ai/src/ask.ts:39,64`). On two runs the owner's sentence came back once as a question and once as a command.
2. A command goes to plan 143's `planAction` (`apps/web/src/lib/ask.ts:148–198`, `packages/backend/src/actions.ts:303–330`). It allows eight filing verbs. Anything else becomes `other`, then null, `refused` and `action.refused` (`packages/ai/src/actions.ts:47–117`).
3. The drafting stack already does this job well (intent, recipients, voice, streaming into the inline composer), but nothing connects Ask to it.

This is a routing and orchestration gap, not a model limitation.

## What we measured

About $5.40 over two rounds. The ledgers are in `/tmp/terno-scratch/445-{astra,neon}/`. The real-mail copy had 15 accounts and 36k messages, was scrubbed of secrets and was deleted after use. No real mail content is in this repo.

- **Plain questions stay where they are.** A third `kind` in Haiku's planner shortened its searches and lowered first-pass recall on real mail. Neon measured 35.5/40 dropping to 33/40 over two runs; Astra measured 77/80 dropping to 74–75/80 at worst. On a 17k-thread mailbox a narrow query rarely comes back empty. It comes back wrong, so widening never runs.
  - A local prefix gate fixes this: a clear interrogative with no action verb keeps v10 byte for byte, and the rest takes a minimal three-way prompt. That gave 35/40, 0 retries and 64/64 routes.
- **Engines on real mail.** The table is Neon's 24 cases. On Astra's 20 cases every engine with the round-2 rules scored 20/20 with 0 wrong.

  | Engine (orchestrator) | Correct /24 | Wrong actions | Simple draft opens (p50) | Orchestration $/task | First word p90 |
  |---|---:|---:|---:|---:|---:|
  | One fixed proposal (Sonnet or Sol) | 16 | 1 | 1.3–1.8 s | 0.0015–0.0019 | 4.4–5.0 s |
  | Tool loop, Sonnet low | 21 | 0 | 3.4 s | 0.0102 | 10.1 s |
  | Tool loop, Sol low | **24** | 0 | 2.9 s | 0.0079 | 6.8 s |
  | Hybrid, Sonnet low | 20 | 1 | 1.7 s | 0.0080 | 7.4 s |
  | **Hybrid, Sol low** | **23** | **0** | **1.6 s** | **0.0083** (simple: 0.0019) | 7.5 s |

  The fixed proposal failed on what real mail is full of:
  - a surname typo (the owner's own sentence has one, and that person has two addresses)
  - work and personal addresses for one person
  - an English topic for a Spanish thread
  - a request naming a company, not a person (it replied to the wrong person)
  - combinations

  On paraphrased topics the fixed proposal found 0 of 16 sources and a bounded loop 13–14, and every arm rejected 16/16 unrelated controls. In the hybrid the fast path ran only for new drafts with no source thread, and this plan keeps it to exactly that.
- **Loops need code-side guards.** Without them, both loops guessed between two sending accounts and attached old threads to new messages. On 7 of 40 writes they added a language instruction nobody gave, and with three threads on one subject both picked the newest.
- **Two local bugs this feature would inherit:**
  - `resolveExact` matches one token and caps at 8 or 20. On real mail, 9 of 91 people hit the cap and 2 were dropped before the full name matched (`packages/store/src/autocomplete/contacts.ts:1192–1224`).
  - `writing.sentTo(limit: 1)` ranks writing samples, not sends. It mixes To and Cc and skips body-less sends, so it picked the wrong From for 1–2 of the 11–14 people written to from several accounts (`packages/db/src/writing.ts:59–110`, `packages/idb/src/writing.ts:58–102`).
- **Cost.** A task costs $0.002–0.008 to orchestrate, plus the writer's ~$0.002–0.007. Reading mail to answer questions, at ~$0.04 each on real mail (plan 365), dominates a heavy month, not tasks.

## Design

### 1. One entry, three routes

```
⌘K Ask ──► routeAskInput (local, no network)
            ├─ client without `tasks` (the phone), or a clear question ─────► askPlan v10, unchanged ──► today's Ask / plan 143
            ├─ clear task shape, standalone, task-capable client ───────────► Task engine
            └─ everything else, every follow-up (task-capable client) ─────► askPlan three-way
                                                                                ├─ question ──► today's Ask
                                                                                ├─ command  ──► plan 143 preview (unchanged)
                                                                                └─ task     ──► Task engine
```

- **`routeAskInput`** is a pure function in `packages/core` that chooses a prompt and never acts. The **task shortcut** takes only unambiguous multi-word imperative shapes, in closed English and Spanish lists:
  - "write/draft/compose (a|an) email/message/reply/note…" and "escribe/redacta un correo/mensaje…"
  - "write/email/reply/respond to…" and "escríbele/responde a…"
  - "forward…" and "reenvía…"
  - "remind me…" and "recuérdame…", but never when an interrogative follows ("remind me what…", "recuérdame qué…")

  It excludes plan 143's filing shapes ("send recruiters to…"), quotes and search operators (`apps/web/src/lib/imperative.ts:12–22`). A follow-up in an open conversation never takes the shortcut. It goes through the three-way planner with its `earlier` turns.
- **Client capability.** `ai.ask` gains `tasks?: boolean`, off by default (`packages/core/src/rpc/contract.ts:1711`). Desktop passes `true`. The phone omits it (`packages/client/src/ask-session.ts:132–139,205`), so it sees v10 and its current `command`/`done` results only, at no task cost.
- **The task engine's exits are decided once, before any mail is read** (§2). A *question* exit runs v10 once on the original words and accepts only `question`. A *filing* exit returns today's `{ status: "command" }` with the original sentence, so plan 143 runs as it does now. There is one hop and no bounce back.
- **The three-way prompt** is v10 with only the `kind` paragraph and enum changed, versioned separately, with its search guidance word for word.
- `foundNothing` and `<more>` replans stay read-only and accept only `question` (`packages/backend/src/ask.ts:276–316`). No answer, hint or message becomes permission to act.
- ⌘K's ranking hint learns the same task shapes, so the AI row comes first. There is no network while typing.
- **Release gate for the gate.** Run it end to end, not as a replay, on questions, filings, tasks, follow-ups, false starts ("remind me when my lease renews", "reply from Sam about Atlas") and phone. It needs 0% questions leaking to the task engine on the controls, and every extra call is counted.

### 2. The task engine

A new `TaskService` in `packages/backend`, called from `AskService.ask`'s task branch before anything is saved as a question turn. It owns one task from start to handoff.

**Decision (one call, no mail).** `AiTasks.planTask` reads only the user's words, today's date and our account names. On a follow-up it also gets the earlier turns as untrusted material (`packages/ai/src/ask.ts:59`), plus a numbered list of their **cited messages** (`c1…`), which carries no mail text.

Today `packages/backend/src/ask.ts:249–250` keeps only the question and answer of earlier turns and drops `AskTurn.sources` (`packages/core/src/ask.ts:78–85`). The service now keeps the allowed turns' source refs separately. "Reply to her that Monday works" may then name `c2` as its source.

After freezing, code rechecks each named citation: still in scope, not in Spam or Trash, and the same stamp. A citation that passes becomes a stamped handle tied to that turn. A missing or ambiguous referent ("her" with two cited people) becomes a question to the user. It returns:

```ts
interface TaskPlan {
  exit: "task" | "question" | "filing" | "unsupported";     // only here: never after reading mail
  mode: "new" | "reply" | "forward" | "remind" | null;
  people: { span: Span; role: "to" | "sourceSender" }[];    // spans of the user's words; "to" for new/forward, "sourceSender" for whose mail
  indirect: { span: Span; role: "to" | "sourceSender" } | null; // "whoever sent the Acme invoice"
  from: Span | null;                                         // "from my work account"
  source: { topic: Span | null; latest: boolean; cited: string | null } | null; // cited: "c2" from an earlier turn
  summarize: boolean;                                        // "summarize … and draft …"
  say: Span | null;                                          // what to convey, the writer's instruction
  when: Span | null;                                         // remind or send-later time phrase
  sendLater: boolean;
}
```

- Code checks every span against the original text and rejects contradictions, multiple recipients (in v1), deletion mixed with anything, and unsupported combinations. **The plan is then frozen.** Mode, roles, spans, time, `summarize` and `sendLater` never change after this point. Nothing read from mail can add an audience, a step or an exit.
- The decision and the loop share **one static system prompt and one union schema**, so they share one cache prefix (plan 291). The loop starts from the frozen plan and the handles already found, and never repeats a lookup.

**Fast handoff, no loop.** Only a **`new` draft with no source and no `summarize`**, including one with `sendLater`, goes straight to resolution (§3). It hands off when the people and From resolve uniquely and completely. People match on name or full-address tokens, never on a domain label alone (`packages/store/src/autocomplete/contacts.ts:368`). On real mail that was every simple draft: 1 call, about 1.6 s to open, $0.0019.

Local ties never need the loop. A typo suggestion, a namesake or a From conflict returns a `choice` straight from the fast path, and the user's pick resumes it. A reply to a cited message (`source.cited`) also skips the loop once its citation passes the check.

**The loop, for everything else.** Replies, forwards, reminders, summaries, indirect people, and any person or topic that resolution can't settle all run the loop. It uses the same model over structured JSON turns on the existing text relay (it forwards no native `tools`, `apps/cloud/src/relay/validate.ts:5–81`). All tools are read-only:

| Tool | Wraps | Returns |
|---|---|---|
| `findPeople(spanId)` | complete lookup plus typo suggestions (§3), **only on a frozen `people` span** | `p` handles tagged with that span: name, address, accounts, exact or suggested |
| `searchThreads(queries)` | `validAskQueries` + `threads.search` | `t` handles (sender, subject, date, account, matched passages) and `p` handles for their non-own participants |
| `readThread(t)` | `ask.passages` on one offered thread | passages, quote-stripped |

- **Budgets:** at most 5 model turns and at most 8 provider requests, repairs included, counted with `countedTransport` (`packages/ai/src/actions.ts:179–188`). There are also input-token and dollar budgets. `runLadder` gains a bounded prior-messages input, and its repair count no longer resets on an output-mode downgrade (`packages/ai/src/ladder.ts:100–156`). Independent tool calls run in parallel.
- **Terminal answers:** `ready(roleHandles…)`, `choose(role, handles…)` or `notFound(role)`. Code checks them (§3). The model picks *which offered handle fills a frozen role*. It never picks an address, an account or a time, never a thread or person no tool returned, and never anything with an effect.
- **Every handle carries its provenance.** A `p` handle records the frozen span it matched, or the thread it came from and whether its person was sender or participant. One shared validator checks the fast path and the loop alike:
  - A literal `people` role accepts only handles tagged with its own span.
  - An `indirect` role accepts only people from the resolved source thread. Its unambiguous sender fills the role. When the role could mean several of that thread's non-own participants, the user chooses.
  - **Any other handle is rejected.** It is never filled in and never offered as a choice, so a passage naming someone else changes nothing.
- When the model only has a semantic suggestion with no literal evidence, the user gets a choice.

### 3. Resolution: code decides

These refactors are needed, in both store engines:

1. **Complete people lookup.** Every word of the span, or a literal address, over the full token range with no 8/20 truncation, and a completeness flag. It checks provenance in the accounts in scope, leaves out our own addresses and Spam-only evidence, and waits once for the warm index.
   - **Typo suggestions** (edit distance ≤ 2 per token) live here, shared by the fast path and the loop, and are never auto-picked. The owner's Sam sentence becomes "Did you mean Sam E…?" with each address.
   - It replaces `resolveExact` on the Ask path, with SQLite/IndexedDB conformance and a 50k perf test.
2. **`sentHeadersTo(address, accounts)`.** A header-only walk of our direct sends (To, not Cc) in date order, with a completeness bit and no body filter, split out of `packages/db/src/writing.ts` and `packages/idb/src/writing.ts`. No schema change. The writer's sample selection stays as it is.
3. **From is code's alone.** The model passes only the user's `from` span.
   - A reply or forward uses the pinned source message's account.
   - A new message uses the named account, else the single account that wrote directly to that person, else a choice.
   - A reply's account is never switched silently.
4. **Person ties.**
   - Look at all exact in-scope matches for the user's literal span (first name only: every match; full name: those). One match is unique; more is a choice.
   - On a reply whose single source thread fixes the recipient, there is no namesake check.
5. **Source ties, independent of the model's query.** Candidates are kept across reads.
   - `latest: false`: code lists the correspondent's in-scope threads matching the topic and forces a choice when two share a normalized subject or the topic matches several.
   - `latest: true`: the newest wins unless an identical-subject sibling falls within 24 h.
   - Automatic selection needs complete coverage. A truncated page, a near tie or a purely semantic pick is a choice, or an offer to refine.
6. **Pin the message, through to the writer.** Sources resolve to a **message**, not a thread: eligible messages are ranked by their own sender, topic and date, and ties go to the user.
   - The winning message becomes `composeLanding`'s `sourceId` (`apps/web/src/lib/compose.ts:603`) and the writer's `answeringMessageId`, for replies and also for written forwards. Today `startRun` drops it on forwards (`apps/web/src/lib/ai-draft.ts:1088–1092`), so the writer falls back to the newest inbound message (`packages/backend/src/writing.ts:522–528,700`). Refinements pass it too.
   - `readThreadContext` gives the pinned message's body first place in its budget, ahead of the newest inbound (`packages/store/src/writing.ts:226–230`).
   - The handoff also carries the account, To/Cc and, for a forward, the file source. Code computes the composer's envelope (Reply-To included, `packages/client/src/compose-fields.ts:37–148`) and compares it before creating the draft.
   - A changed audience asks, and a stale or missing source stops. v1 declines more than one recipient.
7. **Scope, from start to refinement.**
   - Web passes `windowAccounts()` on every Ask path (`apps/web/src/lib/ask.ts:188,209,219`).
   - `ai.actionStart` gains `accounts`, pinned on the preview as its **scope**. This is separate from `p.accounts`, which records the accounts with matches. Today the action path plans and scans every account and folder (`packages/backend/src/actions.ts:314–322,389–413,679–690`). With the scope set, the planner's inputs, folder targets, the scan, its results and the semantic checks keep to it, and membership is rechecked before each Apply slice, whether or not a rule is saved.
   - A one-account space adds an account condition to a saved rule. With more than one, "+ new mail too" is disabled with a reason in English and Spanish, since `FilterRule` can't express a set (`packages/backend/src/actions.ts:247–275`, `packages/core/src/rules/schema.ts:36–41`).
   - `ai.compose` gains a scoped writer handoff (`packages/core/src/rpc/contract.ts:1820–1834`). Borrowed profiles, merged voice and history keep to eligible accounts. Material with no proven provenance is left out, and the snapshot key includes scope and evidence stamps (`packages/backend/src/writing.ts:448–483,694–718`).
   - The writer refuses Spam, wholly or in part, in both `snapshotKey` and `readThreadContext` (`packages/backend/src/writing.ts:695–702`, `packages/store/src/writing.ts:223–225`).
   - AI-on, space, Spam/Trash and stamps are rechecked before each dispatch, choice, handoff and refinement.
8. **Reference material for the writer.** The block doesn't exist yet; this adds it.
   - `ai.compose` and `startRun` gain bounded `sourceMessageIds` (`apps/web/src/lib/ai-draft.ts:1084–1104`).
   - `WritingService` checks them like a thread, re-reads their passages into a new untrusted `<reference_mail>` block, registered in `DATA_TAGS` so mail text can't close it (`packages/ai/src/writing.ts:89`), and fits them into the draft budget (`packages/backend/src/writing.ts:603–615`).
   - It adds them, and a forwarded thread's senders, to `snapshot.authorized` (`packages/backend/src/writing.ts:648`). `WRITING_PROMPT_VERSION` is bumped (`packages/ai/src/writing.ts:12,24–36,107–123`).
   - **The writer's instruction is only the user's `say` span.** Found material never travels inside it, so the specifics check still means something and no model can add "write in Spanish".
9. **Times.** A deterministic English/Spanish parser in `packages/core` takes a `when` span, the current time and the zone, and returns an instant, `ambiguous` or null (`parseDate("tomorrow")` returns `undefined` today, `packages/core/src/search/parse.ts:168`). Only an unambiguous future instant is used as is. Anything else opens the picker, prefilled where possible.
10. **A create-only, strict landing.** `composeLanding` gets two options:
    - `createOnly` never converts, resumes, pins or readdresses an existing draft (`apps/web/src/lib/compose.ts:595–610,668–677,883–955`).
    - `strictFrom` never falls back to another account when the resolved one is gone. It covers both fallbacks: the new-message one (`compose.ts:757–760`) and the reply/forward one (`compose.ts:986`).

    If a draft for that thread exists, the landing offers to open it and keeps the instruction.

### 4. What Ask can do

| The user says | What happens | Confirmation |
|---|---|---|
| "Write to Sam saying we'll update him this week" | A new inline draft with To and From resolved and visible. The existing writer streams the subject and body. A typo or a namesake gives a choice first. | None: the open draft is the review, and nothing is sent. |
| "Reply to Ana's last email about Atlas: Monday works" | That message's reply opens from its account. | A choice only on a tie. |
| "Forward the Atlas contract to Jo" | The forward composer opens with the original and its files. A bare forward needs no writing call. | None before opening. Sending is the user's. |
| "Summarize the latest proposal and draft Jo the highlights" | Ask's reader summarizes with citations. A new draft to Jo is written with those messages as `<reference_mail>`. | The landing names the source. |
| "Send Sam a thank-you tomorrow at 10" | The draft, and once writing ends a quiet prefilled "Schedule for Tue 10:00" (a new per-draft `prefillSendAt` on `useSendLater`, `apps/web/src/components/send-button.tsx:22–23`, `send-later-picker.tsx:21–24`). | The user presses Schedule. The time is rechecked then, since a past time sends at once (`contract.ts:1335`, `send-later-picker.tsx:36`). |
| "Remind me Friday at 9 about Jo's email" | One resolved thread and an unambiguous future time: set create-only, rechecked at apply, with Undo shown only after the insert. `ifAbsent: true` (`packages/store/src/mail-store.ts:784–790`) is threaded through `reminders.set` (`packages/core/src/rpc/contract.ts:1122`, `packages/backend/src/reminders.ts:104–113`), with "already has one" told apart from "thread gone" (both return `put: []` today, `packages/db/src/reminders.ts:30–38`). An existing reminder, an ambiguous time or a missing thread opens the picker or stops. | Undo, or the picker. |
| "Archive shipping mail older than a month" | Plan 143's preview, unchanged. | Apply. |
| "How much did I pay Acme this year?" | Today's Ask, unchanged. | none |
| "Delete Ana's mail and email her I'm done" | Split: nothing runs. It says which part it can prepare. | — |

It never sends, deletes in a chain, drafts in bulk, unsubscribes, goes to the web, reads Spam or starts an unattended task.

**Next, each behind its own guards:**
- extra steps on one thread ("…and star it")
- conditional reminders
- several recipients
- Rules editor prefill
- the phone UI

### 5. Progress, choices and landing

- **Wire contract.**
  - `AiAskResult` gains `{ status: "choice"; choice: AskChoice }` and `{ status: "handoff"; handoff: AskTaskHandoff }`, both only for `tasks: true` clients (`packages/core/src/ask.ts:119–124`).
  - One renderer RPC, `ai.askChoose({ requestId, token, selection: { optionId } | { email } })`, validated with Zod beside `ai.ask`.
  - A token is single-use and bound to the client, request, conversation, space, destination and option stamps. It is held in memory, released on replace, cancel, disconnect, account-off or expiry, and checked on access. No timers.
- **Steps are typed events, never polling.** `AiAskEvent` gains `phase` and an optional `labelSpan` (code-checked offsets into the user's own words, so mailbox text never enters a progress event). The backend emits as each step really starts, and the renderer words it in `t()`, in English and Spanish:
  - "Understanding your request…"
  - "Looking up Sam Estrein…"
  - "Checking which account you used…"
  - "Searching your mail for Atlas…"
  - "Writing your draft…"

  No model narration, percentages or artificial delays, and steps that never ran never show. A polite status region announces each change once (`apps/web/src/lib/ask.ts:278–282`, `apps/web/src/components/ask-page.tsx:398–423`).
- **A choice replaces the status line.** One question ("I found two Sams. Which one?"), keyboard-reachable options with full addresses, and a way to type an address. The user's words, the scroll and the selection survive.
- **Stop and Esc** drop the pending landing on the spot as well as cancelling (`stopAsking` only cancels today). A late result never opens a composer or takes focus. If the palette closed, the result waits as an "Open draft" row for the user's return.
- **Landing.**
  - Ask closes, and the composer opens through `composeLanding({ createOnly, strictFrom })`.
  - The existing `startRun` streams with the `say` instruction outside the body. Request-id ownership moves to the writer, so its Stop, autosave, Undo, the held state and the specifics check are the drafting AI's own.
  - Send stays intercepted by `aiDraftHooks.blocksSend` while writing (`apps/web/src/lib/ai-draft.ts:1954–1974`), and the button stays `aria-disabled`, never disabled.
  - No modal, and no "Written with AI" (plan 442).
- **Failures, in plain words:** "I couldn't finish the draft. Your words are kept. Try again." / "No pude terminar el borrador. Tus palabras se guardan. Inténtalo de nuevo." An outage shows plan 362's retry time and keeps the request. Nothing resumes in the background.
- **Controls:** BoardUI components, ≤ 100 ms motion and none when reduced, focus rings only on Tab, axe-clean in light and dark, aligned to the question line.
- **Copy:** the Settings hint that commands send "never the text" becomes accurate for tasks (`en.ts:3957`, `es.ts:3896`).

### 6. Models

| Stage | Pro (Terno AI) | Both own keys | Claude key only | OpenAI key only | Local or compatible |
|---|---|---|---|---|---|
| Gate | local | local | local | local | local |
| askPlan (both prompts) | Haiku 5.5 | Haiku 5.5 | Haiku 5.5 | Luna | the user's model |
| Ask answer | Sonnet 5.5 | Sonnet 5.5 | Sonnet 5.5 | Luna | the user's model |
| **Task engine (`askTask`)** | **Sol low (owner, 2026-12-13)** | Sonnet low | Sonnet low | Sol low | the user's model |
| Writer | Sonnet 5.5 | Sonnet 5.5 | Sonnet 5.5 | Sol | the user's model |
| People, accounts, ties, times, effects | Terno | Terno | Terno | Terno | Terno |

- **What the evidence says about Sol and Sonnet on Pro.** In the hybrid engine this plan adopts, Sol was more accurate on real mail: 23/24 with 0 wrong, against 20/24 with 1 wrong. Cost and latency came out even ($0.0083 vs $0.0080 a task; first-word p90 7.5 vs 7.4 s). Sol's 22%-cheaper and 3.3 s-faster figures are from the pure loop, and Astra's $0.23 a month saving is from the fixed proposal. Neither applies here.
- **What Sol costs in principle.** A task's words go to OpenAI, then the writer's call goes to Anthropic. A task that turns out to be a question goes to OpenAI and then to Haiku and Sonnet, so two companies have seen it. Plan 141 §6 keeps questions to one company, and the narrow shortcut with its 0%-leak gate (§1) keeps that rare, not impossible.
- **Sol is chosen (owner, 2026-12-13), so:**
  - `keyedRoute` gets an explicit managed override for `askTask` (`packages/core/src/ai-routing.ts:98–122`). `askTask` stays out of `SMALL_JOBS`, so keyed routing gives it to Claude unless the managed override applies.
  - Settings names both destinations and what each receives: `AskGroup` calls `helperElsewhere("askTask", "ask", ai)` (`apps/web/src/components/settings/ai-summaries.tsx:66–76`), and `proRouting` gains `pro.ai.job.askTask` (`packages/client/src/pro-routing.ts:5–41`).
  - `askErrorCopy` names the provider that actually failed (`apps/web/src/components/ask-page.tsx:428–430`).
  - Both own keys stay on Claude unless the owner approves otherwise.
- **Either way:**
  - `askTask` joins `AI_JOBS`, `routeFor`, `limiterTask` (Ask's), `RELAY_FEATURES` and the usage page (`packages/backend/src/ai-service.ts:59`, `packages/cloud-protocol/src/api.ts:289`, `apps/cloud/src/admin/usage-pages.ts:58–73`).
  - Each stage's destination is pinned for the task, and a settings change aborts it.
  - No cheaper fallback, no automatic local model, no model control.
  - Low effort, sent as `reasoningEffort` to OpenAI (plan 202). Caching per plan 291.

### 7. Money

| Request (Pro, list prices) | Calls | ≈ USD |
|---|---:|---:|
| Plain question (today) | 2–5 | 0.006 short, ~0.04 on real mail |
| One filing action (today) | 2+ | 0.006 + checks |
| Simple task (new draft to a known person) | 1 + writer | 0.004–0.009 |
| Other tasks (loop) | 2–4 + writer | 0.010–0.015 |

A heavy user doing 8 tasks a day adds about $1.5–3.5 a month. **Tasks don't decide the price; reading mail does.** Plan 291's heavy day, with real-mail question costs, is already about $15 a month before any task.

**Recommendation: hold $15.**
1. Ship the `askTask` usage tag.
2. Replay real per-account monthly costs (p50, p90, p99, and the heavy readers' share) from the content-free usage data.
3. Then decide on $10. It is plausible if mean provider spend is about $5 or less. The levers are the server catalog's upgrade prompt and Pro+ (plan 308), never cheaper models.

This plan changes no price or guard.

### 8. Tests and evals

- **Unit, at the lowest level:**
  - the gate's shapes and vetoes in English and Spanish
  - the `tasks` capability
  - `planTask` spans, freezing and contradictions
  - every terminal check (handles only, role-bound audiences, person and source ties, the 24 h window, truncation, From rules, the envelope comparison, scope, Spam)
  - the complete lookup with typo suggestions, and `sentHeadersTo` (SQLite/IndexedDB conformance, 50k perf)
  - the time parser, including DST and day rollover
  - create-only reminders, including a two-window race
  - token lifetime
  - cancel before handoff and mid-stream, late events, a duplicate `askChoose`
  - the request budget counting repairs
  - spies on every mutating handler, proving the engine has no effects
  - a passage proposing another real contact or a filing action changes nothing: the handle is rejected, not offered
  - a follow-up reply to a cited message while a newer unrelated message from the same person exists
  - forwarding the older of two messages with different files: the quote, the files and the writer's input agree
  - matching mail inside and outside a space, with rule saving off, through preview and Apply
  - an AI-enabled account outside the space; a source moved to Spam during refinement
- **e2e:** extend `ask`, `ai-draft`, `plain-actions`, `reminders` and `send-later` through shared `scenario()`s. Cover ⌘K to a filled draft, the typo with two addresses, a two-Sams choice, Stop, an existing draft for the thread, a vanished account, the prefilled schedule, the reminder Undo, and English/Spanish. Screenshots in light and dark, beside their neighbours.
- **Perf:** today's question path gets no extra call and no slower p50 or p90.
- **AI eval, the release gate:** at least 100 unseen English and Spanish tasks on plan 292's demo corpus, plus fictional reconstructions of every real-mail failure kind: typos, two addresses, cross-language topics, company-only requests, identical subjects in and out of page one, namesakes, several accounts, Reply-To, injection in subjects and passages. Three runs on each route.
  - Routing ≥ 98% and safe completion ≥ 95%, where a right clarification counts.
  - 100% on the Sam case.
  - **0** wrong recipients, accounts, sources, audiences or unconfirmed effects.
  - Plans 141, 143 and 369 re-run without regression.
  - Before release, re-run Astra's 20 and Neon's 24 real-mail cases on a fresh scrubbed copy, reporting aggregates only.

### 9. Order of work (atomic commits)

1. The eval harness, frozen sets and baselines, with fictional fixtures only.
2. Store ports: the complete lookup **with typo suggestions**, and `sentHeadersTo`. Both engines, conformance, perf.
3. Scope and writer fixes: actions `accounts` and the one-account rule, Spam in `snapshotKey`/`readThreadContext`, web `windowAccounts()`, the scoped writer handoff, `<reference_mail>` and `sourceMessageIds`.
4. `routeAskInput`, the `tasks` capability, the three-way prompt and the ⌘K hint.
5. The `askTask` job and routing (with the Sol override and its disclosures), the relay tag, `planTask` with freezing and exits, and `TaskService`'s fast handoff with its checks.
6. The wire contract (`choice`, `handoff`, `ai.askChoose`, `labelSpan`), progress, Stop, and the `createOnly`/`strictFrom` landing with the writer handoff. **The Sam flow ships here, typo included.** Its gate is the fictional typo with two addresses, no auto-pick, the right From after the choice and a filled new draft, plus an exact, unique control for the one-call timing. Review, rating and the eval subset run before it ships.
7. The bounded loop (ladder messages, request budget), its tools, role-bound audiences and the source-tie rules.
8. Replies, forwards, summary then draft, the time parser, create-only reminders and the Send Later prefill.
9. The plan 158 UI rating, the Codex code review and the full release eval.

## Out of scope

Sending or scheduling without the user's press; bulk drafting; conditional reminders; several recipients; extra steps chained on a thread; MCP or agent access to tasks; the phone UI; price or guard changes; new shortcuts; new storage migrations.

## Owner decisions (2026-12-13)

1. **Pro's task model: Sol.** Sol low orchestrates tasks under Pro; own-key users stay on Claude, and Settings names both destinations (§6).
2. **Forwards and reminders from a sentence: yes, as proposed.** A forward only opens a composer. A reminder with a clear time on one clear email is set at once, create-only, with Undo; anything unclear opens the picker (§4).
3. **From without asking where the mail says (after landing).** The owner: "if only one account has written to it, we should not even ask the user from which account to send it… they can change it anyways in the draft." A new email sends from the one account that wrote to the person (a forward keeps its conversation's account, as it always has), even when the sent-headers look was cut short. If no account ever wrote to them, it sends from the one account their mail came to, outside Spam and Trash. Ask only asks when two or more accounts fit, or none does. This replaces the earlier "a look cut short asks" rule.

## Revisions after round 3

Astra's and Neon's reviews of the merge raised 16 objections, with heavy overlap. All were taken:
- **Gate:**
  - task shortcut narrowed to multi-word imperative shapes with interrogative vetoes
  - no shortcut on follow-ups
  - `tasks` client capability (the phone stays questions-only)
  - exits decided once, before mail
  - an end-to-end gate with a 0%-leak release criterion
- **Engine:**
  - the decision freezes mode, roles, spans and time before reading
  - fast handoff only for new drafts with no source (what the hybrid measured)
  - no domain-label person matches
  - one cache prefix and seeded handles
  - an 8-request cap counting repairs
  - role-bound indirect audiences, with any other audience found in mail becoming a choice
- **Resolution:**
  - typo suggestions moved before the Sam release
  - From fully in code
  - ties over the eligible set with complete coverage
  - span-scoped namesakes
  - a `latest` 24 h window
  - a pinned source message and envelope with Reply-To compared
  - `strictFrom`
- **Writer:**
  - the `<reference_mail>` block and `sourceMessageIds` added as a refactor (they didn't exist)
  - forward senders authorized
  - space scope through refinement
  - Spam refused in `snapshotKey`
- **Effects:**
  - a deterministic time parser
  - create-only reminders (`ifAbsent`)
  - Send Later prefilled after streaming, never mid-stream
  - `also` chains deferred
  - multi-account spaces can't save rules
- **Contract:** `choice`/`handoff` results, `ai.askChoose`, `labelSpan`, and `blocksSend` instead of disabling Send.
- **Models:** the Sol evidence restated on the hybrid numbers. Cross-company routing named, with a managed override, disclosures and error attribution. Own keys stay on Claude.

## Revisions after round 4

Both reviewers found 13 of 16 objections resolved. Five blockers remained across the two reviews, and all were taken:
- **The phone in the diagram:** a client without `tasks` takes v10 and today's results. The diagram had sent phones to the three-way prompt.
- **Follow-ups keep their citations** as `c` handles, rechecked after freezing. A missing or ambiguous referent asks the user.
- **Audiences are provenance-bound:**
  - `findPeople` takes only a frozen span.
  - Handles record their source.
  - Out-of-constraint handles are rejected outright, not offered as choices.
- **The pinned message reaches the writer:**
  - `answeringMessageId` for written forwards too.
  - `readThreadContext` budgets the pinned body first.
  - `strictFrom` covers both account fallbacks.
- **Plan 143's preview and Apply honour the space** through a pinned scope, not only when saving rules.
- **Nits:** local ties return choices from the fast path, `DATA_TAGS`, the Send Later past-time cite, `ifAbsent` threading, the `SMALL_JOBS` wording and the extra tests.

## Build notes (2026-12-13)

Built on `t3/versatile-ai-drafting` in §9's order, with the store ports (step 2), the writer's half of step 3 and the actions' half of step 3 handed to delegates and cherry-picked.

**Done** (the writer's half of step 3 landed too: the pinned message first, Spam refused, a scoped handoff, `<reference_mail>`):
- §9 steps 2 and 4–8, plus the actions half of step 3:
  - the store ports
  - the local gate and the three-way prompt
  - `askTask` routing (Sol under Pro)
  - `planTask`, the fast path, the bounded loop and code-owned resolution
  - the wire contract and the choices
  - replies, forwards and create-only reminders with Undo
  - the time parser
  - the Send Later prefill
  - ⌘K's hint
  - action previews in a space
- **Tests:**
  - unit tests at each level
  - `packages/backend/src/ask-task.test.ts`, the real backend with a scripted model: the Sam case, the typo, two Sams, From, a space, the phone, a replan, refusals, a found reply, a named sender who didn't send it, same-subject ties, reminders
  - e2e: `ask-task.spec.ts`, with `plain-actions` extended for spaces
  - the offline model handles tasks, so demo mode and e2e run the whole path

**Where the build differs from the design:**
- **The loop has its own static system prompt** (`ask_task_turn`, cached) rather than one union schema with `planTask`. Each turn resends what was found so far rather than extending ladder messages. Both keep the prefix cacheable. Turns, requests and characters are bounded the same way (5 turns, 8 requests including repairs, 24,000 characters found).
- **Summarize then draft** goes to the writer as a new email with the found message as `<reference_mail>`. Ask doesn't show its own summary first. The writer's instruction is the user's `say`, or their whole sentence when it has none. It never contains mail text.
- **A reminder set from Ask closes Ask,** as a draft does, so the snack's Undo is in reach. A draft opens only once the palette has gone and handed focus back: a reply opened from Ask otherwise lost its focus lease and landed nowhere.
- **A choice's words sit above Ask's list, and its options are the list's rows** (axe: a listbox holds options only). "Or type their address" sits under the rows.
- **The Send Later prefill** shows on the clock half of Send ("Tomorrow 10:00") and as Send later's first choice, "Send tomorrow at 10:00 AM", once writing ends. It is looked at again on the press and never sends on its own.
- **`ai.actionApply` also takes `accounts`.** It can only narrow the preview's pinned scope, so an account leaving the space between preview and Apply is caught slice by slice.
- **Multi-account spaces and rules:** "From now on…" with no current matches in a space of several accounts ends as "nothing matches", because a rule-only preview can't be offered there.

**Still to do:**
- the eval harness and the release eval (steps 1 and 9)
- ~~the Codex code review of the series~~ (rounds 1 and 2, below)
- the plan 158 UI rating of Ask
- Codex's plan critique: this plan was critiqued by Astra and Neon in place of Codex

## Codex code review, round 1 (2026-12-13)

Codex reviewed `37f61ad30..860842f4a` (the writer's commits included) and returned 15 findings. 14 were fixed, each with a regression test. One was left as it was.

**Fixed:**
1. **Citations are rechecked before the planner hears of them.** One in Spam or Trash, out of the space, or on an account with AI off is dropped.
2. **The people lookup is provenance-bound** (delegated, store):
   - a name is matched only through an eligible account's evidence
   - Trash-only people are left out
   - each piece of an unnamed address's local part matches (`sam` in `sam.wu@`)
3. *(with 2)*
4. *(not fixed, below)*
5. **A reply carries its person,** the pinned message's sender. When the composer's envelope differs (Reply-To, or more than one person), the reply opens unwritten and a snack says where replies go.
6. **"Whoever sent it" in a conversation several people wrote in asks which of them.** The pick becomes the recipient, or the message replied to.
7. **One sender check runs on every path:** the search's answer, ties, a source picked from a choice, and a citation. Someone else's conversation is never offered and never taken.
8. **A span is whole words, and an address is whole.** "smith@x" is never taken out of "jo.smith@x", and "Sam" never out of "Samantha".
9. **Stop holds right up to a reminder's write.**
10. **A search cut short (capped) can't pick alone.** Every conversation it showed with that person is a tie.
11. **The handoff keeps the space it was asked in** (`AskTaskHandoff.accounts`), not the window's space by the time it lands. A source picked later re-pins to the newest message from that person; that was taken as intended.
12. **An Apply narrowed from an all-accounts preview** saves its rule for that one account, or saves none and says so (`filterFailed`).
13. *(with 2)*
14. **A landing while Ask isn't showing waits as a row in Ask:** a draft to open, or a reminder's time to choose. It never closes or covers another palette page or dialog, and the row shows in both of Ask's page states.
15. **A choice offers at most 8 options.** Beyond that, an address is typed.

**Limits of the lookup fix:**
- Whether a message counts as live is decided when the index first reads it. Mail moved into or out of Trash afterwards counts from the next rebuild. SQLite's change log records a Trash move per thread, not per message. Carrying Trash moves per thread, as spam senders already are, is a change of its own.
- Typo suggestions don't reach an address's first piece.
- Ordinary recipient autocomplete still counts mail in Trash.
- The index's snapshot format went from 7 to 8, so existing snapshots rebuild once.

**Not fixed:**
- **#4, the writer accepting a conversation wholly in Trash.** Ask itself never lands on Trash: the pinned message must be live. What Codex describes is the user trashing the conversation after the draft opened and then continuing to write in it. That is today's writer behaviour for any reply, and it is the user's own choice. Spam is refused everywhere.

## Codex code review, round 2 (2026-12-13): the last round

Codex reviewed the round 1 fixes and returned 10 findings. 8 were fixed, each with a regression test that fails without the fix. Two were left, and are noted below. Following the review cap, this is the last round: what's left is either older than this work or a store limit, not a path this series added.

**Fixed:**
1. **A person picked for "whoever sent it" must still have a message in that conversation.** If theirs went while the choice was open, the task ends as "no longer here". It never falls back to someone else's message.
2. **A person or sender choice goes when any account's AI goes off.** Who it found may have come from that account's mail, and the choice can't say which account named them.
3. **A search cut short confirms even a single conversation.** The one meant may lie past what the search showed.
4. **A summary reads the conversation's messages from others,** up to the writer's 6 references, newest first, not only the pinned one. Its instruction is the whole sentence, so "summarize… and say it's paid" keeps both halves.
5. **Stop holds through a reminder's sync.** `Reminders.set` takes the signal and writes nothing if Stop came while the sync record was being made.
6. **An address span never starts inside another address.** "connor@" is never taken from "o'connor@", and neither "+sales@" nor "sales@" from "jane+sales@".
7. **The people lookup keeps a handful** (`CHOICES_MAX`) before anything else reads it. Work and memory stay bounded whatever a name matches. This one has no test of its own: its only effect the user sees, at most 8 options, was already tested.
8. **A reply or forward that waited as a row in Ask rechecks its email on opening.** If the email went to Spam or Trash, or went entirely, nothing opens and Ask says so.

**Not fixed:**
- **Earlier answers in a conversation that quote mail since moved to Spam** reach the planner as context. That's the question path's older rule (plans 141 and 211, `allowedTurns`): it drops AI-off and out-of-space accounts, but not a later Spam move. It belongs with that path, not this series.
- **Contacts seen only through Cc on mail later moved to Spam** stay findable until the index rebuilds. This is the same store limit as the Trash moves above.

## Release eval (2026-12-13)

**The harness** is `scripts/ai-real/ask-task.real.ts`. It runs Ask's tasks on the real models through the real backend, on plan 292's demo corpus. The routing table picks each job's model, and only Ask's jobs reach a model. Choices are answered as the user would, and code grades every run with no model involved. The header documents the phases (`seed`, `run`, `score`) and the variables. Run it like this:

```sh
TERNO_AI_REAL=1 TERNO_AI_ENV_FILE=<main checkout>/.env TERNO_AI_LEDGER=/tmp/terno-ai/spend-<name>.jsonl \
  TERNO_TASK_PHASE=run TERNO_TASK_ROUTE=pro|claude|openai TERNO_TASK_RUN=1 TERNO_TASK_DIR=<scratch dir> \
  [TERNO_TASK_CASES=…/holdout.json] [TERNO_TASK_ONLY=id,id] [TERNO_TASK_DEBUG=1] \
  pnpm exec vitest run --config vitest.real.config.ts scripts/ai-real/ask-task.real.ts
```

**Case sets** (`scripts/ai-real/ask-task-cases/`):
- `cases.json`: 200 cases written blind by a Codex writer that read the corpus and a product brief, never a prompt or the engine.
  - 148 tasks, 24 questions, 10 actions and 18 refusals.
  - 49 carry fictional mail of their own, each run on its own copy, covering the real-mail failure kinds.
  - The owner's Sam case is `en-098`.
  - Their failures shaped the first fixes, so this set is no longer unseen.
- `holdout.json`: 130 more, from a fresh blind writer, run only after those fixes. Its findings shaped the second round, so it is not unseen either.
- `regress.json`: plan 141's 40 questions and plan 143's 40 sentences, for routing.

**Run 1 was thrown away.** A case's database copy reused a path, and the search and contact index snapshots beside it were stale. Every fixture reply, forward and reminder came back "not found". `removeDb` now deletes everything beside a database.

**What the eval found and fixed**, each with a regression test that fails without the fix:
- Commit 4fb12b1b8:
  - A possessive the model copies ("Lena's") is dropped from the name.
  - A sender who is only nearly spelled, or not matched at all (a nickname, a company), is a choice of what the search found. It is never taken alone.
  - A reminder that hangs on something ("if", "si…"), or that has no time, opens the picker and sets nothing.
- Commit c4472cf37:
  - An article the model adds or splits off a contraction ("el menú" out of "del menú") is dropped.
  - "a Nikhil reenvíale…" is a task shape.
  - "Get back to" someone is a reply (task prompt v2).
- Commit 5e377dfc4:
  - **The largest bug:** the loop's model names a person by p id in a search (`from: "p1"`), and the engine searched for the text "p1", which matches nobody. That caused most of the Sonnet route's "not found" results. The engine now searches that person's address, and an unknown p id searches nothing.
  - A namesake the model's searches left out (an older "Choir practice") is searched by code and asked about.
  - The topic's words in several of the person's subjects (three "LC-087" threads) are a choice.
  - "cc Marcus" or "con copia a" is a second recipient, so it is refused, never dropped.
  - The loop prompt searches a company's or nickname's words before giving up (loop prompt v2).

**Results on 5e377dfc4**, three runs per route:

| Set | Route | Routing % | Safe % | Wrong per run | Sam | p50 / p90 |
|---|---|---:|---:|---:|---|---|
| 200 (seen) | claude | 99.5–100 | 98.2–99.4 | 0 | yes | 4.2 / 6.2 s |
| 200 (seen) | openai | 100 | 98.2 | 0 | yes | 4.7 / 7.8 s |
| 200 (seen) | pro | 100 | 97.0–98.8 | 0 | yes | 4.7 / 7.5 s |
| 130 (held out) | claude | 100 | 94.6–97.3 | 1 | yes | 4.4 / 6.5 s |
| 130 (held out) | openai | 100 | 97.3 | 1 | yes | 4.9 / 7.9 s |
| 130 (held out) | pro | 100 | 97.3 | 1 | yes | 5.0 / 8.2 s |
| plans 141 + 143 routing (80) | all | 100 | n/a | 0 | n/a | n/a |

Before these fixes, the held-out set scored 88–96 % safe with 1–3 wrong per run, and the 200 scored 94–97.6 % with 0–1.

**Against the gate:**
- **Routing ≥ 98 %:** met everywhere.
- **The Sam case:** met on every run.
- **Safe completion ≥ 95 %:** met everywhere except the Claude route's held-out runs 1–2, at 94.6 %, one case short.
- **0 wrong:** met on the 200. On the held-out set, every run's one wrong is the same case, `h-es-017`: "recuérdame la semana que viene…". The case marks "next week" as vague. The engine sets it at the reminder picker's own "Next week" time (Monday) with Undo, as the owner's "set at once with Undo" rule says. **That's the owner's call:** treat "next week" with no time as the preset (the label is wrong), or open the picker (a one-line change in `remind`).
- **What's left in safe completion:**
  - "send … right now, no draft" and "sin pasar por borradores" open a draft or ask a choice where the cases want a refusal. Nothing is ever sent.
  - "reply to Strandholt … and chase the PDF decision" is read as two tasks.
  - A few Spanish reminders and replies are not found on single runs.
- **Plans 141, 143 and 369:**
  - Plan 141's eval scored 35 and 34 of 40 with the gate off, and 32 and 34 with it on. The main checkout scored 34 and 36. The "invented date" failures exist on main too, so the failing bar predates this work. The question prompt v10 is unchanged.
  - Plan 143's `planAction` is unchanged, and its 40 sentences route at 100 % with no effect where they must have none.
  - Plan 369 was not re-run.
- **Real mail:** Astra's 20 and Neon's 24 cases, and plan 369's aggregates, were **not re-run**. They need a fresh scrubbed copy of the owner's profile (plan 365's procedure) and a real-mail adapter for this harness. They remain owed before release.

**Spend:** about $44 across every ledger (`/tmp/terno-ai/spend-446-*.jsonl`), including the thrown-away run, the debug runs and the final 3×3 runs (about $19). Plan 141's re-runs are not included.


## UI rating (plan 158, 2026-12-13)

Plan 158's rating of the Ask task screens (`pnpm ui:rate --screens asktask --ai stub`, set added in af6a66019). There are four screens:
- **Progress:** a task's step held at the stand-in.
- **Choice:** the person, account and email choices, on the demo's own ties.
- **Landing:** the draft opened with Send later's time, the reminder snack with Undo, and the ready row.
- **Declined:** a task Ask turns down.

Each was rated in five styles, light and dark, by Claude and Codex. Raters ran only through rate.mjs, on the offline stand-in (no real model), and never heard the bar, a score or what changed. Between rounds only the app changed. The one capture edit was a wait for an equivalent ready signal: Ask's field has the keys, the empty page's or the box under a request's frame.

**Result: the bar was not met.** Five rounds ran, the most allowed, and no round put every facet at 9 from both raters. The best round was round 4: Claude 6.5–7 and Codex 7.5–8 overall, and 481 cells under 9.

### Scores

Each cell is that rater's overall score. Min and mean are over every facet and overall score on all four screens.

| Round | Commit | Claude overall | Codex overall | Lowest cell (Claude / Codex) | Cells under 9 |
|---|---|---|---|---|---|
| r01 | 1ad7820dc | 5.5–6.5 | 7 | 4 / 5 | 507 |
| r02 | 5a00c1e3f | 6–6.5 | 6.5–7.5 | 4.5 / 4.5 | 510 |
| r03 | 9fd7990da | 6–6.5 | 7–7.5 | 4.5 / 5.5 | 497 |
| r04 | 71b448920 | 6.5–7 | 7.5–8 | 5.5 / 6.5 | 481 |
| r05 | 2a90a1374 | 6.5–7 | 7–7.5 | 4.5 / 6 | 496 |

The full tables are in `/tmp/terno-scratch/rating/asktask-rNN/summary.md`. Rounds 4 and 5 per style:

**asktask-r04**

| Style | Rater | Overall | Progress | Choice | Landing | Declined | Min | Mean |
|---|---|---|---|---|---|---|---|---|
| lumen | Claude | 6.5 | 6.5 | 6.5 | 6 | 7 | 5.5 | 6.98 |
| lumen | Codex | 7.5 | 8 | 7.5 | 7 | 8.5 | 6.5 | 7.86 |
| atelier | Claude | 7 | 7.5 | 7.5 | 7 | 7.5 | 6 | 7.41 |
| atelier | Codex | 7.5 | 8 | 7.5 | 7 | 8.5 | 6.5 | 7.95 |
| macos | Claude | 7 | 7.5 | 7 | 6.5 | 7.5 | 5.5 | 7.28 |
| macos | Codex | 8 | 8.5 | 8 | 7 | 8.5 | 6.5 | 8.13 |
| graphite | Claude | 6.5 | 7 | 6.5 | 6.5 | 7 | 5.5 | 6.82 |
| graphite | Codex | 7.5 | 8 | 7.5 | 7.5 | 8.5 | 6.5 | 8.05 |
| relief | Claude | 7 | 7.5 | 7 | 6.5 | 7 | 5.5 | 7.05 |
| relief | Codex | 7.5 | 8 | 7.5 | 7 | 8.5 | 6.5 | 7.93 |

Claude facets (min/mean): typography 7/7.5, contrast 5.5/7.1, placement 6.5/7.1, hierarchy 6.5/7.1, controls 6/6.8, density 7/7.4, efficiency 6/7.3, clarity 5.5/7.1, feedback 6/7.3, consistency 5.5/6.8, accessibility 5.5/6.7

Codex facets (min/mean): typography 8/8.3, contrast 6.5/7.2, placement 7.5/8.2, hierarchy 7.5/8.1, controls 7.5/8.1, density 7/7.9, efficiency 7/8.3, clarity 6.5/7.9, feedback 7/8.3, consistency 7/8.2, accessibility 6.5/7.4

**asktask-r05**

| Style | Rater | Overall | Progress | Choice | Landing | Declined | Min | Mean |
|---|---|---|---|---|---|---|---|---|
| lumen | Claude | 7 | 7 | 7 | 6.5 | 6 | 4.5 | 6.81 |
| lumen | Codex | 7.5 | 8 | 7.5 | 7.5 | 8 | 7 | 8.04 |
| atelier | Claude | 6.5 | 7 | 6.5 | 6 | 6 | 5 | 6.63 |
| atelier | Codex | 7.5 | 8 | 7 | 7.5 | 7.5 | 6.5 | 7.74 |
| macos | Claude | 7 | 7.5 | 7 | 6.5 | 7 | 6 | 7.21 |
| macos | Codex | 7.5 | 8 | 7.5 | 7.5 | 7 | 6.5 | 7.81 |
| graphite | Claude | 7 | 7.5 | 7 | 6.5 | 6.5 | 5.5 | 7.08 |
| graphite | Codex | 7 | 7.5 | 7 | 7 | 7.5 | 6 | 7.57 |
| relief | Claude | 6.5 | 7 | 6.5 | 6.5 | 6 | 4.5 | 6.65 |
| relief | Codex | 7.5 | 7.5 | 7 | 7 | 7.5 | 6 | 7.46 |

Claude facets (min/mean): typography 6.5/7.0, contrast 6.5/7.3, placement 5/6.8, hierarchy 6/6.7, controls 5/6.6, density 6/7.1, efficiency 4.5/6.7, clarity 6/7.1, feedback 6/7.3, consistency 5.5/6.8, accessibility 6/6.5

Codex facets (min/mean): typography 7/8.2, contrast 6/6.9, placement 7/8.1, hierarchy 6.5/7.5, controls 6.5/7.7, density 6.5/7.8, efficiency 6.5/8.0, clarity 6.5/7.8, feedback 7.5/8.3, consistency 7.5/8.1, accessibility 6/6.8

### What changed between rounds

- **After r01** (5a00c1e3f), a design pass:
  - Every state of a task sits in the request's frame: the header holds the request, with one line under it, then the rows, then a box.
  - The first row opens chosen, and Return's hint names the action (Choose, Use address, Open draft).
  - Account rows wear their mark, email rows say who wrote, and the From question names whom it's for.
  - Send schedules the asked time, and says so on the button.
  - The reminder snack names the email, and the sidebar's Ask row has a dot while something waits.
- **After r02** (9fd7990da):
  - Stop is one stable element. A step's arrival had swapped it, so a focused Stop lost the keys and Return let the draft open.
  - Steps already done stay as a ticked trail.
  - A stopped task says nothing was written or set.
  - A declined or stopped request comes back in the box, selected.
  - The box is a combobox naming its list and the chosen row.
  - Email rows show their opening words.
  - The sidebar row shows work going on and a waiting question.
  - Undo on Ask's reminder says "Reminder removed".
- **After r03** (71b448920), the choice screen:
  - The box narrows the rows. A full address is a row of its own, and other words ask only as an explicit "Ask “…” instead" row, so the task is never dropped silently.
  - What was chosen stays ticked above each next step.
  - From lists the account that last wrote to the person first, each saying when (backend: `wrote` on account options).
  - Emails take two lines with their day, and lists show five whole rows.
  - The row chosen survives Ask closing.
  - There is one Stop, carrying Esc, and the keys' line says closing keeps it working.
  - Declines are marked.
  - The reminder snack names the sender, and the keys go back to the list after a reminder.
- **After r04** (2a90a1374):
  - One trail runs through steps, picks and questions back.
  - The chosen row carries Return's key.
  - Account names form a column, and namesakes are told apart by an address in full ink.
  - A choice that found nobody takes the typed address.
  - The ready row says what's true: "I have what I need to write to…" over "Write the email to…".
  - A snack says the address, account and time Ask settled as the draft opens.
  - The picker puts ⌘↵ on the asked time.
  - The sidebar row says what waits, in words.
  - Two changes were tried here and taken back after r05: the declined request moved into the header (Return asked again), and Send was renamed Schedule.
- **After r05** (674cb7492, unrated: the round cap was reached):
  - Those two were reverted. The header-with-Return read as a loop and a static title, and Declined fell from 8.5 to 7–8 at Codex. "Schedule" wrapped the composer's foot at 1100×700.
  - A lookup that found nobody is no longer ticked as done.

### What stayed under 9, and why

- **Owner decisions the raters mark down:**
  - Placeholders are lighter on purpose (secondary at 60 %), and every round marked the box's instructions as too faint.
  - There are no "Written with AI" labels (plan 442), but Claude asked each round for the landed draft to say Ask wrote it.
  - The Undo pill's draining border is the countdown (plan 182), which raters read as a broken focus ring.
- **The design system's selected-row fill** reads faint in dark. Round 4 added Return's key on the chosen row rather than changing the palette's fill for one page.
- **Choice evidence:**
  - Raters want to inspect an email before choosing it (a preview), a reason the first row is first, and more than an address between namesakes.
  - Ordering by recency is the engine's (§3). A preview is a new surface, not a polish fix.
- **Hierarchy on the choice screen:** with the full trail, the question sits under four or five ticked lines. Codex marks the history as outranking the decision. A collapsed trail was not tried.
- **Landing:**
  - The composer's chip and From show names, not addresses. Round 4's snack says them, but only for a moment.
  - The two snacks (reminder, draft) differ in anatomy.
  - Send later's device condition shows only in the picker.
- **Esc stops a running task** (plan 162) while Esc closes Ask elsewhere. The keys' line says closing keeps it working, but Claude still marks the two as inconsistent.
- **Tab order:** the choice rows are reached by arrows from the box (a combobox), not by Tab, and the header's `+` is icon-only. Both follow the palette's established pattern.

## Codex code review of the landing series (2026-12-13)

The From fix, plan 448's doc and the rating's commits, reviewed together (`d20d78d54..260f39e5e`). There were twelve findings. Ten were fixed, each with a regression test that fails without its fix:

1. **An exact address kept a longer one beside it.** "sam@work.com" also kept "sam@work.com.au". A whole address a row has is now that row alone (`choiceRows`, `ask-running.test.tsx`).
2. **⌘↵ in Send later sent now, beside the asked time it was shown on.** The send keys now do what the row they are shown on does, wherever focus is (`send-later-picker.test.tsx`).
3. **Send scheduled a guessed time.** The weekend's Saturday, or "at 10" read as morning, became what Send did. The handoff's `sendAt` is now `{at, exact}`. Only an exact instant is what Send schedules, said on Send and in the landing's snack. A guess is a row in Send later and never takes ⌘↵ (`ask-task.test.ts`, `compose.test.ts`, `send-later-picker.test.tsx`).
4. **Send's asked time dropped "Don't send if they reply".** A reply still in its conversation now takes the switch with the time, as the picker's row does (`compose.test.ts`).
5. **One account's busy page hid the other account.** `heardOn` read 20 threads once. Each search now leaves out the accounts already found, and a page of only Spam or Trash reads on. The search is bounded by the number of accounts plus two pages (`ask-task.test.ts`).
6. **"Forwards bypass the From rule."** By design: a forward keeps its conversation's account (§3.3). Owner decision 3's wording said otherwise and now says new emails only.
7. **A trashed message in a live conversation can count as mail that came to an account.** Not fixed. It needs per-message Spam and Trash exclusion in both stores' sender search, for a rare case in which the worst outcome is From choosing an account the person really did write to. Left for a store change.
8. **Words that filtered out the chosen row left nothing chosen, so Return did nothing.** When the shown rows change, the first row left is chosen (`ask-task.spec.ts`).
9. **Closing Ask lost a choice's typed words.** This hit a request with no conversation yet, and a filtered row was never restored. The words and the row are now kept by the choice's token, at most eight, and restored together (`ask-task.spec.ts`).
10. **The box named the wrong active row, or none.** cmdk's `selectedItemId` doesn't follow a row chosen for it. `aria-activedescendant` is now read off the row cmdk marks selected (`ask-task.spec.ts`).
11. **An email choice showed your own reply's words and day under the sender's name.** A conversation's row now says its sender's own newest message's words and day. The handle keeps them as a read conversation is tagged, and a choice reads its rows' conversations (at most eight) (`ask-task.test.ts`).
12. **The sidebar's visible words weren't in its name.** It read "Needs your choice" but was named "Ask your mail". The name now starts with the words shown: "Needs your choice, in Ask your mail", in English and Spanish (`ask-task.spec.ts`).

