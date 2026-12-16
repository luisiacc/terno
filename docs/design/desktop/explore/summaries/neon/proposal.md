# Summary Card Redesign — Neon (Council Round 1)

## 1. Diagnosis: Why the current card looks weird and reads long

Looking at [owner-screenshot.jpg](../owner-screenshot.jpg) alongside [`thread-summary.tsx`](../../../../../apps/web/src/components/thread-summary.tsx) and [`summarize.ts`](../../../../../packages/ai/src/summarize.ts), the problem isn't one bug — it's five small compromises from plans 148, 162, 241, and 279 colliding on one screen:

1. **Visual weight inversion and jagged alignment.**
   Inside the Whisper card, the summary paragraph is regular weight (`400`), while the rows underneath are `font-medium` (`500`). The supporting rows visually outweigh the summary itself. Worse, every row starts with a variable-width muted prefix (`Tristin asks ·` ≈ 92 px, `Date ·` ≈ 40 px, `Waiting on ·` ≈ 82 px), so the bold text starts at a different X-offset on every line. Instead of reading like a calm Apple Mail card, the bottom half looks like an unaligned debug log glued under a paragraph.

2. **Inline `↩ Reply` collides with the sentence.**
   In `thread-summary.tsx:83–102`, the ghost `Reply` button sits inline right after the item text (`RSVP yes, no, or maybe?  ↩ Reply`) in the same font size and foreground ink, with no structural separation. At a glance it reads like the next word in the sentence. On a Google Calendar invite — where replying by email doesn't even update Google Calendar (plan 464) — offering `↩ Reply` on a synthesized RSVP prompt is actively wrong.

3. **Four-way repetition of the same date — and a 67-character `Date` row.**
   On the screenshot, the meeting time appears four times before the email body even starts:
   - **Subject:** `Invitation: … @ Thu Dec 17, 2026 3pm - 3:30pm (CST)`
   - **What matters row:** `○ Thursday 3:00 PM · Invited: Luisiacc LLC | Reddit Discovery Meeting`
   - **Summary prose:** `…on Thursday 17 December at 3pm CST…`
   - **Summary `Date` row:** `Date · Discovery meeting with Tristin Spruill, Thursday 17 December, 3–3:30pm CST`

   Three code decisions created this:
   - Plan 279 (v10) explicitly told the model to emit *"every deadline, payment, appointment or meeting… as a row of its own **even when the summary names it**"* (`summarize.ts:202`) and exempted `kind === "date"` from `repeats()` (`summarize.ts:442`).
   - `thread-summary.tsx:125` (`ASKED = new Set(["action"])`) only deduplicates `action` rows against `said` (the What matters row), leaving `date` and `question` rows unchecked, and the prompt never tells the model that `<subject>` is already displayed in 26 px display type right above the card.
   - `<style>` (`summarize.ts:250`) mandates long British prose dates (`"Thursday 17 December"`), while the rest of Terno (`packages/client/src/format.ts`) uses crisp short dates (`Thu, Dec 17`, `3:00 PM`).

4. **The summary summarizes the envelope and misses the body.**
   In the screenshot, the *only* information not already in the subject or What matters row is inside Tristin's message body: the 3-point agenda (Introductions, Overview of Your Business & Marketing Goals, Why Reddit), the offer to email topics in advance, and the Google Meet link. The current card spends five lines repeating the envelope and omits the agenda completely.

