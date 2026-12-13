# Plan 446 round 3 — Neon review of merged plan

**Verdict: 8 concrete objections (no agreement yet — ready to agree once these 8 are fixed).**

I agree with the merged plan's core direction on the points Round 2 settled: keeping today's `askPlan` v10 byte-for-byte on clear questions via a local prefix gate + minimal 3-way fallback; hybrid single-call fast path with a bounded read-only loop over the text-only relay; code-enforced safety checks (handles only, `mode: "new"` default, uncapped contact lookup, header-only `sentHeadersTo`, create-only landing, Space/Spam guards); holding Pro at $15 pending real D1 account-month replay; and leaving Pro's Sol-vs-Sonnet decision and forward/reminder boundaries to the owner.

The 8 objections below are concrete code/contract mismatches and safety regressions introduced in the merge (especially in the four new mechanics). No experiment was run ($0 spent in round 3); every point is settled by the code and Round 2's real-mail evidence.

---

### 1. §1 (`One entry, three routes`, lines 55–68): Loose task-verb shortcut leaks plain questions across two AI companies, breaks follow-ups, and breaks mobile `ai.ask`

- **What's wrong:**
  1. Routing bare task verbs (`write/draft/reply/forward/remind…, escribe/responde/reenvía/recuérdame…`, line 58) straight to `TaskService` misroutes common questions and noun phrases (`"remind me when my lease renews"`, `"recuérdame qué me dijo Ana"`, `"draft invoices from Acme"`, `"reply from Sam about Atlas"`, `"send recruiters to Recruiting"` — note `"send … to …"` is Plan 143's canonical filing verb at `packages/ai/src/actions.ts:65,211` and `apps/web/src/lib/imperative.ts:12`). When Pro routes `askTask` to Sol (OpenAI), every such question hits **OpenAI first**, then exits back to `askPlan` + `ask` (**Anthropic**), violating §6 line 164 (*"Questions stay on one company, as plan 141 §6 decided"*) and `packages/backend/src/ask.ts:187–194` while adding ~1.6 s and 8× planning cost.
  2. Follow-ups in an open Ask conversation (`p.conversationId !== undefined`, `packages/backend/src/ask.ts:244–252`) carry `earlier` turns and sources, but `TaskPlan` (lines 77–85) takes no `earlier` context: `"remind me what else she asked"` bounces through Sol, while `"reply to her that Monday works"` or `"Send it tomorrow at 10"` (§4 line 129) has no referent for `"her"`/`"it"`.
  3. Mobile calls the same `ai.ask` RPC (`packages/core/src/rpc/contract.ts:1711`, `packages/client/src/ask-session.ts:205`) and only handles `r.status === "command"` before reading `r.turn` (`packages/client/src/ask-session.ts:132–152`). Without an opt-in capability flag, mobile inputs matching a task verb will burn `askTask` calls and return unhandled task/choice results.
- **Exact fix:**
  1. Restrict the task-verb shortcut in `routeAskInput` to **unambiguous multi-word imperative task shapes** (e.g., `^(?:write|draft|compose|escribe|redacta)\s+(?:an?\s+|un(?:a)?\s+)?(?:email|mail|message|draft|reply|note|correo|mensaje|borrador|respuesta)\b`, `^(?:write|email|reply|respond|escribe|escríbele|responde|respóndele)\s+(?:to|a)\b`, `^(?:forward|reenvía|reenviar)\s+(?!looking\b)`, and `^(?:remind\s+me|recuérdame)\b` **only when not followed by** an EN/ES interrogative `what|when|where|who|why|how|which|if|whether|qué|cuándo|dónde|quién|por\s+qué|cómo|cuál|si`), excluding filing shapes (`apps/web/src/lib/imperative.ts:12`) and quotes/search operators (`apps/web/src/lib/imperative.ts:20–22`). Add 0% question-to-`askTask` leakage on EN/ES `"remind me <wh>"` and noun-phrase controls to §8's release gate.
  2. Add `tasks?: boolean` (default `false`) to `ai.ask` (`packages/core/src/rpc/contract.ts:1711`); desktop passes `tasks: true` (`apps/web/src/lib/ask.ts:209`), mobile omits it (`packages/client/src/ask-session.ts:205`), and the backend returns `{ status: "command" }` when `tasks !== true` so mobile stays questions-only at zero task-engine cost.
  3. When `p.conversationId !== undefined`, never bypass `askPlan` via the prefix shortcut; pass `earlier` through the three-way planner, and when a follow-up routes to `task`, pass `earlier` turns and their in-scope `AskTurn.sources` as pre-offered `t` handles into `TaskService`.

---

### 2. §2 & §9 (`The task engine`, lines 74–100; `Order of work`, line 209): Step 1 auto-handoff on `source` re-introduces R2's wrong-recipient bug, Step 1→2 drops cache/evidence and lacks a hard request cap, and Step 6 cannot ship the real Sam typo

- **What's wrong:**
  1. Line 88 auto-hands off right after Step 1 (`planTask`) whenever `people`, `from`, and `source` "resolve uniquely" locally. That re-introduces the exact **1 wrong action** bug from Round 2 (`t12`, `docs/plans/drafts/446-neon-r2.md:30,111`): `ContactIndex` indexes domain labels (`packages/store/src/autocomplete/contacts.ts:368`), so a company name like `"Acme"` can match a single employee/noreply contact, and a literal `source.topic` keyword can uniquely hit one stale or unrelated thread in a 17k-thread mailbox without the model ever reading it. In Neon's R2 table (line 42), `Hybrid, Sol low`'s 1-call / 1.6 s fast path only ran for **no-source `mode: "new"` drafts**.
  2. Running Step 1 (`planTask`) and Step 2 (the tool loop) as two separate prompts/schemas breaks the prompt cache boundary (`packages/ai/src/openai-chat.ts:138–150`, `packages/ai/src/anthropic.ts:9–13`), and the plan does not specify passing Step 1's local resolution results and minted handles into Step 2 (causing Step 2 to waste a turn repeating Step 1's lookups).
  3. `runLadder` (`packages/ai/src/ladder.ts:45–47,100–102,122–156`) only accepts a single user `prompt` (not multi-turn `messages`) and resets `repairsLeft` on output-mode downgrade (`ladder.ts:138–140`), so *"At most 5 turns"* (line 99) does **not** cap total provider requests.
  4. Edit-distance ≤ 2 fuzzy suggestions appear only in Step 2's `findPeople` tool (line 94), not in §3 item 1 / Step 1 (line 112). Because the owner's own Sam sentence has a 1-letter surname typo (line 44), §9 Step 6 (*"The Sam flow ships here"*, line 209) cannot resolve it until Step 7.
