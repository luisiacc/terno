# Council Round 2 — Neon

Mock-ups of the converged card: [`mockups-r2.html`](mockups-r2.html) (invitation showing Today → Phase 1 → Phase 2, plus a multi-person thread with an interactive `Since | Whole` switch and a two-request mail, in Atelier light/dark).

---

## 1. Critique of the other two proposals (checked against the code)

### Fable (`fable/proposal.md` + `fable/mockups.html`)

**What’s strongest — steal it:**
- **Two-step rollout (card-only first, prompt 12 second).** Best engineering call in round 1. Stored v11 summaries already carry `kind`, `due`, `byReply`, and `messageId`, so fixing `thread-summary.tsx` ships immediate visual relief with zero prompt/eval risk and zero effect on `summaryAsksNothing`.
- **Weight = ownership.** Today `thread-summary.tsx:87` sets every row’s `item.text` to `font-medium`, making passive `Date` and `Waiting on` rows outweigh the lead. Setting `font-medium` only on `action`/`question` and `font-normal` on everything else immediately restores hierarchy.
- **Calendar invitation RSVP as `action` with `byReply: false` ("Answer the invitation").** Preserves `summaryAsksNothing` (`packages/store/src/today.ts:164`, which checks for `action` or `question`) so Needs you never regresses, while `offersReply` (`thread-summary.tsx:47`) cleanly drops the wrong `Reply` button.
- **Trailing overdue/date metadata (`· by Friday`, `· overdue, Mar 6`).** Keeps the left text rail unbroken instead of shoving a bold `"Overdue ·"` prefix into the left edge.

**What’s wrong or risky:**
- **The run-in title (`Summary Tristin Spruill…`) breaks `AI_HEADER` anatomy and forks the layout.** `apps/web/src/components/ai-card.ts:9,27` sets one 44 px header (`AI_HEADER`) across every AI card (Summary, Reply ready, Follow-ups, ⌘J), with `CollapsibleTrigger` wrapping `Summary` + chevron on the left (`thread-summary.tsx:174`). Fable moves the chevron into an absolute top-right pair (`fable/mockups.html:76`), creates a 52 px dead right gutter on the lead, and has to **abandon** the run-in layout whenever `Since` is present (`fable/mockups.html:88`), giving one card two different headers.
- **Hiding a `date` row whenever What matters shares the same `due` day (`fable/proposal.md:69`) loses real data.** A What matters row (`reader.tsx:1353`, `reader-items.ts:120`) shows only start time (`"Thursday 3:00 PM · Invited: …"`), never end time or timezone, and a conversation can have two distinct obligations on the same day. Day-only matching will silently hide end times, zones, or a second same-day commitment.
- **Slashing `validate()` ceilings (`800 → 320`, `200 → 100`) and spending the single repair slot on date-in-text style (`fable/proposal.md:98`) risks data loss.** Look at `summarize.ts:417,453-454`: `validate` has **one** repair attempt (`told`), and plan 279 explicitly warns that a repair rewrites the whole card and can lose a row the first pass got right. Spending it on formatting burns our factual safety net (hallucinated numbers/currencies/fading words), and 320 chars will clip scam warnings with addresses or Spanish leads (~15–20% longer; Example 3 at `summarize.ts:164` is already 254 chars in English).
- **Adding `until` and `time` fields to `AiSummaryItem` (`fable/proposal.md:95`).** Strict `json_schema` (`summarize.ts:104`) requires every item property on every row; doubling per-item metadata fields increases schema tax on `gpt-6-luna` at `effort: "low"` and forces the app to stitch bilingual ranges/times that compact `text` handles naturally.
- **Per-row `↩ Reply` buttons stay (`fable/mockups.html:252-253,368-369`).** `apps/web/src/lib/summary-reply.ts:8-9` takes zero arguments and calls `reply("reply")`. Repeating identical buttons inline beside each row clutters the text and implies per-item targeting that doesn’t exist.
- **Inconsistent source-link rule and two codebase misses.** Fable’s rule hides the source link on the newest message, yet `fable/mockups.html:369` keeps `Sofía · Yesterday →` even though Sofía is the newest message right underneath (`374`). Also:
  - Fable says *"I found no length gate in the code; this one is new"* (`fable/proposal.md:74`). `packages/backend/src/summaries.ts:17,374` **already enforces `const MIN_WORDS = 60`** (plan 269).
  - Fable cites `packages/client/src/onboarding-sample.ts` (`fable/proposal.md:88`) as drawing through `SummaryCardView`. That file is the mobile intro sample (`items: []`); desktop’s `SummaryCardView` sample is `packages/client/src/first-run-pro-sample.ts:117-128` (rendered in `first-run-pro-examples.tsx:132`), which includes a `decision` row.
