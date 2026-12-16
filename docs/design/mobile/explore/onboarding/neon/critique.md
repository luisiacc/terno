# Round 2 Critique — Neon

A candid check of all nine Round 1 proposals (including my own) against the owner's request ("keep what works, explain the 43 → only 3 reel and let 'only 3' disappear, show immediately how it helps, don't make it super long") and the brief's rules (hairlines not boxes or frosted callouts, no eyebrow labels, Skip always present, sample marked as sample, honest paid AI with price only on Pro, one always-dark no-scroll Pro page).

---

## Fable

### 1 · The count (`fable/01-the-count.html`)
- **What works:** The single cleanest structural idea across Round 1. Turning the **title's own slot under the reel** into the caption track (`43 unread` → `3 need you` rolling down from 43 → `One tap to answer` → `What matters`) explains the reel with zero extra screens, zero boxes, zero eyebrow labels, and lets "3 need you" disappear naturally into the feature name. The quiet `Sample mail · 43 unread, 3 need you` line preserves the comparison for Reduce Motion.
- **What doesn't:**
  - **Rule gap — Skip vanishes on page 2** (phones 2–6 have no Skip; the brief requires Skip always there).
  - **Rule gap — Pro disclosure arrives too late.** `"What matters comes with Terno Pro."` only appears at 5.6 s (phone 6); anyone who taps Continue earlier never sees it before the Pro wall.
  - **Page 1 doesn't mark its three preview rows as Sample mail.**
  - **Passive only.** Watching 6 seconds without doing anything doesn't give the user the felt "I just handled Maya in one tap" proof.
  - **Minor visual:** The ghost `43` mid-roll on phone 4 crowds the `Sample mail` line right above it.

### 2 · Your turn (`fable/02-your-turn.html`)
- **What works:** Live rows at the end of the reel, Continue active throughout, and real measured time ("Three things done in 24 seconds") — very "Made to measure".
- **What doesn't:**
  - **Too many taps before Add your mail.** Asking the person to clear all three items (Maya reply → Send → Daniel → Lumio) turns a quick micro-aha into a multi-step chore that pushes against "don't make it super long."
  - **Fake Send button on sample mail.** Phone 4 shows the real Send icon and then ticks/strikes Maya's row as if sent, relying on a 12 px footnote (`nothing you do here is sent`). For an email client, mimicking a send before the user has even connected an account risks anxiety rather than trust.
  - **Same rule gaps as Fable 1:** Skip disappears on page 2, and the Pro line doesn't show until all three items are cleared (phone 6).

### 3 · Your numbers (`fable/03-your-numbers.html`)
- **What works:** **The first-sync hairline tally** (phones 3–4: `1,284 unread` / `1,223 sent by machines` / `61 written by people` / `? need you` + `Counted on this iPhone. Nothing was sent anywhere.`) is the sharpest post-sign-in idea in the whole round. It uses a wait the app already has, stays 100% honest about local counting vs. Pro AI, uses pure hairlines, and gives the dark Pro offer (`1,284 unread. Pro finds the few that need you.`) real personal weight.
- **What doesn't:**
  - **Drops page 1 and mutes the reel.** Compressing Terno + a silent 4 s reel onto screen 1 discards the unified-Inbox intro the owner liked and drops the narrated `43 → only 3` explanation completely.
  - **Sign-in arrives too early.** Asking for credentials on screen 2 before the user understands What matters gives up "value before the ask."
  - **Duplicate exit on phone 4** (`Open Inbox` top-right and `Not now` at the bottom do the same thing). On phone 5, the 3-line dark Pro title crowds out all pain lines.

---

## Astra

### 1 · One bill (`astra/01-one-bill.html`)
- **What works:** **Explaining why 7 highlights become 3 rows** (`"Three emails. One bill. Terno groups reminders about the same bill."`) fixes a genuine mystery in the current reel. Astra is also the most disciplined on rules: `Sample mail` and `Skip` appear on every intro screen, `"What matters comes with Terno Pro."` stays visible from 0.0 s, Maya and Daniel appear on page 1 so they feel familiar in the reel, and Astra caught that the sample fixture should actually contain 43 unread messages.
- **What doesn't:**
  - **Pro page drops the sample card**, leaving a large empty void in the middle of the dark offer (phone 6) and losing visual continuity with the three rows. It also puts both `<` Back and `Skip` in the Pro top bar alongside `Continue without Pro` at the bottom.
  - **Inline right-aligned dates on What matters rows** (phones 4–5) squeeze Lumio's and Daniel's sentences into narrow wrapped columns, diverging from the real app's stacked sentence + date-underneath row.
  - **Passive only, no personal count.**

### 2 · Dinner for six (`astra/02-dinner.html`)
- **What works:** **The safest, clearest optional tap in Round 1.** Tapping `"I'll be there"` swaps Maya's Whisper card cleanly into `Sample draft to Maya` **without a fake Send button**, paired with `"You review every draft before sending."` and a quiet `Change answer` link. It proves one-tap drafting while directly calming the fear that AI will send mail behind your back.
- **What doesn't:**
  - **Split hierarchy and vertical jumping.** Putting a huge 86 px `43` / `3` at the top *and* a second H2 (`Who's waiting?` / `Maya's waiting.`) at the bottom divides attention, then replaces the top numeral with left-aligned `What matters` on phone 4 — shifting the rows' vertical position between beats.
  - **Cramped stage (22 px mini-rows)** and `"What matters comes with Terno Pro."` floating directly above the list like a stray eyebrow/label.
  - Same Pro page void and cramped inline row dates as Astra 1.

