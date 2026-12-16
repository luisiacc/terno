# Phone onboarding: research and proposals (Fable, Neon, Astra, with Claude moderating)

## The owner's request (verbatim)

> Okay I really like our current onboarding for the phone app. I like it but I think it needs a bit more. I really like the step on the animation we have for "What Matters." I think we can explain it a bit better so they know what's going on.
>
> We can have something that says "43 unread messages" and then we have the cool animation: only 3 of them show. We say "Okay only 3" then the "only 3" disappears, something like that. Maybe have more steps in it because I want them to know immediately when they go through the onboarding: how it helps them and how much having that section helps. It's pretty cool.
>
> I want you to get Fable, Neon, and Astra to talk to each other and to yourself and come up with how to improve the onboarding. Let's look at what successful onboardings in phone apps look like. I don't want it to be super long but let's look for what is successful and people have really liked and let's copy their concepts.
>
> show me proposals

So: **keep what they like** (the intro, and above all the What matters reel), **explain the reel** (the count, then "only 3", in words that come and go with the picture), add **a few beats** that make the benefit obvious, and **borrow proven concepts** from onboardings people loved. Not long.

## What's there today (read the code, don't guess)

The flow (plans 386, 398, 400, 421): `apps/mobile/src/ui/onboarding.tsx` (`IntroPager`, `AddYourMail`), `ui/matters-reel.tsx` + `lib/matters-reel.ts` (the reel and its timeline), `ui/pro-step.tsx` + `ui/pro-offer.tsx` (Terno Pro), `ui/onboarding-stack.tsx`, `app/welcome/*`. The sample: `packages/client/src/onboarding-sample.ts`. Copy: `packages/i18n/src/locales/en.ts` (`mobile.onboarding.*`, `mobile.pro.offer.*`, `firstRun.pro.sample.*`). Plans: `docs/plans/386-phone-onboarding.md`, `398-what-matters-reel.md`, `421-phone-pro-offer.md`, and the first sync `docs/design/mobile/screens/19-first-sync.html`.

