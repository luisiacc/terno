# Plan 446 · Neon · Round 4 (Sign-off)

**Verdict: 3 blocking problems remain / were introduced (13 of 16 round-3 objections are fully resolved and code-consistent; ready to agree once these 3 are fixed).**

Resolved and verified against the codebase: Neon #2, #3, #4, #5, #6, #7, #8 (except the `compose.ts:986` citation below); Astra #2, #4, #6, #7, #8.

---

### 1. §1 (`One entry, three routes`, `docs/plans/446-versatile-ask.md:62–67` vs `77`; `packages/client/src/ask-session.ts:132–139,205`) — Routing diagram contradicts the client-capability rule for phone / non-task clients

- **Problem (introduced in revision):** Line 64 routes `"every phone request"` into `askPlan three-way` → `task` → `Task engine`, directly contradicting line 77 (*"The phone omits it (`packages/client/src/ask-session.ts:132–139,205`), so it sees v10 and its current `command`/`done` results only, at no task cost"*) and Astra #1 (*"Keep v10 for clients without it"*). Sending `tasks !== true` clients into `askPlan three-way` both degrades question recall (§What we measured, line 30) and, on a `task` branch, burns `askTask` spend and returns `{ status: "choice" | "handoff" }` which `packages/client/src/ask-session.ts:137–138` cannot handle (`r.turn` is undefined).
- **Exact fix:** Move non-task clients (`tasks !== true`, including phone and its follow-ups) out of line 64 (`askPlan three-way`) onto line 62 (`askPlan v10, unchanged ──► today's Ask` / existing `command`), so clients without `tasks: true` never reach `askPlan three-way` or `Task engine`.

---

### 2. §2 (`The task engine`, `docs/plans/446-versatile-ask.md:114–120` vs `136,265`) — Unconstrained `findPeople` and overbroad "any other person found in mail" leave Astra #3's audience-injection path open

- **Problem (remains from Astra #3, contradicts line 265):** `findPeople(span)` (line 114) is not restricted to frozen user spans, `ready`/`choose` (line 119) do not require minted `p` handles to satisfy their frozen role's original span or thread-provenance constraint, and line 120 (*"Any other person found in mail becomes a choice for the user"*) promotes a passage-proposed real contact into a user choice instead of rejecting it. On `"Summarize the Atlas email and draft Ana the highlights"` (or `"Write to whoever sent the Acme invoice"`), a mail passage naming another real contact (`Bob Smith`) lets the model call `findPeople("Bob Smith")` and surface Bob in `choose` (or `ready`), violating line 265 (*"a passage proposing another real contact or a filing action changes nothing"*).
- **Exact fix:** Restrict `findPeople(span)` (line 114) to frozen `people[].span` values, and bind every minted `p` handle to its provenance — either the frozen `people[].span` it matched or `(t, "sender" | "participant")` from `searchThreads`. In the shared terminal validator (§2/§3), a frozen literal `people` role accepts only `p` handles tagged with that frozen `span`; a frozen `indirect` role accepts only `p` handles from the resolved source thread (auto-filled only if that thread's unambiguous sender, with other non-own participants of that same thread becoming a choice). Reject any handle outside its frozen role's constraint — never auto-fill it and never show it in `choose`.

---

### 3. §3 items 6, 8 & 10 (`Resolution: code decides`, `docs/plans/446-versatile-ask.md:142,150–152,157`; `apps/web/src/lib/ai-draft.ts:1091–1092`; `packages/backend/src/writing.ts:524,700`; `packages/store/src/writing.ts:226`; `apps/web/src/lib/compose.ts:986`) — Forward-with-note drops the pinned source message in writing, and `strictFrom` cites the wrong fallback line

- **Problem (remains from Astra #5):**
  1. `startRun` (`apps/web/src/lib/ai-draft.ts:1092`) explicitly skips `answeringMessageId` when `d.mode === "forward"` (`d.mode !== "new" && d.mode !== "forward" && d.inReplyToMessageId !== null`). For a forward with a note (`"Forward Ana's contract to Jo saying please review"`), `ai.compose` receives `threadId` with no pinned message id, so `WritingService` (`packages/backend/src/writing.ts:524,700`) ignores `d.forwardOfMessageId` and reads/waits on `context.newestInbound` (a later participant's message) instead; `readThreadContext` (`packages/store/src/writing.ts:226`) similarly prioritizes `newestInbound` over an explicit pinned message id.
  2. Line 157 cites `compose.ts:757–760,925–927` for `strictFrom`. Lines `925–927` are forward message lookup, not an account fallback; the actual reply/forward account fallback (`const account = source ?? accounts[0]!`) is at `apps/web/src/lib/compose.ts:986`.
- **Exact fix:** In §3 items 6 & 8 (`lines 142, 150`), require `startRun` (`apps/web/src/lib/ai-draft.ts:1092`) to pass `d.forwardOfMessageId` on forwards (as `answeringMessageId` or via `sourceMessageIds` without an unscoped `threadId` fallback) and `readThreadContext` (`packages/store/src/writing.ts:226`) to prioritize the pinned message id when provided; in §3 item 10 (`line 157`), replace `compose.ts:925–927` with `apps/web/src/lib/compose.ts:986` alongside `757–760` so both account fallbacks are disabled under `strictFrom`.

---

**Nits:** State in line 108 that the fast path also emits `choice` directly on local typo/namesake/From ties (matching lines 128 & 282 for Step 6); add `DATA_TAGS` (`packages/ai/src/writing.ts:89`) to line 152 so mail cannot close `<reference_mail>`; cite `apps/web/src/components/send-later-picker.tsx:36` alongside `contract.ts:1335` on line 169 (since `compose.schedule` sends past times immediately); note on line 170 that `ifAbsent` must be threaded through `reminders.set` (`packages/core/src/rpc/contract.ts:1122`, `packages/backend/src/reminders.ts:104–113`) with a conflict-vs-missing distinction (both return `put: []` in `packages/db/src/reminders.ts:30–38`); reword line 223 (`"stays out of SMALL_JOBS, so keyed routing defaults it to Claude unless the managed override applies"`); and explicitly list Astra #6's two cases (AI-enabled account outside space, source moved to Spam during refinement) in §8 line 257.