- **Exact fix:**
  1. Restrict Step 1's 1-call fast handoff to **no-source `mode: "new"` drafts** (plus `schedule` on a new draft, or `reply`/`forward`/`remind` **only** when `source.topic === null && source.latest === true` on a uniquely-resolved person's newest live thread), matching contacts on **name or full-address tokens only (never domain-label tokens alone)** (`packages/store/src/autocomplete/contacts.ts:368,1192–1221`). Any request with `source.topic !== null`, a company/domain-only reference, `summarize`, or compound extras enters Step 2.
  2. Move edit-distance ≤ 2 fuzzy suggestions into §3 item 1 (shared by Step 1 and Step 2's `findPeople`, never auto-picked) so Step 1 immediately offers a disambiguation choice on typos and Step 6 genuinely ships the Sam flow.
  3. Either unify Step 1 and Step 2 under one static cached system prompt + union schema (matching what `Hybrid, Sol low` actually measured in line 42) or seed Step 2's initial user message with Step 1's `TaskPlan`, local misses, and already-minted handles so Step 2 never repeats Step 1's lookups.
  4. Extend `runLadder` (`packages/ai/src/ladder.ts:100–156`) to accept a bounded prior `messages` array and wrap the whole task engine in `countedTransport` (`packages/ai/src/actions.ts:179–188`, e.g., max 8 provider requests including repairs) in addition to input-token and USD budgets.

---

### 3. §2, §3 & §9 (`lines 77–85, 106, 128, 202–212`): Missing `summarize` mode and missing `WritingService` / `ai.compose` untrusted source-material contract

- **What's wrong:**
  1. §4 line 128 ships `"Summarize the latest proposal and draft Jo the highlights"`, yet `TaskPlan` (lines 77–85) has no `summarize` flag/mode to trigger Ask's cited reader before drafting.
  2. §2 line 106 states that material found by the loop *"travels as cited, re-read passages in the writer's untrusted material block, never inside the instruction."* **No such block or RPC parameter exists in the codebase:**
     - `ai.compose` (`packages/core/src/rpc/contract.ts:1820–1863`) and `startRun` (`apps/web/src/lib/ai-draft.ts:1084–1104`) accept only one `threadId?: number` (the replied-to thread).
     - `ComposeInput` (`packages/ai/src/writing.ts:107–123`) only has `mentions` (`<mail_naming_recipient>`), which `WRITING_RULES` (`packages/ai/src/writing.ts:24–36`) restricts to mail naming someone the user has never written to, and `WritingService.assemble` (`packages/backend/src/writing.ts:590`) only populates `mentions` when `kind === "new" && threadId === undefined && history === "none" && past.length === 0`.
     - `WritingService.assemble` (`packages/backend/src/writing.ts:648`) also omits `thread.map((t) => t.from)` from `snapshot.authorized`, which caused `checkSpecifics` to flag the original sender's address on forwards in Round 2 (`docs/plans/drafts/446-neon-r2.md:120`).
- **Exact fix:**
  - Add `summarize: boolean` to `TaskPlan` (lines 77–85) and add this explicit refactor to §3 and §9:
    1. Extend `ai.compose` (`packages/core/src/rpc/contract.ts:1820–1863`) and `startRun` (`apps/web/src/lib/ai-draft.ts:1084–1104`) with bounded `sourceMessageIds?: number[]` (never raw model-generated prose).
    2. In `WritingService`, check AI-on, non-Spam, non-Trash, and Space scope for every source message in `refuseAiOff` (`packages/backend/src/writing.ts:299–303`) and include their stamps in `snapshotKey` (`packages/backend/src/writing.ts:694–718`).
    3. Re-read those passages from the store in `assemble` into a new `<reference_mail>` untrusted block in `ComposeInput`, `DATA_TAGS`, `WRITING_RULES` (bumping `WRITING_PROMPT_VERSION` from 10, `packages/ai/src/writing.ts:12,24–36,89,107–123,211–234`), and `fitDraftBudget` (`packages/backend/src/writing.ts:603–615`).
    4. Include the re-read reference passages and `thread.map((t) => t.from)` in `snapshot.authorized` (`packages/backend/src/writing.ts:648`).

---

### 4. §2 (`lines 81, 92–105, 114–117`): The tie-forcing rules over-trigger on topic-disambiguated replies and explicit `"last"` requests, and the handle contract leaves gaps for thread senders and `From`

- **What's wrong:**
  1. Line 104 forces a choice whenever *"the chosen person has a namesake with history in scope"*. On a topic-anchored reply (`"Reply to Ana's last email about Atlas"` where Ana has work + personal Gmail, `t08`, `docs/plans/drafts/446-neon-r2.md:32,113`, or there are two Anas) with only one `"Atlas"` thread, forcing a namesake choice breaks valid disambiguation. Likewise, on `"Write to Ana García"`, checking first-name namesakes instead of matches for the user's literal `people[].text` span falsely forces a choice.
  2. Line 104 also forces a choice on any identical-subject sibling *"in the results"*. That conflicts with `source.latest: true` (`line 81`, `"Reply to Ana's last email about …"`, `line 126`) on recurring weekly/monthly threads from different weeks (`t10`), and when `latest: false` it trusts only what `searchThreads` happened to return (a narrow date query by the model can hide a real sibling).
  3. The tool table (lines 92–97) only mints `p` handles from `findPeople` and `t` handles from `searchThreads`. For company-only/indirect requests (`"email whoever sent the Acme invoice"`), the model has no `p` handle for a sender discovered via `searchThreads`/`readThread`. Meanwhile, allowing the model to supply a `From` handle in `ready(handles…)` (line 103) weakens §3 item 3 if the model skips calling `sentFrom(p)`.
- **Exact fix:**
  1. Scope the person-tie check to **all exact in-scope contacts matching the user's literal `people[].text` span** (fuzzy suggestions always clarify), and skip the recipient-namesake check on `reply` once a single unambiguous source thread determines the recipient.
  2. On `source`, when `latest: false`, run a local code check on the chosen correspondent's recent in-scope threads for identical normalized subjects (independent of what `searchThreads` filtered) and force a choice on ties; when `latest: true`, pick the newest unless two identical-subject siblings fall within a tight tie window (e.g., 24 h).
  3. Have `searchThreads` and `readThread` mint `p` handles for non-own participants of offered threads, and make **`From` 100% code-owned** per §3 item 3 (the model passes only the user's literal `from` span; on `ready`, Terno always executes `sentHeadersTo` / source-account rules in code and forces an account choice on conflicts).

---

### 5. §2 & §4 (`lines 83–84, 101, 129–130`): No parser turns literal `when` phrases into timestamps, `also` compound steps are unspecified, and immediate Send Later popover collides with streaming

- **What's wrong:**
  1. `TaskPlan.when` (line 83) is only a literal phrase (`"Friday at 9"`, `"tomorrow at 10"`), and line 101 bars the model from inventing a time — yet `packages/core` has **no** EN/ES natural-language date/time parser (`packages/core/src/search/parse.ts:168`, `packages/core/src/search/parse.test.ts:71`: `parseDate("tomorrow", NOW)` returns `undefined`). The plan never specifies how `when` becomes `dueAt`/`sendAt` in `p.timezone` or how ambiguous phrases (`"Friday at 9"` AM vs PM) are handled.
  2. `TaskPlan.also: ("remind" | "star" | "schedule")[]` (line 84) appears nowhere in §4, §5, or §9: a `new` draft has no `threadId` yet for `remind`/`star`, and `reminders.set` (`apps/web/src/lib/reminders.ts:52–71`) replaces an existing reminder and mutates state that would linger if the user cancels the companion draft.
  3. `SendLaterPicker` (`apps/web/src/components/send-later-picker.tsx:21–24`) only accepts `current?: ScheduledInfo` (defaulting `picking` to `false`) and `useSendLater` (`apps/web/src/components/send-button.tsx:22–23`) only holds `{ open: string | null }`. Opening a Send Later popover immediately on draft landing (line 129) also steals focus from `startRun`'s `focusEditor(key)` (`apps/web/src/lib/ai-draft.ts:1075`) while the draft is still streaming.
- **Exact fix:**
  1. Add a deterministic EN/ES relative date/time parser in `packages/core` (taking `when`, `now`, `timezone`) returning `{ epochMs } | { ambiguous } | null`. Only auto-set a reminder (and only when the thread has no existing reminder) when it parses unambiguously to a future timestamp; otherwise open the prefilled reminder picker (`apps/web/src/lib/reminders.ts:132–146`).
  2. Extend `useSendLater` / `SendLaterPicker` (`apps/web/src/components/send-button.tsx:22–23`, `apps/web/src/components/send-later-picker.tsx:21–24`) with a per-draft `prefillSendAt` shown as a quiet prefilled schedule action (or opening the custom picker with `picking = true` once streaming finishes, never mid-stream), keeping the existing past-time recheck on press (`send-later-picker.tsx:36`, `packages/core/src/rpc/contract.ts:1335–1336`).
  3. Defer `also` (`remind`/`star` chains) to "Next" (out of release 1), or explicitly scope `also` to single-thread operations on an already-resolved `source` thread applied only after user review, never alongside an unsent `new` draft.

---

### 6. §3 item 4 (`line 118`): Multi-account Space rules cannot be saved in `FilterRule`, and `WritingService.snapshotKey` still reads wholly-Spam threads

- **What's wrong:**
  1. Line 118 claims `ai.actionStart` *"keeps a space's preview, apply and saved rule inside the space"*, dropping Astra's R2 caveat (*"or decline an unrepresentable scope"*, `docs/plans/drafts/446-astra-r2.md:16`). `ActionsService.ruleFor` creates `match: "all"` rules (`packages/backend/src/actions.ts:263–275`) and `accountConditionSchema` only holds a single `account` id (`packages/core/src/rules/schema.ts:36–41`). A 1-account Space can add `{ field: "account", op: "is", value: id }`, but a **multi-account Space (2+ accounts) cannot be represented in `FilterRule`**: negating currently excluded accounts would leak onto any account added later and can exceed `CONDITIONS_MAX = 20` (`packages/backend/src/actions.ts:49,256`).
  2. Citing only `packages/store/src/writing.ts:223–225` misses `WritingService.snapshotKey` (`packages/backend/src/writing.ts:695–702`), which runs **before** `assemble` with the same `!(m.spam && !sources.inSpam)` filter and will accept a wholly-Spam thread (`sources.inSpam === true`) and even return `{ status: "waitingBody" }` for a Spam message.
- **Exact fix:**
  1. In `ActionsService.keep` (`packages/backend/src/actions.ts:247–261`), append `{ field: "account", op: "is", value: accounts[0] }` when `accounts.length === 1`, and disable `+ new mail too` (`keep: { kind: "disabled", reason: "scope" }` with en/es copy) when `accounts.length > 1` (unless `accountConditionSchema` is extended to an account-set condition).
  2. Reject `sources.inSpam` (and strip `m.spam` unconditionally) in **both** `WritingService.snapshotKey` (`packages/backend/src/writing.ts:695–702`) and `readThreadContext` (`packages/store/src/writing.ts:223–225`).

---

### 7. §6 & Open Question 1 (`lines 155–166, 220`): `SMALL_JOBS` statement contradicts the Sol routing table, multi-provider Ask disclosures and error attribution are missing, and the `$0.23/mo` comparison conflates two engines

- **What's wrong:**
  1. **Direct code contradiction:** Line 165 says `askTask` *"stays out of `SMALL_JOBS`"*, yet `keyedRoute` (`packages/core/src/ai-routing.ts:80,98–103`) sends every job outside `SMALL_JOBS` to **Anthropic** whenever `claude` is true — contradicting the table on line 160 (`Pro and both keys: Sol, low`).
  2. **Missing disclosures and wrong error provider if `askTask` runs on OpenAI:** Four surfaces assume all of Ask runs on `routeOf("ask", ai)` (Anthropic):
     - `AskGroup` (`apps/web/src/components/settings/ai-summaries.tsx:66–76`) never calls `helperElsewhere("askTask", "ask", ai)` (unlike `DraftingGroup`, `apps/web/src/components/settings/ai-drafting.tsx:41–42,59,73`).
     - `routingLine` (`apps/web/src/lib/ai.ts:237–244`, `packages/i18n/src/locales/en.ts:1428`) tells dual-key users that Ask runs on Claude (Anthropic) alone.
     - `proRouting` (`packages/client/src/pro-routing.ts:5–41`, enforced by `apps/web/src/components/pro-routing.test.ts:14–18`) needs its own `pro.ai.job.askTask` key so Pro's disclosure doesn't list `"Ask your mail"` ambiguously under both OpenAI and Anthropic.
     - `askErrorCopy` (`apps/web/src/components/ask-page.tsx:428–430`) hardcodes `routeOf("ask", ai).provider`, so an OpenAI auth/rate-limit/outage error in `askTask` would name Claude instead of OpenAI.
     - `limiterTask` (`packages/backend/src/ai-service.ts:59`), `RELAY_FEATURES` (`packages/cloud-protocol/src/api.ts:289`), and `FEATURES` (`apps/cloud/src/admin/usage-pages.ts:58–73`) must also include `askTask`.
  3. **Framing in §6 line 164 & Open Question 1 (line 220):** Citing Astra's `$0.23/mo` saving beside Neon's loop numbers conflates Astra's single-proposal diff (`docs/plans/drafts/446-astra-r2.md:101`) with the loop/hybrid engine this plan adopts (where Sol's edge is accuracy **24/24 vs 21/24** / hybrid **23/24 0 wrong vs 20/24 1 wrong** and **-3.3 s p90**, plus -22% loop spend ≈ $0.54/mo at 240 tasks). Open Question 1 also bundles Pro with dual-key BYOK, even though dual-key BYOK can stay single-company (Sonnet) if preferred (`docs/plans/drafts/446-neon-r2.md:143`).
- **Exact fix:**
  - Add an explicit OpenAI-preferred job branch in `keyedRoute` (`packages/core/src/ai-routing.ts:98–103`, keeping `askTask` out of `SMALL_JOBS` as stated) when Sol is chosen; wire `askTask` into `limiterTask` (`packages/backend/src/ai-service.ts:59`), `RELAY_FEATURES` (`packages/cloud-protocol/src/api.ts:289`), `FEATURES` (`apps/cloud/src/admin/usage-pages.ts:58–73`), `proRouting` (`packages/client/src/pro-routing.ts:5–19` with `pro.ai.job.askTask`), `AskGroup` (`helperElsewhere("askTask", "ask", ai)`, `apps/web/src/components/settings/ai-summaries.tsx:66–76`), `routingLine` (`apps/web/src/lib/ai.ts:237–244`, `en.ts:1428` if dual-key BYOK also routes `askTask` to OpenAI), and `askErrorCopy` (`apps/web/src/components/ask-page.tsx:428–430`, passing the failing job/provider on the error).
  - Clarify in §6 line 164 that `$0.23/mo` was single-proposal-only (accuracy and tail latency are the real Pro tradeoff) and ask in Open Question 1 whether dual-key BYOK follows Pro or keeps Ask single-company.

---

### 8. §3 item 5 & §5 (`lines 119, 145–149`): Unspecified choice-resume/handoff RPC contract, event-span safety gap, `Send` guard mismatch, and silent `from` fallback in `composeLanding`

- **What's wrong:**
  1. §5 describes choices with single-use handles and task landings (`lines 146–148`), but specifies neither the new `AiAskResult` variants (`packages/core/src/ask.ts:119–124` currently has only `command | done | failed`) nor the RPC that submits the user's clicked option or typed address (`packages/core/src/rpc/contract.ts:1711`).
  2. Line 145 says `aiAsk` events carry *"only the phase, the request id and safe counts"*, yet the renderer must format *"Looking up Sam Estrein…"* and *"Searching your mail for Atlas…"* — which cannot be constructed without safe span offsets into `question` on `AiAskEvent` (`packages/core/src/ask.ts:127–134`).
  3. Line 148 says *"Send is disabled while the writer runs"*, which conflicts with Terno's composer contract (`apps/web/src/components/send-button.tsx:40–48,97`: *"aria-disabled, never disabled"*) and duplicates the existing `aiDraftHooks.blocksSend` inline guard (`apps/web/src/lib/ai-draft.ts:1954–1974`), which already intercepts Send while `phase === "writing"`.
  4. §3 item 5 (`line 119`) adds a create-only guard to `composeLanding` for replies/forwards (`apps/web/src/lib/compose.ts:668–678,883–896`), but omits `mode === "new"`'s silent `from` fallback (`apps/web/src/lib/compose.ts:757–760`): if the resolved sending account disappears mid-task, `composeLanding` silently falls back to `s.accountId ?? windowAccountList(s)[0]?.id`.
- **Exact fix:**
  1. Specify the wire contract in §5: extend `AiAskResult` (`packages/core/src/ask.ts:119–124`) with `{ status: "choice"; choice: AskChoice }` and `{ status: "handoff"; handoff: AskTaskHandoff }` (only emitted when `tasks: true`), and add one renderer-only RPC `ai.askChoose` (`{ requestId, choiceToken, selection: { optionId } | { email } }`, bound to `clientId`, space, destination, and option stamps, single-use, cleared on replace/cancel/disconnect/account-off/expiry).
  2. Add optional `labelSpan?: { start: number; end: number }` (code-verified byte/char offsets into `p.question`, so mailbox text never enters progress events) to `AiAskEvent` (`packages/core/src/ask.ts:127–134`).
  3. Replace *"Send is disabled while the writer runs"* (line 148) with reusing `aiDraftHooks.blocksSend` (`apps/web/src/lib/ai-draft.ts:1954–1974`) — keep `SendButton` non-disabled per plan 158.
  4. Add `strictFrom?: boolean` alongside `createOnly` in `composeLanding` (`apps/web/src/lib/compose.ts:757–760`) so a vanished sending account returns `NOWHERE` instead of silently switching `From`.