- **Phone & `summaryLine` date loss.** Stripping dates out of `summary` whenever a `date` row exists silently starves `apps/mobile/src/ui/reader-ai.tsx:143` and `packages/backend/src/today.ts:1075` (`summaryLine`), both of which read `summary.summary` alone.

---

### Astra (`astra/proposal.md` + `astra/mockups.html`)

**What’s strongest — steal it:**
- **One quiet `↩ Reply` button below the list.** Matches `apps/web/src/lib/summary-reply.ts:8-9` (`replyFromItem()` just runs `reply("reply")`), removes mid-sentence collision, and aligns cleanly on the shared left rail.
- **Semantic hanging bullets only at ≥ 2 items.** One item sits flush with the lead (no silly 1-bullet list); ≥ 2 items get small muted hanging markers (`inset-inline-start: -12px` in `AI_INSET`) so every word, wrap, title, and `Reply` shares one vertical edge.
- **Zero wire-shape churn + preserving `validate()` ceilings (`800/400/200`) and factual-only repair.** Respects how `summarize.ts:434-467` actually works on `gpt-6-luna` at `effort: "low"`.
- **Fixing the `dueWords` bug (`thread-summary.tsx:40`).** `(?<!\d)${at.getDate()}(?!\d)` falsely suppresses `due` `"2026-12-17"` on `"Pay $17"`. Requiring day + month is a real bug fix.
- **Protecting `action`/`question` rows from `repeats(said, i.text)` in `summarize.ts:442`.** Today, if the model accidentally mentions an ask in `summary`, `validate` silently drops the item from storage, which can flip `summaryAsksNothing` (`packages/store/src/today.ts:164`) and hide a thread from Needs you.
- **Refusing to deduplicate `date` rows against What matters.** Correctly points out that What matters lacks end time, timezone, and multi-event identity.

**What’s wrong or risky:**
- **The "verbatim subject date exception" (`astra/proposal.md:34`) is brittle over-engineering.** Asking `gpt-6-luna` to switch between two date formats — copying Google Calendar’s raw `"Dec 17, 2026 3pm - 3:30pm (CST)"` verbatim when `<subject>` has a full span so the card can string-match and hide it, and writing `"Dec 17, 3–3:30 PM CST"` everywhere else — will break routinely in Spanish (`Write in Spanish` vs English subject), on Outlook/Apple/Calendly subject formats, and whenever Luna normalizes spacing or capitalization. Worse, every miss renders an *uglier* raw string on screen and in Copy.
- **No Phase 1 (card-only) ship path.** Because Astra ties date suppression to prompt 12’s verbatim trick, stored v11 cards keep their huge `Date ·` rows until re-summarized.
- **Failed to fix visual weight on passive rows.** In `astra/mockups.html:56,97`, `.line .words { font-weight: 500 }` still renders `"Waiting on Jon for the revised proof."` in `font-medium`, giving passive waiting/date rows the same visual weight as your own asks.
- **Keeping `decision` as a generated kind in v12 (`astra/proposal.md:39`).** Decisions belong in the 1-sentence lead; leaving `decision` in the prompt keeps producing duplicate rows under the lead.
- **Under-selling the invitation’s body.** On `owner-screenshot.jpg`, Astra’s lead (*"Tristin wants to discuss your marketing goals. You can reschedule."*) drops the actual agenda items and the explicit offer to email questions/topics in advance — the only real news in the email.

---

## 2. Where I changed my mind