### 3 · Two views (`astra/03-two-views.html`)
- **What works:** Names a real user fear — **"Did What matters hide or delete the other 40 emails?"** — and reassures them that the Inbox stays intact.
- **What doesn't:**
  - **Spoils the punchline at 0.0 s.** Showing `Inbox · 43 | What matters · 3` in a segmented control from the first frame ruins the 43 → 3 reveal the owner loves.
  - **Too much chrome and double headings** (`Same mail, two views` + heavy pill toggle at top + second H2 at bottom). The "Inbox stays intact" reassurance belongs in one calm sentence, not a segmented control.

---

## Neon (self-critique)

### 1 · The Narrated Arc (`neon/01-narrated-reel.html`)
- **What works:** Faithful Plan 421 dark Pro page (sample card + pains, no scroll), consistent `Sample mail` + `Skip` top bar, and Quadrant mark on AI surfaces.
- **What doesn't:**
  - **Rule slip — pill badge above the reel.** `.stage-pill` (`43 unread · finding what needs you` / `Only 3 need you`) is a floating chip/eyebrow box above the list, going against "hairlines not boxes" and "no eyebrow labels." Leaving `"What matters"` static at the bottom makes the narration feel bolted on rather than central.
  - **Page 3 ("Act in seconds") splits the reel's climax and lengthens the flow.** Moving Maya's Whisper card off page 2 onto a separate feature-tour screen with a second Ask card breaks the reel's ending and adds a slide the owner didn't ask for.
  - **Illustrative price drift** (`$15` / `Save $30` instead of the codebase's `$11.99` / `Save $48.89`).

### 2 · Try It Live (`neon/02-try-what-matters.html`)
- **What works:** Shortest flow before Add your mail (2 intro pages) and keeps the optional 1-tap try directly inside page 2's Whisper card.
- **What doesn't:**
  - **Direct rule violation — frosted glass callout box.** `.kinetic-badge` (`43 unread messages`) is a heavy blurred glass box stamped right over the middle of the rushing rows, blocking the animation the owner loves; phone 3 keeps a floating pill box too.
  - **Contradictory tap state on phone 4.** Tapping `"I'll be there"` strikes Maya's row through as `Replied · Today` *while* also displaying `Sample draft · Ready to send in 1 tap` — unclear whether it was sent or drafted.
  - **Visual clutter on phone 4** (`Sample mail · 2 left`, struck row, `Sample draft`, `Ready to send in 1 tap`, `Reset`, `One down — 2 left`, `Done in one tap` all echo the same tap). Pre-filling `"I'll be there"` in solid dark accent on phone 3 also fights the bottom `Continue` button.

### 3 · Your Own Numbers (`neon/03-your-own-inbox.html`)
- **What works:** Connecting mail before the Pro offer so the dark Pro page leads with the user's real local count (`1,284 unread. Pro finds the few that need you.`), auto-skipping returning Pro subscribers, and using a hairline metric bar instead of a pill box.
- **What doesn't:**
  - **Rule violation — unnecessary question screen.** Page 3 (`"What slips through most?"`) adds a whole screen before sign-in just to reorder three pain lines on Pro. Mail doesn't need a quiz; the brief says "nothing asked that isn't needed."
  - **Skips the counting moment during first sync.** Jumping straight from `Add your mail` to `1,284 unread` on the dark Pro page misses Fable 3's calm hairline tally, which makes that number visible, earned, and provably local.
  - **Phone 7 mixes sample names (`Lumio`, `Maya`, `Daniel`) into the user's own `1,284 unread` inbox.**

---

## Strongest concepts across all nine (what R2 combines)

1. **Title-slot caption track under the reel (Fable 1)** — `43 unread` → `Only 3 need you` (rolling down from 43) → disappears cleanly into `What matters`. Zero boxes, zero frosted overlays, zero eyebrow labels, zero extra screens.
2. **Concrete collapse & Inbox reassurance (Astra 1 & Astra 3)** — Name *why* 7 rows become 3 (`"Three from Lumio, two from Maya, two from Daniel."`) and reassure in one calm line that `"the other 40 stay in your Inbox."` Keep `Sample mail`, `Skip`, and `"What matters comes with Terno Pro."` visible from 0.0 s, and use Maya & Daniel on page 1 for continuity.
3. **One optional, zero-stakes draft tap (Astra 2 + Fable 2 / Neon 2)** — When Maya's Whisper card rises under the 3 rows (without shifting their Y position), tapping `"I'll be there"` or `"I can't make it"` reveals `Sample draft to Maya` in ≤ 100 ms with **no fake Send button**, `"You review every reply before sending."`, and `Change answer`. Continue stays active throughout.
4. **Add mail next, then your own local count during first sync → dark Pro (Fable 3 + Neon 3)** — Because all the teaching and the optional tap happen on just **2 intro pages**, the user earns full understanding before `Add your mail`. During the first-sync wait we already have, a pure-hairline local tally (`1,284 unread` / `1,223 sent by machines` / `61 written by people` / `? need you`) counts on-device with zero AI and an immediate exit to Inbox — feeding straight into Plan 421's single dark Pro page led by **`1,284 unread. Pro finds the few that need you.`** and echoing the exact 3 sample rows (`Lumio`, `Maya`, `Daniel`) marked `Sample mail`.