5. **How this breaks across common mail types:**
   - **Calendar invitations:** 3–4× date echo, fake `question` row (`RSVP yes, no, or maybe?` triggered by `summarize.ts:221`'s "yes or no choice" rule), misses agenda/notes.
   - **Person asking two things:** Writes a warm-up paragraph paraphrasing the email, then repeats both asks in jagged `Name asks ·` / `To do ·` rows with mid-line `Reply` buttons.
   - **Receipts / shipping notices:** Turns two structured facts (item + total, carrier + ETA) into sluggish prose *plus* a redundant `Date · Package arrives…` row.
   - **Newsletters / announcements:** Jams 3–4 unrelated topics into one semicolon-chained paragraph (`;`) with zero scannability and empty `items`.
   - **Long multi-person threads:** Needs a crisp state change (who agreed, why a date moved) clearly separated from open asks and what you're waiting on — without repeating the moved date in both prose and a `Date` row.
   - **Processes with steps (plan 241):** Already fixed over-extraction of future steps, which must be preserved; prose still runs long when naming later steps alongside the current ask.

---

## 2. Direct answer: Should the summary become list items instead of a prose sentence?

**Partly — yes for multi-point mail, no as a forced rule for one-fact mail, and never at the expense of a stored 1-sentence `summary`.**

Why **pure bullets everywhere** isn't enough on its own:
- **Simple 1-fact emails look robotic as a 1-bullet list.** *"Laura received October's invoice"* or a bare shipping confirmation reads more naturally as a single plain line than `• Laura received October's invoice`.
- **Downstream coupling requires a clean 1-sentence `summary` string.** `summaryLine` (`packages/backend/src/today.ts:1075`) takes `firstSentence(body.summary)` for What matters and People ("Last time"), and mobile (`apps/mobile/src/ui/reader-ai.tsx:143`) currently renders `summary.summary` alone.

Why **the owner's instinct toward list items is right**:
- **Scanning beats reading.** Nobody opens a summary card wanting a 3-sentence essay with semicolons followed by a second unaligned list. Two to four crisp bullets (≤ 12 words each) communicate an agenda, a receipt, a newsletter, or a multi-ask email in under two seconds.
- **One unified visual rhythm.** Putting body points and open asks on one shared left rail eliminates the "split personality" (prose + bold log) that makes the current card look weird.

---

## 3. Two Distinct Directions

Both directions share four foundational fixes that apply regardless of layout:
- **Short dates everywhere:** Switch `<style>` from `"Thursday 17 December"` to compact dates matching Terno's formatter: **`Thu, Dec 17`** / **`Dec 17, 3–3:30 PM`** (omit current year; omit timezone unless remote/ambiguous; Spanish: **`jue 17 dic`**, **`17 dic, 15:00–15:30`**).
- **Subject-aware rule:** Tell the model `<subject>` is already visible right above the card — don't repeat the title, date, or time unless a later message changed them.
- **Retire `date` and `decision` as generated item kinds:** v12 prompt emits only **`action`**, **`question`**, and **`waiting`**. Decisions belong in the summary/points; dates attach via `due` to the action/question they govern, or live inside a concise summary line/bullet. Keep `SUMMARY_ITEM_KINDS` in `@terno/core` unchanged so stored v11 rows stay valid (plan 267).
- **No fake calendar-RSVP questions & wider `said` deduplication:** Prompt explicitly excludes calendar invitation RSVP boilerplate ("Yes/No/Maybe") from `question` items. In `thread-summary.tsx`, expand deduplication against `said` (What matters) to suppress stored v11 `date` rows for the same event/day and `question` rows that repeat `said`.

Where the two directions diverge is the **card architecture itself**:

---

### Direction 1: Unified Bullet Brief *(List-first, zero prefix labels)*

The card stops being "paragraph + metadata log" and becomes **one crisp, scannable brief**.

#### Rules
- **1-fact mail** (simple acknowledgement, bare confirmation, short update with no asks): **1 plain sentence**, no bullet dot, ≤ 140 chars.
- **Everything else** (invitations with an agenda, receipts, multi-ask mail, newsletters, long threads): **2 to 4 concise bullets**, all sharing **one single vertical left edge**:
  - **Informational bullets (`points`, 0–3):** Muted small dot (`•`), regular ink (`400`), ≤ 12 words / 100 chars each. Covers distinct body facts not in the subject (agenda, items + price, carrier + ETA, decisions, why a plan changed).
  - **Actionable bullets (`items`: `action`, `question`, `waiting`):** Continue on the **exact same left rail** (with a subtle 4 px group breath when following `points`). No `"Tristin asks ·"`, `"To do ·"`, or `"Date ·"` prefixes!
    - `action` / `question`: Subtle ink dot (`●`, `foreground/70`) + `font-medium` (`500`) text (≤ 12 words / 100 chars) + optional muted trailing date (`· by Fri, Dec 18`) + quiet right-aligned/trailing `Reply` button **only when `byReply: true`**, and quiet source jump (`Ana, Dec 14 →`) on multi-message threads.
    - `waiting`: Quiet hollow dot (`○`) + regular weight text starting with the person (`Waiting on Priya: updated insurance certificate`).
    - `overdue`: Inline muted/destructive tag at the end (`· Overdue Nov 13`), never pushing the text column right.
- **Header:** Compact 38 px header with quiet `Summary` (`text-xs font-medium text-muted-foreground`) + chevron + icon-only Copy on the right, so the card's content — not the word "Summary" — is the first read.
- **`Since <date>` toggle (plan 279):** When viewing `Since <date>`, the top informational bullet is `since.text` (1 crisp bullet on what changed) followed by items from the new messages first. Toggling to `Whole conversation` swaps back to `points` + all items.
- **When it shows less / nothing:** A bare calendar invite whose body has zero notes/agenda beyond the subject/header gets a 1-line summary (or, as an optional backend follow-up, skips auto-summarizing bare `.ics` invites whose non-template body is < 20 words).

#### Schema, Prompt, Validate & Card Changes
- **Schema (`packages/ai/src/summarize.ts`):**
  - **Field order stays `items` first** (preserving plan 279's "Structure Tax" recall win on GPT Luna): `{ items, points, summary, since? }`.
  - `items`: `action` | `question` | `waiting` only; `ITEM_MAX_CHARS = 110`; prompt asks for ≤ 3–4 (validate keeps cap at 6 asks + 2 waiting so `summaryAsksNothing` never drops a 5th real ask).
  - `points`: `string[]` (0–3 bullets, `POINT_MAX_CHARS = 110`). Required in strict `json_schema`, leniently preprocessed to `[]` for non-strict servers. Empty (`[]`) when a single sentence says it all.
  - `summary`: 1 crisp sentence (`SUMMARY_MAX_CHARS = 160`) — used as the card's body when `points` is empty, and directly consumed by `summaryLine` (What matters / People) and mobile.
  - `validate`: Drops `points` that duplicate `items` (via `repeats()`), enforces compact-date / no-fading-words / amount checks across `summary`, `points`, and `items`, and removes the `i.kind === "date"` repeat exemption.
  - `SUMMARY_PROMPT_VERSION`: `11` → `12`. (`SUMMARY_WHO_ACTS_SINCE` remains `7`.)
- **Core & Backend (`packages/core/src/ai.ts`, `packages/backend/src/summaries.ts`):** Add optional `points?: string[]` to `AiSummary` and pass it through `viewOf`. **No SQLite/IndexedDB schema migration** (`body_json` is JSON, plan 267).
- **Card (`apps/web/src/components/thread-summary.tsx`):** Render `points` (if ≥ 2) or `summary` (if `points` empty), then `items` on the shared bullet rail. Stored v11 summaries (which have no `points`) automatically render `summary` + filtered `items` in the cleaner rail, suppressing redundant `date` rows.
- **i18n (`en.ts`, `es.ts`):** Keep `summary.kind.*` for Copy/accessibility (`aria-label` on action/question/waiting dots so screen readers still announce "To do", "Question", "Waiting on"), remove visual `"Name asks"` prefix noise.

#### Costs & Risks
- **What matters / People / Mobile coupling:** **Zero breakage.** `summaryAsksNothing` reads `body.summary` (string) + `body.items` (`action`/`question`); `summaryLine` reads `firstSentence(body.summary)`; mobile reads `summary.summary`.
- **Main eval risk:** GPT Luna might occasionally place a soft ask into `points` instead of `items` (which could drop a thread from What matters' Needs you). Mitigated by keeping `items` **first** in schema order + explicit prompt rule ("Never put a to-do or question for the reader in `points`") + measuring ask-loss on the 516-thread corpus (~$1–3 Luna + judge run).
- **Token/latency cost:** Roughly neutral or **faster** (shorter `summary` + no verbose `Date` rows offset the 2–3 short `points`).

---

### Direction 2: Gist + Aligned Rail *(Tight prose + hairline-separated 3-column action footer)*

Keep prose as prose — no bullet dots — and fix the weird look through **editorial restraint and strict grid alignment**.

#### Rules
- **Top zone (The Gist):** 1–2 plain sentences, ≤ 220 chars (down from 800). Regular weight (`400`), `text-sm`, subject-aware, compact dates. For purely informational mail (calendar invites with notes, receipts, newsletters, acknowledgements), **the card ends here** — no rows at all.
- **Bottom zone (The Action Rail — only when `items` is non-empty):**
  - Separated from the prose by a subtle hairline (`border-t border-border/50`, `mt-3 pt-2.5`) — honoring Terno's "hairlines rather than boxes" principle.
  - **Strict 3-column grid** (`grid-cols-[4.5rem_1fr_auto]`, collapsing cleanly on narrow widths):
    1. **Fixed label column (muted `text-xs`):** Short, uniform labels only — `To do`, `Question`, `Waiting`, `Overdue`. Never variable-width `"Tristin asks"` (who asked is already in the subject/sender or the source jump!). Never `Date` or `Decision`.
    2. **Aligned text column (`text-sm`, `font-medium`):** Every row starts on the **exact same vertical line**, never jagged.
    3. **Right-aligned trailing column:** Compact due date (`tabular-nums`, muted `text-xs`, e.g. `by Fri, Dec 18`), quiet `↩ Reply` ghost button (only when `byReply: true`), and source jump (`Ana, Dec 14 →`) cleanly separated from the prose instead of bumping into the question mark.
- **Header & `Since` toggle:** Keeps Terno's existing `AI_HEADER` anatomy (matching Reply ready and Follow-ups), with `Since <date> | Whole conversation` swapping only the top gist while the hairline rail underneath stays anchored.

#### Schema, Prompt, Validate & Card Changes
- **Schema (`packages/ai/src/summarize.ts`):** **Zero schema shape change** — keeps `{ items, summary, since? }` intact!
  - Tightens `SUMMARY_MAX_CHARS` (`800` → `260`) and `ITEM_MAX_CHARS` (`200` → `110`).
  - Prompt restricts `items` to `action`, `question`, `waiting` (drops `date` and `decision`), adds subject-awareness, compact dates, and the calendar-RSVP exclusion.
  - `SUMMARY_PROMPT_VERSION`: `11` → `12`.
- **Card (`apps/web/src/components/thread-summary.tsx`):** Replaces inline `flex-wrap` prefix rows with the hairline-separated 3-column grid; removes `summary.kind.asks` (`"{name} asks"`) in favour of fixed `"Question"` / `"Pregunta"`; hides redundant `date` rows on stored v11 summaries.

#### Costs & Risks
- **What matters / People / Mobile coupling:** **Zero change, zero schema risk.** Lowest regression surface against plan 279's tuned GPT Luna prompt — Luna already knows `{ items, summary, since }` cold.
- **Trade-off:** On multi-topic mail (newsletters, agendas with 3 points, receipts with tracking + total + items), a 1–2 sentence prose block is still slower to scan than bullets and more prone to semicolon stuffing. On narrow windows (~380 px reader min), a 3-column grid has to wrap the trailing column underneath, re-introducing vertical height.

---

## 4. Visual Mock-ups

Open [`mockups.html`](./mockups.html) in a browser to inspect both directions in Atelier Light (with a Dark toggle and an interactive `Since Dec 14 | Whole conversation` switch on the multi-person thread) across five realistic emails:
1. **Google Calendar invitation** (owner's screenshot): **Current vs Direction 1 vs Direction 2** — full reader context including Subject, What matters row, and message body.
2. **Person asking two things** (Elena Morales — Q1 pricing deck + partner intro).
3. **Shipping / receipt notice** (Field Supply — order #84192).
4. **Long multi-person thread** (Office lease renewal, 8 messages, `byReply: false` action, `Waiting on`, source jumps, interactive `Since` toggle).
5. **Multi-topic newsletter** (Weekly Engineering Digest — showing where bullets decisively beat prose).

---

## TL;DR & Recommendation

- **Root cause:** The card looks weird because bold, jagged-prefix rows (`Tristin asks ·`, `Date ·`) outweigh regular-weight prose, `↩ Reply` floats mid-sentence, and v10's mandatory `Date` row + verbose dates repeat the subject and What matters row up to four times.
- **On bullets:** **Yes for multi-point mail, no for 1-fact mail** — use concise list items when there are multiple takeaways or asks, and a single plain line when one sentence says it all.
- **Non-negotiable shared fixes:** Compact dates (`Thu, Dec 17, 3–3:30 PM`), subject-awareness, dropping `date`/`decision` rows from v12, excluding calendar RSVP boilerplate from `question`, and expanding `said` deduplication in the card.
- **Two directions:** **Direction 1 (Unified Bullet Brief)** puts body points and open asks on one clean, prefix-free left rail (preserving `body.summary` for What matters/mobile); **Direction 2 (Gist + Aligned Rail)** keeps 1–2 prose sentences above a hairline-separated 3-column action rail.
- **My recommendation: Direction 1 (Unified Bullet Brief).** It directly solves scannability across *every* email archetype (invitations, receipts, newsletters, multi-ask, long threads), kills jagged prefixes completely, keeps `summaryAsksNothing` and `summaryLine` intact via `items`-first JSON + a 1-line `summary`, and feels unmistakably lighter and calmer in Atelier.
