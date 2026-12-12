# Plan 421: the phone's Pro offer, led by the problem

> Numbered 416 on the phone branch (its commits say so); renumbered 421 when the branch was rebased onto main, which has its own 416.

- **Builds on:** plans 297 (Pro offered at setup, six pains), 334 (the sidebar box leads with the unread count), 372/385/386 (Pro through the App Store, the setup's Pro step, the sample mail's Pro), 398 (the setup's What matters reel), 419 (Inbox first).

## The request

> this copy for the pro plan needs to be better and i would say the upselling page needs to be way better in general, we need to remind them of the issues they have that this can improve for them, like seeing the 3 emails that matter instead of the 43 unread

Shown three directions (A: the count, then the rest; C: 43 → 3; B: four swiped pages), the owner chose **A, "but there should be no scroll"**. For the numbers: **their own count where it's known**, a sample before there's mail.

## What exists

- **Setup, step 3** (`ui/pro-step.tsx`, route `welcome/pro`, re-exported at `setup/pro`): "Terno Pro", "Pro turns on Terno's AI across your mail.", a card of four benefit lines (`PRO_STEP_BENEFITS`), what Terno AI sends, "Without Pro you still have the whole email client.", then Already have Pro? (to Add your mail), Get Pro · {price} a month (only with StoreKit's price), Continue without Pro, Restore · Terms · Privacy, and the renewal terms. Feature names, no problem; it scrolls on smaller phones.
- **Settings → My Account** (`app/settings/my-account.tsx`): on Free, the Free row scrolls to an inline card (`ProCard`: the six benefit lines, what AI sends, the price block, Get Pro, Restore; `SampleOffer` in the sample mail with "Add your account to get Pro"). A second, different pitch.
- **Pieces to reuse:** `proSampleCast()` (`packages/client/src/first-run-pro-sample.ts`) has What matters' sample rows (Lumio's missed bill, Priya's promise, Sara waiting); `FeedItemStill` (`ui/feed-row.tsx`) draws a real What matters row as a still picture; `appleOfferView`, `useApplePurchase`, `appleAct`, `proStepNext` hold all of the purchase's behaviour; the Inbox's unread is `counts.inboxParts` / the menu's `viewUnread`.

## Design

One offer, two places. `ui/pro-offer.tsx` is the page; `ProStep` (setup) and a new `app/settings/pro.tsx` (pushed from My Account's Free row) render it with what differs passed in: where it goes after a purchase, and whether "Already have Pro?" shows. My Account loses `ProCard`, `AppleOffer` and `SampleOffer`; its Free row opens the page (in the sample mail too, where the page sells nothing and its button is "Add your account to get Pro", as now).

The page, top to bottom (design A):

1. **The count, as the problem.** Large title, two lines:
   - Own mail with 20 or more unread in the Inbox (the sidebar box's threshold, plan 334): "**{count} unread.**" / "Pro finds the few that need you." (second line in secondary ink). We never claim a number of items we haven't found: Free has no AI.
   - Otherwise (setup before any mail, the sample mail, a tidy Inbox): "**43 unread.**" / "**3 need you.**", and the card below says "Sample mail".
2. **The answer, drawn by the real thing.** Three What matters rows from `proSampleCast` (missed bill, a promise of yours, someone waiting), as `FeedItemStill` on the Whisper surface (`aiCard`), hidden from screen readers (the words say it). Under it, in the sample case only, a caption: "Sample mail."
3. **The rest of what hurts, one line each.** Bold pain, plain outcome:
   - "“I’ll send it tomorrow.” Then tomorrow comes." — "Pro keeps every promise, yours and theirs, until it’s done."
   - "24 messages. What’s left for you?" — "A summary on top says it in two lines."
   - "It’s in there somewhere." — "Ask your mail. The answer shows its emails."
4. **The dock**, pinned: Get Pro · {price} a month (StoreKit's price only, as now); one line of renewal terms under it (App Store 3.1.2: title, length, price, auto-renewal, how to cancel; title and price are on the button and above); Continue without Pro (setup) or nothing (settings: Back/close is the way out); Restore Purchases · Terms · Privacy. In setup, "Already have Pro? Add your mail first." stays as a small link (a desktop subscriber needs it).

**No scroll.** The page fits the screen at the default text size on the smallest supported iPhone (SE, 375 × 667 pt). The pain lines are what give: the page measures the space left between the card and the dock and shows as many pains as fit, dropping from the last (so a mini shows two, an SE one, a Pro Max three). Only when even the title, rows and dock don't fit (large accessibility text) does the page scroll; it never cuts words or shrinks text.

**Copy rules** (memories: honest about paid AI, positioning, no eyebrows): no "calm", no mood words; "What matters" not named in the title; no line justifying the price; price only on the button and in the terms; no eyebrow above the title; the client stays "the whole email client" (said in the terms line's neighbour only where it is now: setup's Continue without Pro already says it).

**Motion:** none added. It's a page that appears once (setup) or by choice; the rows are stills.

## Tests

- `pro-offer.test.tsx` (replaces most of `pro-step.test.tsx`'s layout cases; purchase cases stay on `ProStep`): the own count leads at ≥ 20 unread ("43 unread." + "Pro finds the few…", no "Sample mail"); under 20, unknown, and the sample mail show the sample title and "Sample mail"; three rows drawn, hidden from screen readers; pains fit: with the measured room for one, two or three lines, that many show (pure function `painsThatFit(room, heights)` in `lib/pro-offer.ts`, unit-tested); the page scrolls only when the fixed parts overflow.
- `pro-step.test.tsx`: its purchase and hand-off cases stay green against the new page (Get Pro only with a price, closed sheet, failures, Restore, busy can't leave, VoiceOver lines).
- My Account: the Free row pushes `/settings/pro`; no inline card; the sample mail's page sells nothing and offers Add your account.
- `routes.test.ts`'s file check covers `settings/pro.tsx`.
- Simulator: SE (667 pt), 16 and 16 Pro Max sizes, light and dark, screenshots looked at; default and one larger text size.

## Perf

Three still rows and a count already in memory (the menu reads `counts.inboxParts`; the settings page asks once). No new queries on a hot path.

## Out of scope

Android's Play billing (Android isn't sold yet), the desktop's setup step (already pain-led), a personalised "N need you" (would need AI on Free).

## After the owner's look at the mock (2026-12-12)

> ok those designs are too much space for what matter sextion, i think everything meeds to fit in one page, no sliding, just good ui, also lets make that single page always dark mode

- **Compact rows:** the three items are one line each (a 26 pt face, the sentence, when at the end), not the 72 pt What matters rows.
- **Always dark:** `SchemeLock` (theme.ts) draws a subtree in one scheme whatever the system's; the page, its bar's tint, the preview's Close and the status bar are dark in light mode too.
- **One page:** the problem and its answer are centred in what the buttons leave; the pains give way from the last when the room is short.

## Revisions after the Codex review

1. **3.1.2 disclosure:** the terms under Get Pro name Terno Pro, the price, a month, automatic renewal and how to cancel, and wrap; Terms and Privacy stay on the page. The lede names Terno Pro.
2. **What Pro unlocks at every size:** the lede says what Pro does whatever pains fit. "Free has no AI" corrected here: Free has no *Terno* AI (own keys and local models still work); the own-count title never claims how many need you.
3. **AI data disclosure:** a purchase turns Terno AI on (plan 344, `cloud/pro.ts`), so `pro.buy.ai` (what's sent, through a relay that keeps nothing) stays under the terms wherever Get Pro shows.
4. **The count:** `boot.counts.inboxUnread`, the same total the desktop's sidebar box uses (plan 334), not `counts.inboxParts`.
5. **Sample labelled:** "Sample mail" is always on the rows, under the person's own count too; the rows are chosen by item id (Lumio, Priya, Sara); VoiceOver hears the card as one element that starts with "Sample mail".
6. **Overflow:** measured on the real page (the middle's height less the title block's), so wrapped links, an error line or a longer locale take pains away first; the page scrolls only when the fixed parts overflow.
7. **Dynamic Type:** the pains, lede and terms wrap; the rows stay one line (they're an illustration, said in full to VoiceOver).
8. **Focus:** the page's first element is its title, a header.
9. **Settings' offer states:** `offerButtons` (shared with setup) says why there's nothing to buy (closed, confirming, missing product); Restore shows for anyone who isn't in the sample mail, with or without a price. `noStore` and `closed` keep the Free row's one line and open nothing.
10. **Sample mailbox:** no StoreKit read, no plans read, "Add your account to get Pro" switches mailboxes (`useSwitchMailbox`). The sample's informational price is dropped: the price shows only where it can be paid.
11. **The purchase flow:** one `useApplePurchase` per page for its life; Back is held while an action runs; only Pro confirmed is felt and closes the page onto My Account.
12. **Setup's hand-off** is unchanged: `ProStep` keeps `proStepNext`, `proHandedOff` and the preview's routes; only its look moved to `ProOfferPage`.

## As built

- `ui/pro-offer.tsx`: `ProOfferPage` (title, lede, `Matters`, pains, the caller's dock) and the dock's parts (`OfferTerms`, `OfferTextButton`, `OfferLinks`, `OfferLine`). `lib/pro-offer.ts`: `offerTitle`, `OFFER_PAINS`, `painsThatFit`, `offerButtons`.
- `ui/pro-step.tsx` draws the page with setup's buttons; `app/settings/pro.tsx` with Settings'. My Account's inline card (`ProCard`, `AppleOffer`, `SampleOffer`) is gone; its Free row pushes `/settings/pro`.
- Unused keys removed: `mobile.onboarding.pro.lede`, `.without`, `mobile.pro.apple.name`, `.length`, `.terms`.
- Tests: `pro-offer.test.ts` (title, fit, buttons), `pro-step.test.tsx` (the page's words and button order; purchase cases unchanged), `my-account.test.tsx` (the Free row opens the page; sample, own mail, no StoreKit; the own count from 20; Get Pro's outcomes on the page). Mobile units 118 files pass; typecheck and lint clean. `packages/i18n`'s hard-coded-strings scan fails on files this plan doesn't touch (apps/site blog, apps/cloud copy, a dev screen, contract.ts).

## Astra's code review

Each fix has a test that fails without it (checked by reverting each fix alone), except 3 and 11, which are visual.

1. **Plans read in a loop (high):** Settings' page read Terno's plans on every new boot, and the answer publishes one. It reads once, on `reads` (a boolean), as My Account does. Test: two republished boots, one read.
2. **Room counted from what shows (high):** the room came from the middle's height, which held the pains already shown, so a price, terms or a line arriving under the buttons made the page scroll instead of dropping pains. The room is now the screen less the bar, the title block, the measured buttons and the spacing; never the pains. Tests (`pro-offer.test.tsx`, the page laid out by hand): 3 pains, buttons grow → 1 → 0 → back to 3; scrolling only when the content is taller than the screen.
3. **Room kept for no pains:** the 18 pt above the pains only when one shows.
4. **Light status bar under a pushed page:** the bar's style is set only while the page is in front (`useFocusEffect`). Test.
5. **Close spent while busy:** the preview's Close is gone while Get Pro or Restore runs, as Back is. Test.
6. **Pro arriving while open:** Settings' page closes onto My Account once when the plan turns Pro with nothing running; a purchase being confirmed reads "Your purchase went through…" there, never setup's "Add your mail to start Pro" (`offerButtons`' `place`). Tests.
7. **VoiceOver in Settings:** what Get Pro or Restore came to is announced on iOS each time, the same words twice too. Test.
8. **Sample preview read StoreKit and plans:** setup's step asks neither over the sample mail. Test.
9. **"A few need you" claimed what wasn't known:** "Pro finds the few that need you." / "Pro encuentra los que te necesitan."
10. **Tests read the measuring copies:** visible-text checks leave the page's unseen measuring layer out; the layout itself is tested (2).
11. **"Sample mail" contrast:** secondary ink, not the translucent third.

Checks: mobile units 119 files, 612 tests; typecheck and lint clean; worker bundles regenerated. Not run: an iPhone SE simulator (none installed), and the page with a real StoreKit price.