1. **Page 1 · Terno.** Three still Inbox rows at the top; under them the mark, "Terno", "Every account in one Inbox, and your mail stays on your devices." Skip (top right), page dots, Continue.
2. **Page 2 · What matters.** The reel (≈5 s, one clock): forty compact Inbox rows rush up and brake; seven light one by one (accent wash + bar, ticks, light haptics) while the rest dim; the rest fall away; the seven gather into three stacks; each resolves into a real What matters row (Lumio Energy · pay €184.20 · *Was due yesterday*; Maya · dinner Friday 7:30 · *Today*; Daniel · launch date, the 14th or the 21st · *since Dec 9*); Maya's AI card rises under them (summary + two answer pills "I'll be there" / "I can't make it"). Under the picture: "What matters" (large title), "What you owe people, and what they owe you, found in your mail and kept until it's done.", "What matters comes with Terno Pro." **Nothing on screen says what the picture is doing while it does it**, which is what the owner wants fixed.
3. **Terno Pro** (only where the App Store offers it): one page, always dark, never scrolls: "43 unread. 3 need you." (or the person's own count), the lede, three pains with their fix, Get Pro / Continue without Pro / Already have Pro? / Restore · Terms · Privacy.
4. **Add your mail**: Google, Microsoft, iCloud/other, or Sample mail. Then the first sync, then Mail opens on the unified Inbox.

Reduce Motion or VoiceOver: the reel shows its end, still and silent. Sounds mix with music and respect the silent switch.

## Rules (decided by the owner; don't propose against them)

- **Short.** No more than about 5 screens before Add your mail, Skip always there, nothing asked that isn't needed. Every beat earns its place.
- **Honest about paid AI.** What matters is Terno Pro: say so plainly where it's shown, never imply it's free. The price appears only on the Pro step. No "Written with AI" labels.
- **Sample mail is marked as sample** wherever the person might take it for their own.
- The Pro page stays one page, always dark, no scroll (plan 421). It may be reworded or reordered, not turned into slides.
- Premium, calm, minimal, Apple-like: hairlines not boxes, quiet controls, SF, no eyebrow labels above titles, no confetti, no mascots, no gamification streaks. The brand is "Made to measure": care shown through real numbers.
- The AI mark is **Quadrant** (in `template.html`), never a sparkle, wand or stars. AI text on the Whisper card (tint in light, faint accent wash in dark, no edge).
- Motion: the reel is the one long animation (it may grow or be re-cut); controls and transitions stay ≤ 100 ms. Everything has a still, silent version for Reduce Motion and is understandable with VoiceOver (say how).
- Privacy: mail stays on the device except to the user's mail servers and the AI they chose; nothing is sent during onboarding that isn't the sign-in.
- en and es: Spanish runs ~25 % longer; copy must still fit.
- Proposals must be **different ideas, told apart from across the room** (different structure, story, or where the "aha" happens), never tone or size tweaks of one layout.

## Shared data (so screens compare)

- The sample count: **43 unread → 3 need you.** The three: Lumio Energy (€184.20, was due yesterday), Maya (dinner Friday 7:30, today), Daniel (launch date, the 14th or the 21st, since Dec 9). Maya's card: "Maya found a place by the river for Friday at 7:30 and is booking a table for six." with pills "I'll be there" · "I can't make it".
- The person's own numbers, if a proposal uses them after sign-in: say 1,284 unread → 5 need you.
- English UI. iPhone proportions (the kit's `.phone`, 393×852).

## Round 1 (each of you, alone)

1. **Research** what makes phone onboardings succeed and which ones people loved (praised in reviews, design writing, teardowns, conversion studies): e.g. Duolingo, Headspace, Calm, Superhuman, Hey, Spark, Things, Arc Search, Revolut, Monzo, Cash App, BeReal, Airbnb, Blinkist, Cal AI, Flighty, Linear, Notion, Apple's own Setup and "What's New" sheets, anything better you find. Use the web if you have it; if you don't, say so and use what you know. Write `<you>/research.md`: at most 10 concepts, each named, with which apps do it, why it works (evidence if you have any), and how it would translate to Terno. Keep it under a page and a half.
2. **Draw 3 proposals**, each a different idea for the whole intro (not only page 2), each built on named concepts from your research. Each is one HTML file `<you>/NN-short-name.html`, made from `template.html` (copy it; keep its frame block): a `.flow` of **3 to 7 phones**, one per beat (for the reel, a phone per key moment, with timings in the caption), plus the header saying the idea, the concepts it borrows (and from whom), and the flow. Use the kit (`docs/design/mobile/kit.css`, `kit.js`: icons `<i data-i="name">`, status bar `data-status`; `docs/design/mobile/screens/` for how rows, feed rows, the AI card and the Pro offer are drawn).
3. **Render and look**, light and dark: `node docs/design/mobile/explore/onboarding/render.mjs <you>` → `<you>/shots/`. Open the PNGs and fix what's off (alignment, overflow, contrast, cramped words) before you finish.

## Round 2 (after you've seen the others)

You'll be pointed at the other two designers' research and proposals. Write `<you>/critique.md`: for each of their proposals, what works and what doesn't against the rules and the request (be concrete and honest, a few lines each); which concepts across all nine are strongest. Then draw **one revised proposal** `<you>/R2-short-name.html` that takes the best of everyone (name whose idea each part comes from), render it, and look at it.

## Ground rules

- Don't change any app code, any other folder, or git (no commits). Work only in your folder (`docs/design/mobile/explore/onboarding/<you>/`).
- Your report (your last message): for each proposal, the name, the idea in one sentence, the borrowed concepts, the beats, why it's better than today, its risk, and the two PNG paths. Then which one you'd build and why, in two sentences.