1. **Drop `points[]` from the schema — keep one short prose lead + bulleted items (at ≥ 2).** Both Fable and Astra convinced me that adding a `points[]` array beside `summary` is the wrong trade: it forces `gpt-6-luna` to maintain two parallel summaries (one for desktop bullets, one for `summaryLine` and `apps/mobile/src/ui/reader-ai.tsx:143`), risks leaking soft asks out of `items` (breaking `summaryAsksNothing`), fractures causal sentences, and restarts the whole state eval. Keeping a tight 1-sentence lead + clean prefix-free bulleted rows delivers scannability at a fraction of the risk.
2. **Keep `date` in v12 strictly for standalone commitments (don’t retire it completely).** Retiring `decision` from generation still holds, but retiring `date` leaves an already-confirmed appointment or payment with no ask (e.g., key pickup, offsite dates, auto-debit) nowhere to hold a structured `due` day. Narrowing `date` to standalone commitments not already in `<subject>`, `summary`, or an ask solves the clutter without losing real dates.
3. **Adopt Astra’s single `Reply` below the list.** Reading `summary-reply.ts:8-9` settles it: per-row `Reply` buttons all call `reply("reply")` with no arguments. One button below the list is cleaner and honest.
4. **Do NOT match `date` or `question` rows against What matters (`said`).** Astra’s code check on `reader-items.ts` is right: `said` carries no end time or timezone, and bag-of-words matching risks hiding real questions or distinct same-day events.
5. **Adopt Fable’s two-step build order (card-only first, prompt 12 second) and keep `AI_HEADER` (44 px).** Fixing the card first removes the owner’s screenshot pain immediately on stored v11 summaries without touching the prompt; keeping `AI_HEADER` preserves plan 161’s anatomy across Whole, Since, and Closed states.

---

## 3. Converged recommendation (summary card only)

### Prose vs. bullets
- **Lead (`summary` / `since`):** Always **prose** — one plain sentence on where things stand, what changed, or what the subject left out (agenda, cause, decision, amount, scam warning). A second sentence only for ≥ 4-message threads, a disagreement, a multi-step condition, or a scam warning. Never recap the subject; never list the reader’s open asks in the lead.
- **Items list:**
  - **0 visible items:** Stop after the lead (receipts, newsletters, bare confirmations).
  - **1 visible item:** Flush on the lead’s left edge, **no bullet marker**.
  - **≥ 2 visible items:** Semantic `<ul>` with small muted hanging dots (`•`, `inset-inline-start: -12px` inside `AI_INSET`) so lead, items, wrapped lines, header title, and `Reply` share **one vertical left edge**. `space-y-1.5` (~6 px) between rows; no internal hairlines, chips, or boxes.
- **Card chrome:** Keep `AI_HEADER` (`Summary ⌃` trigger left, icon-only `AiCopyButton` right) and plan 279’s in-place `Since <date> | Whole conversation` `ToggleGroup` inside the panel.

### Rows, order, labels & weight
- **Order:** Preserve `newFirst()` (`thread-summary.tsx:131`). Within each group (new / earlier), sort: (1) overdue `action`, (2) `action` & `question`, (3) `date`, (4) `waiting`, (5) legacy v11 `decision`.
- **Weight:** `font-medium` (`500`) **only** on `action` and `question` (what’s yours). `font-normal` (`400`) on `date`, `waiting`, and legacy `decision`.
- **Labels:**
  - `action` / `question` / `date`: **No visible category prefix.** Retire `"To do ·"`, `"{name} asks ·"`, and `"Date ·"` from the screen. Keep `sr-only` kind/asker prefixes for screen readers and keep `summary.kind.*` in `summaryText()` for Copy.
  - `waiting`: Keep muted inline lead-in **`Waiting on `** (`text-muted-foreground font-normal`) so `"Waiting on Dan: signed venue contract"` reads clearly.
  - `overdue`: Move off the left edge to a trailing semantic-destructive tag (**`· Overdue`** or **`· Overdue, Mar 6`**) so every row starts on the same vertical line.
  - Legacy v11 `decision`: Render in regular weight with no loud label (prompt 12 stops generating `decision` items).
- **Source links:** Hidden on single-message threads (`ai-card.ts:72`). On multi-message threads, always show the full named muted link (`Maya, Dec 15 →`, never `short`) so attribution survives removing `"{name} asks ·"`.

### Date format
- **Prompt 12 (`<style>`):** Replace `"Thursday 17 December"` with compact dates matching Terno’s UI:
  - English: `Dec 17`, `Thu, Dec 17`, `Dec 17, 3–3:30 PM CST` (omit current year; keep timezone only when the mail names one and it matters; keep `by`/`on`/`before` as written; never emit `today`/`tomorrow`/`next week` — `FADES` stays active). Target ≤ 32 chars for a single span.
  - Spanish: `17 dic`, `jue 17 dic`, `17 dic, 15:00–15:30 CST` (or `3–3:30 p. m.` as written).
- **App `dueWords()` (`thread-summary.tsx:37`):** Fix the regex to require **day + month** (short/long localized month name or numeric date), never a bare day number (`Pay $17` ≠ `Dec 17`). When `due` is absent from `item.text`, append muted trailing `· by Friday` / `· Dec 18` / `· Overdue, Mar 6` via `calendarDay()`. Do **not** add `until`/`time` fields to `AiSummaryItem`.

### Reply buttons
- Render **at most one** quiet `↩ Reply` ghost button (`variant="ghost" size="sm" -ms-2 px-2`) aligned on the left rail directly below the items list, **only when at least one visible item has `offersReply(item)`**.
- Calendar invitations’ Yes/No/Maybe response is emitted by prompt 12 as `kind: "action"`, `"Answer the invitation"`, `byReply: false` → `offersReply` is `false` → **zero `Reply` buttons**. Ordinary email questions (`"Can you approve the $80 fee?"`) remain `question` → **one `Reply` button**.

### De-duplication (view-only; storage & Copy always stay complete)
- **Against What matters (`said`):** Keep `ASKED = new Set(["action"])` + `repeatsItem(i.text, said)` (`thread-summary.tsx:125,168`). Do **not** match `date` or `question` rows against `said`. (On plain IMAP where Terno’s invitation answer line is shown, passing its text in `said` hides `"Answer the invitation"` automatically; Gmail/Outlook keep it visible.)
- **Against `<subject>` and lead (`text`), for `date` rows:**
  - **Prompt 12:** Drop v10’s *"as a row of its own even when the summary names it"*. Tell the model `<subject>` sits right above the card: never repeat an unchanged single-event date/time from `<subject>` in `summary` or as a `date` row; only emit a `date` row for a standalone commitment not already covered by `<subject>`, `summary`, or an ask row.
  - **Card (view-only, works on both v11 and v12):** Pass `subject={detail.thread.subject}` to `SummaryCardView`. Hide a `date` row in the reader **only if**:
    1. Its `due` calendar day (day + month) **and** every time token in `item.text` (start, end, and zone if present) already appear in the visible `subject` (single-message threads only) **or** in the currently displayed lead (`text`), **and**
    2. It carries no currency amount absent from that text.
    On `owner-screenshot.jpg`, v11’s `Date · Discovery meeting with Tristin Spruill, Thursday 17 December, 3–3:30pm CST` matches `Dec 17` + `3` + `3:30` + `CST` in the subject and disappears immediately — without needing Astra’s two-format prompt trick. On a thread with no date in the subject (or a moved date across multiple messages), the `date` row stays visible.
- **Storage safety (`summarize.ts:442`):** Exempt `action` and `question` (not just `date`) from `repeats(said, i.text)` in `validate()` so a repeated ask is never stripped from storage (protecting `summaryAsksNothing`).

### Length caps
- **Prompt guidance:** Lead ≤ 25 words (1 sentence; ≤ 38 words when a 2nd sentence is justified); `since` ≤ 25 words; each item ≤ 12 words (under 15 max); aim for ≤ 4 items.
- **`validate()` hard ceilings:** Keep `SUMMARY_MAX_CHARS = 800`, `SINCE_MAX_CHARS = 400`, `ITEM_MAX_CHARS = 200`, `SUMMARY_MAX_ITEMS = 6`, `MAX_WAITING = 2`; cap `date` rows at 3 (down from 6). Never spend `validate`’s one repair attempt on length or formatting — keep it strictly for factual guards (`FADES`, unsupported amounts/currencies, floating weekdays).
- **Short-mail floor:** Keep existing `MIN_WORDS = 60` (`packages/backend/src/summaries.ts:17`).

### Build order
1. **Phase 1 — Card-only PR (no prompt bump, no eval, no backend/store/mobile changes):**
   - `thread-summary.tsx`: prefix-free rows (muted `Waiting on ` kept, trailing `Overdue`), weight by kind (`500` asks / `400` rest), 1-item flush vs ≥ 2 hanging bullets, single `↩ Reply` below the list, priority sort within `newFirst`, full named `source` on multi-message threads, `dueWords` day+month fix, view-only `date` row suppression against `subject` (single-message) and displayed lead.
   - `reader.tsx`: pass `subject={detail.thread.subject}` to `<ThreadSummary>`.
   - `packages/i18n/src/locales/{en,es}.ts`: add `summary.row.overdue` (`"Overdue, {date}"` / `"Vencido, {date}"`); keep `summary.kind.*` for a11y/Copy.
   - Tests + gates: unit tests (`dueWords`, `dateCovered`, sorting, single `Reply`, a11y), `summaries.spec.ts`, light/dark screenshots, `pnpm ui:rate` + `pnpm ui:gate` (reader is a rated screen).
2. **Phase 2 — Prompt 12 PR (prompt version bump + corpus eval):**
   - `packages/ai/src/summarize.ts`: bump `SUMMARY_PROMPT_VERSION` `11 → 12`; keep `{ items, summary, since? }` wire shape, `items`-first order, and `COMPACT` prompt untouched; update `FULL`, `CLOSING`, the 3 examples + add a calendar-invitation example (agenda in lead, `"Answer the invitation"` with `byReply: false`, compact dates, subject-awareness, no `decision` rows, narrowed `date` rule); protect `action`/`question` from `repeats()` in `validate()`.
   - No DB migration (JSON body, plan 267); stored v11 cards keep rendering cleanly through Phase 1.
   - Eval before merge: v11 vs v12 on the 516-thread corpus (`score.py` + blind audit + invitation/multi-event/Spanish/scam set). Gate on zero rise in ask-loss (`summaryAsksNothing`), zero factual regressions, and cleaner/shorter cards.
   - Mobile (`apps/mobile/src/ui/reader-ai.tsx`) stays intact with zero breakage because `summary.summary` remains a standalone 1-sentence brief (mobile row support can follow separately).

---

## 4. Round-1 scores (out of 10)

- **Fable — 8.5 / 10:** Best rollout instincts (card-only Phase 1, weight = ownership, `byReply: false` invites, trailing dates), deducted for breaking `AI_HEADER` with a run-in title, unsafe same-day What matters dedup, destructive `validate` truncation/style retries, and missing the shipped `MIN_WORDS = 60` gate.
- **Astra — 8.0 / 10:** Sharpest code discipline (single `Reply` matching `replyFromItem()`, ≥ 2 hanging bullets, `dueWords` `$17` bug catch, protecting asks from `repeats()` and keeping hard ceilings safe), deducted for the brittle verbatim subject-date prompt exception, no Phase 1 ship path, and leaving `Waiting on` rows bold.
- **Neon — 7.0 / 10:** Right diagnosis, agenda-first invite copy, compact dates, and retiring `decision`, deducted for overreaching with a `points[]` schema field (eval/ask-loss risk and mobile divergence), over-retiring `date` completely, keeping per-row `Reply`, and missing the card-only Phase 1 split.

---

## TL;DR

1. **Keep one tight prose lead (≤ 25 words) + hanging bullets only at ≥ 2 items** — drop Neon’s `points[]` schema change, keep `{ items, summary, since? }` and `AI_HEADER` intact.
2. **Fix visual hierarchy immediately:** drop visible `"To do ·"`, `"{name} asks ·"`, `"Date ·"` prefixes, keep muted `"Waiting on "` and trailing `"Overdue"`, bold (`500`) only asks, and replace per-row `Reply` with **one** `↩ Reply` below the list.
3. **Fix dates cleanly:** fix `dueWords` to require day + month, use compact localized dates in prompt 12, and hide `date` rows in the view only when the single-message subject or displayed lead already covers the full day + time (never match against What matters).
4. **Protect asks and safety:** calendar RSVPs become `action` with `byReply: false`, `decision` retires from v12 generation, `date` narrows to standalone commitments, and `validate()` keeps `800/400/200` ceilings with factual-only repair and ask protection.
5. **Ship in two steps:** Phase 1 lands card-only immediately (removes the owner’s `Date ·` row on stored v11 cards with zero eval risk); Phase 2 bumps prompt `11 → 12` behind the corpus eval.
