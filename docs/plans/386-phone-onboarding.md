# Plan 386: the phone's onboarding

## Request (verbatim, 2026-12-11)

> also get a combination of subagents to work on the onboarding screens, shouldn't be too many, also we need an easy way of adding accounts in settings it can be the first thing that shows.

> lets also make suure everything is set up to add a smtp,outlook,or google account

Plan 385 §3 puts Add account first in Settings. This plan gives Add account its look, which it shares with onboarding.

## How it was designed

Two designers worked in parallel without seeing each other's work: Neon (Gemini 4) and Claude (Opus 5.5). Both read the code. This plan combines them:
- Claude's two intro pages: what Terno is, then What matters.
- Neon's Pro step before the account. It follows the desktop's setup, where the owner chose on 2026-11-28 to offer Pro before the first account (plan 297).
- Both designs agreed on the rest:
  - real UI pieces, never illustrations;
  - Skip goes to the account step;
  - sample mail sits on the account step;
  - notifications are never asked during onboarding (plan 381's NotifyAsk keeps its moment).

## What exists

- **`apps/mobile/src/app/welcome.tsx`** shows:
  - the "t" mark;
  - "Terno";
  - a one-line lede;
  - Continue with Google and Continue with Microsoft;
  - Look around with sample mail.

  It is the `Stack.Protected guard={welcome}` slot in `_layout.tsx`.
- **`settings/add-account.tsx`** repeats the two buttons on Settings' ground.
- **`ProviderButton`** is the Social Button port.
- **The App Store purchase flow** (`createApplePurchase`, `appleOffered`) lives inside `my-account.tsx`'s `AppleOffer`.
- **The desktop's first-run sample cast** is in `apps/web/src/components/first-run-sample.ts`.

## Design

```
First launch, no account
 ┌──── paged (swipe or Continue) ────┐
 │ 1 Terno            2 What matters │ ── Skip ──────────────┐
 └───────────────────────────────────┘                        │
   Continue on page 2 ─► 3 Terno Pro (only when appleOffered) │
                          Get Pro / Continue without Pro      │
                                  ▼                           ▼
                          4 Add your mail ◄────────────────────
                            ├─ Continue with Google / Microsoft
                            ├─ Other mail (only when the engine can: plan 387)
                            └─ Look around with sample mail
```

### Page 1: Terno

- **Preview:**
  - Three real Inbox rows, inert, from two accounts with their diamonds; two unread, one read.
  - The rows run edge to edge with the list's hairlines.
  - It shows two rows on a small phone or with large text. At accessibility sizes the page scrolls.
- **Mark:** the "t" mark at 56 pt, under the preview.
- **Title:** Terno.
- **Lede:**
  - en: "Every account in one Inbox, and your mail stays on your devices."
  - es: "Todas tus cuentas en una sola bandeja de entrada, y tu correo se queda en tus dispositivos."
- **Bottom bar,** shared by both pages:
  - two page dots, one adjustable element ("Page 1 of 2");
  - a filled 52 pt accent capsule, **Continue** (Continuar).
- **Skip** (Omitir) at the top right, on page 1 only. It goes to step 4.

### Page 2: What matters

- **Preview:** three real What matters rows (face, one sentence, when), plus one Whisper `AiCard` with a two-line summary and two reply pills. The cast is the desktop's Pro step sample (plan 297).
- **Title:** What matters (Lo importante).
- **Lede:**
  - en: "What you owe people, and what they owe you, found in your mail and kept until it's done."
  - es: "Lo que debes a otros y lo que te deben a ti, sacado de tu correo y guardado hasta que esté hecho."
- **Footnote:** "What matters comes with Terno Pro." (es: "Lo importante viene con Terno Pro."). It gives no price, and it is the only Pro line before step 3.
- **Continue** goes to step 3 when `appleOffered`, otherwise to step 4.

### Step 3: Terno Pro (pushed; only when `appleOffered`, which means iOS with StoreKit, the catalog offering it, and not the sample mail)

- **Title:** Terno Pro.
- **Lede:** "Pro turns on Terno's AI across your mail."
- **Four rows** in a quiet card, using the six-benefit list from `PRO_BENEFITS` (plan 385 moves it to `@terno/client/pro`):
  - What matters;
  - Summaries and replies;
  - Follow-ups;
  - Ask your mail.
- **Footnote:** "Without Pro you still have the whole email client."
- **Dock at the bottom:**
  - **Get Pro · {price} a month**, with the price from StoreKit;
  - **Continue without Pro** (no guilt);
  - Restore Purchases · Terms · Privacy;
  - `mobile.pro.apple.terms`.
- **The purchase flow** is the same one as My Account. `AppleOffer`'s flow moves out of `my-account.tsx` into a hook in `apps/mobile/src/lib/`, so both screens drive one flow. The purchase binds to the install claim and activates when the account connects (plan 372).
- **Outcomes:**
  - bought, pending or later: its snack, then step 4;
  - cancelled: stay on step 3, saying nothing;
  - other errors: a line under the buttons.

### Step 4: Add your mail (pushed)

- **Mark:** the "t" mark at 84 pt.
- **Title:** Add your mail (Añade tu correo).
- **Lede:**
  - en: "Choose where your email is. You can add more accounts later in Settings."
  - es: "Elige dónde está tu correo. Puedes añadir más cuentas luego en Ajustes."
- **`ConnectChoices`,** one component that Settings → Add account also uses:
  - Continue with Google;
  - Continue with Microsoft;
  - **iCloud and other mail** (Android: **Other mail**). It is shown only when the host can (`capabilities.imap`), so it stays hidden until plan 387. It opens the form plan 387 builds.
  - an error region.
- **Under the choices:**
  - Look around with sample mail;
  - "Your mail stays on your devices."
- **Connected:** a success haptic, `landOnMail()`, and the snack.
- **Back** returns to the previous step, or to the pages.

### Seen once

- `Documents/onboarding.json` records `introSeen`, following `host/notify-record.ts`.
- These open on step 4 directly:
  - a relaunch with no account after the intro was seen;
  - leaving the sample mail ("Add your own account");
  - removing the last account.

### Settings → Add account

- The page is the same `ConnectChoices` on Settings' ground, with the lede "Choose where your email is." over it.
- A connected account goes back to Accounts with `account.connected`.
- The sample mail still redirects, as now.

### Motion and haptics

- **The pager:** a horizontal `ScrollView` with `pagingEnabled`. Continue calls `scrollTo`.
- **Steps:** native stack pushes.
- **With Reduce Motion:**
  - page changes have no animation;
  - pushes use `animation: "fade"`.
- **Previews:** static, and hidden from screen readers. The lede carries the meaning.
- **One haptic,** a success notification when an account connects or Pro is bought. It needs `expo-haptics`, which is first party and matched to the Expo SDK.

### Refactor this needs

The previews must be the real rows, not lookalikes:
- `ThreadRow` and `FeedItem` split into props-only views (`ThreadRowView`, `FeedItemView`) and the live containers that read router, client and boot.
- The live rows keep their behaviour and render counts.
- The sample cast moves from `apps/web/src/components/first-run-sample.ts` into `@terno/client`, where the desktop and the phone both read it.

This split is local and mechanical, so it is built here rather than stopped for.

## Components

**New:**
- `OnboardingPager`
- `ConnectChoices`
- `BrandMark` (the "t", by size)
- `PrimaryButton` (the 52 pt filled capsule)
- the Pro step
- `onboarding-record`
- `haptics`

**Reused:**
- `ProviderButton`, `AiCard`, `Avatar`, `Icon`
- `Section`, `Row`, `FieldRow`
- `ripple` and `showsPressed`
- `snack`, `useReduceMotion`, `type`, `usePalette`, `metrics`
- `connectAccount`, `useSwitchMailbox`, `landOnMail`
- `NotifyAsk`, unchanged

## Tests

- **Units:**
  - the route choice (`introSeen`; `appleOffered` → step 3 or not; leaving the sample mail opens step 4);
  - `ConnectChoices` hides Other mail without `capabilities.imap`;
  - the record's read and write and its fallback;
  - the sample cast's dates are relative to now;
  - the pure split views render the same as the containers did (snapshot of props → text).
- **On the simulator:** every step in light and dark, small and large text, with Reduce Motion on and off.

## Performance and resources

- The previews are static rows over a few sample objects.
- Nothing runs once onboarding is done; the record is read once at launch.

## Out of scope

- Notifications in onboarding.
- An Android pass with Play Billing.
- The IMAP form itself (plan 387).

## Revisions after Astra's review of the plan

All twelve points are taken.

1. **A purchase before any account works:** it leaves a paid claim, and Pro starts when the first account connects. The step says "Purchase received. Add your mail to start Pro." and not "Pro is on". Tested: buy, quit, then connect.
2. **Returning subscribers:** "Already have Pro? Add your mail first." sits before Get Pro and goes to step 4. Restore can't recover a web subscription, and a fresh install has no session to check against.
3. **The Pro step stays mounted until its action ends.** Eligibility decides only whether the step is entered. The result is handled once. After a purchase, step 4 replaces the Pro step, so Back can't reopen Get Pro.
4. **Get Pro shows only with a price.** It uses My Account's catalog read and plan 385's offer-state selector. Restore and Continue are always there, and `pro.buy.ai` says what leaves the device.
5. **Every step stays inside the protected `welcome` slot** (a nested stack under it).
   - `ConnectChoices` is shared.
   - `landOnMail()` stays in the success handler even if the step has unmounted.
   - Tests cover both arrival orders: the accounts event first, and the sign-in result first.
6. **`introSeen`** is written on Skip or on finishing page 2.
   - Direct entry starts with step 4 as the root. That covers leaving the sample mail, removing the last account, an install that already has accounts or sample mail, and a missing record with a known reason.
   - A refused sample switch is tested, because `useSwitchMailbox` dismisses before it knows the result.
7. **Settings' Add account returns to its caller** (Settings or Accounts). It keeps the focus check, so a late sign-in never pops a page opened meanwhile.
8. **`ConnectChoices` shows what this build can connect:**
   - Android's Google sign-in and an unset Microsoft signature hash count as unavailable.
   - A provider that can't connect is shown with a one-line reason, or left out.
   - Sample mail is always reachable.
   - There is a unit test of the choice per platform and config.
9. **One busy state covers the choices and sample mail,** so sample mail is never switched to while a sign-in finishes.
10. **Page 1** uses the real Inbox row's look: unread dots and avatars, no diamonds. The visual content is taken from inside the live row wrappers, with no swipe, menu or router.
11. **Page 2** uses a phone fixture: feed rows and a summary with two answer pills and an empty body. It is extracted into `@terno/client` from `first-run-pro-sample.ts`'s data only, without its web imports.
12. **With Reduce Motion,** pushes use `animation: "none"`, as the Mail stack already does.

## Built

On `t3/phone-onboarding-flow`, everything above except step 3 (the Terno Pro step), which waits on plan 385's offer-state selector and `PRO_BENEFITS` move.

- **The Pro step's seam.** `lib/onboarding.ts`'s `afterIntro({ offerPro })` chooses page 2's Continue: `"pro"` or `"addMail"`. The pager passes `PRO_STEP_BUILT` (false), so Continue goes to Add your mail. The Pro step brings its route (`app/welcome/pro.tsx`), sets `offerPro` to `PRO_STEP_BUILT && appleOffered`, and adds its branch beside `ADD_MAIL` in `ui/onboarding.tsx`.
- **Routes.** `app/welcome.tsx` became `app/welcome/` (a stack inside the root's protected slot): `index` is the pager, or Add your mail itself as the root when `onboardingStart` says so; `add-mail` is Add your mail pushed, with the system's Back on a bare bar. With Reduce Motion, pushes and the root's Welcome swap use `animation: "none"`, and Continue changes the page with `scrollTo({ animated: false })`.
- **Seen once.** `host/onboarding-record.ts` keeps `{ introSeen }` in `Documents/onboarding.json` (as `notify-record.ts`); it's written on Skip and on page 2's Continue. `onboardingStart` opens on Add your mail when the intro was seen, when this launch already showed mail (the root notes it while the tabs show: leaving the sample mail, removing the last account), or when the install kept a sample mailbox from before the record (`Documents/demo/terno.db`).
- **`ConnectChoices`** (`ui/connect-choices.tsx`), on Add your mail and Settings → Add account. `connectChoice` gives the providers a build can sign in with: Google on iOS with its client (not Android yet), Microsoft with its client (on Android only with the signature hash); one left out is not shown. With none, one line says so (`mobile.connect.none`, new copy). Other mail shows only with `capabilities.imap` and an `onOther` handler, so it stays hidden until plan 387 passes its form. `connectFlow` holds the one busy state over sign-ins and sample mail and hands a connected account on even after the page has gone. Connected: the success haptic, the snack, then Welcome's `landOnMail()` or Settings' focus-checked `router.back()` (back to Settings or Accounts, whichever opened it).
- **The refused sample switch.** `useSwitchMailbox({ dismiss: false })` for Welcome's steps: dismissing before the answer dropped a refused switch back on page 1.
- **The rows' split.** `ThreadRowView` and `FeedItemView` draw a row from props alone; their words come from `ui/row-text.ts` (`threadRowText`, `feedRowText`), which the live rows use too. `ThreadRowStill` and `FeedItemStill` put them on `RowStill` (the row's ground and hairline, hidden from screen readers) with the live rows' own padding styles, unchanged. The live rows keep their memo, swipes, menus and labels. `AiCardView` takes `still` (the summary without its fade).
- **Fixtures in `@terno/client`.** `first-run-sample.ts` moved as is (the desktop imports it from there). The What matters cast, items, feed rows and Halden summary moved from the desktop's `first-run-pro-sample.ts` into `first-run-pro-sample.ts` (data only, no web imports); the desktop's `proSample` builds its people, reply, follow-ups and Ask on it. `onboarding-sample.ts` gives the pages three Inbox rows (two unread, one read), three feed rows (missed, today, waiting) and Maya's card: a short summary and a reply with two answer pills and no body (new copy: `firstRun.pro.sample.maya.summary`, `.yes`, `.no`).
- **`expo-haptics` ~58.0.8** (Expo 58's bundled version): a new native module, so the next phone build needs a prebuild.
- **Tests:** `lib/onboarding.test.ts` (the record's parsing, where Welcome opens, `afterIntro`, `connectChoice` per system and config, the busy state, the refused sample switch, landing in both arrival orders), `host/onboarding-record.test.ts` (read, write, fallback, the kept sample mailbox), `ui/row-text.test.ts` (the views' words equal the live rows' formulas), `packages/client/src/onboarding-sample.test.ts` (dates relative to now, the pages' casts, Spanish). Typecheck: mobile (app and scripts), client (src and tests), web. Lint clean. `scan.test.ts` fails on strings in `apps/cloud/src/copy.ts`, `dev/vectors.tsx` and `apps/site`, none of them this plan's.
- **Not done here:** the simulator pass (every step in light and dark, small and large text, Reduce Motion on and off), and the Codex code review.

## Astra's code review

1. **Back could bypass a sign-in still setting up.** The choices' busy state lived with the page, so Back and Add your mail again made an idle flow that could start another sign-in or open the sample mail. `connectFlowOf(client, …)` keeps one flow per mailbox client (a `WeakMap`), so a reopened page shows the sign-in running. An outcome goes to the latest page's handlers (`flow.handle`). Tested: Back and re-entry with the first request held open.
2. **The sample mail could be tapped between a sign-in's answer and Mail opening.** `landOnMail()` now returns a promise that settles once the root has landed (Welcome gone), and the flow stays busy until the `connected` handler settles. The result-first test now tries the sample mail before the accounts' event.
3. **An upgraded install forgot that it had shown mail.** The record gains `mailShown`, noted by the root once the tabs show (`onboardingRecord.note`, read once a launch, written only when it changes). It replaces the launch-only `thisLaunch`, so removing the last account and relaunching opens on Add your mail. Tested with a cold launch (a fresh module over the same disk).
4. **Continue cut the pager's slide short.** The horizontal scroll view no longer takes `contentOffset` from `page`, so `scrollTo` (`animated: false` with Reduce Motion) is the only thing that moves it; `page` still drives the dots and VoiceOver. Tested by rendering the pager by hand: no offset on the render after Continue.
5. **`threadRowText` ran twice per conversation row.** `ThreadRow` works the words out once and passes them to `ThreadRowView` (`text`), as the feed row does; `ThreadRowStill` works them out for the preview. Tested: one call per row render.

## Built: step 3 (the Terno Pro step)

On `t3/mobile-pro-onboarding`, 2026-12-11, in three commits: the purchase flow's move (`refactor(mobile)`), the step (`feat(mobile)`) and the backend's buy-then-connect test (`test(backend)`). It covers the step as designed and Astra's review points 1–4 and 12.

- **One purchase flow.** My Account's `useAppleFlow` became `lib/use-apple-purchase.ts`'s `useApplePurchase(active)`, used by both screens. `lib/apple-purchase.ts` is its framework-free half:
  - `appleAct(flow, action)` runs Get Pro or Restore and gives back what it came to, once, read from the flow's own state. A flow disposed while it ran still answers, which happens when the plan stops offering Pro mid-purchase. A tap while one runs gets null and starts nothing.
  - `APPLE_OUTCOME_LINE` moved here from My Account.
  - My Account says its results through `appleAct` too, with the same words. One difference: "Pro is on." now shows even when the plan turned to Pro (and took the offer away) before the purchase answered. Before, that disposed flow published nothing.
- **Where page 2's Continue goes.** `PRO_STEP_BUILT` is true. `offersPro(plan, { storeKit })` is `PRO_STEP_BUILT && appleOffered(plan, { demo: false, storeKit })`. It's read once, when Continue is pressed. With it, Continue pushes `/welcome/pro`; otherwise it pushes Add your mail, as before.
- **The step** (`ui/pro-step.tsx`, route `app/welcome/pro.tsx`, on the same bare bar with the system's Back as Add your mail) shows:
  - Terno Pro and its lede;
  - four of `PRO_BENEFITS`' lines in a quiet card;
  - `pro.buy.ai`, then "Without Pro you still have the whole email client.";
  - in the dock, in order:
    - "Already have Pro? Add your mail first.";
    - Get Pro · {price} a month;
    - Continue without Pro;
    - the line for a result;
    - Restore Purchases · Terms · Privacy (VoiceOver reads the full names);
    - `mobile.pro.apple.terms` with the price.

  It reads Terno's plans as it opens, as My Account does. Get Pro shows only with StoreKit's price while `appleOfferView` says `sell`. Before the price there's a spinner. Without the product there's the missing line, and with a closed catalog the closed line. A paid purchase already waiting (`confirming`) shows "Purchase received. Add your mail to start Pro." and no Get Pro.
- **Outcomes** (`proStepNext`):
  - Bought (`pro`), or bought with Terno's word still to come (`later`): the success haptic, then a snack: "Purchase received. Add your mail to start Pro." or its `later` line. Then `router.replace` to Add your mail, so Back goes to the pages and never to Get Pro.
  - Waiting for approval (`pending`): its line ("Add your mail, and Pro starts once the purchase is approved") and the same replace, with no haptic.
  - A closed sheet: nothing at all.
  - Another account's, ended, nothing to restore, refused, or a failure: one line under the buttons. A failure, another account's and refused are in the danger color, as on My Account.
  - Restore takes the same path: a subscription it finds goes on as a purchase.
- **Mounted until the action ends.** The step's own content is drawn from the purchase's state and doesn't follow eligibility. A purchase already running keeps its button even when the plan stops offering Pro, which happens as soon as the server pays the claim. While Get Pro or Restore runs, the step can't be left: `usePreventRemove`, with no back gesture or Back button, and Already have Pro?, Continue and Restore disabled.
- **Reduce Motion.** Welcome's stack already pushes and replaces with `animation: "none"`, and the new screen is inside it.
- **Copy** (en and es): `mobile.onboarding.pro.*` gives the lede, without, already, skip, terms, privacy, received, pending and later.

### Deviations

- **Four rows.** The rows are `PRO_BENEFITS` 1, 3, 5 and 6: What matters, Summaries, Follow-ups and Ask your mail, each with its own line. The design's "Summaries and replies" would have needed a new line, and the brief asked for the list's own. Reply ready stays on My Account.
- **Pending replaces the step too.** The design grouped it with bought and later. With a purchase waiting for approval, Get Pro again would only bring the same purchase back.

### Tests

- `apps/mobile/src/lib/apple-purchase.test.ts` (3):
  - `appleAct`'s results;
  - a second tap gets nothing;
  - a flow disposed mid-purchase still delivers its outcome once.
- `apps/mobile/src/lib/onboarding.test.ts`:
  - `offersPro`: built, StoreKit, catalog, stand-in, paid, Pro;
  - `proStepNext` for every outcome.
- `apps/mobile/src/ui/onboarding.test.tsx`: page 2's Continue opens `/welcome/pro` when offered, and Add your mail without StoreKit or with a paid purchase.
- `apps/mobile/src/ui/pro-step.test.tsx` (9, rendered in jsdom). What it shows, and in what order. No Get Pro while the price is read or with no product. Already have Pro? and Continue push Add your mail. Then the outcomes:
  - bought: the replace, "Purchase received", one haptic, never "Pro is on.";
  - pending and later: their lines and the replace;
  - cancelled: silent;
  - a failure and another account's: said under the buttons;
  - Restore: none, then found;
  - the plan stops offering Pro mid-purchase: the button stays, Back is blocked, and the outcome comes once.
- `packages/backend/src/plan.test.ts`, plan 386 §3: bought with no account. The claim is paid and the plan still Free. Then quit, reopen, and connect the first account: Pro starts, bought through Apple, with no code. The whole file passes (70).
- `apps/mobile/src/app/settings/my-account.test.tsx` and `packages/client/src/apple-purchase.test.ts` pass unchanged.
- Typecheck passes for apps/mobile (app and scripts), packages/client (src and tests), packages/backend and packages/i18n. `oxlint --deny-warnings` passes. `pnpm --filter @terno/mobile workers` was run after the locale change. `scan.test.ts` still fails only on `apps/site`, `apps/cloud/src/copy.ts` and `dev/vectors.tsx`.

### Not done here

- The simulator pass: the step in light and dark, small and large text, with Reduce Motion on and off, and a sandbox purchase on TestFlight (the owner's).
- The Codex code review (step 4) and the UI rating.

## Astra's code review of step 3

1. **A returning Gmail subscriber was offered Pro again.** The iPhone connects Gmail with its own iOS client ("Terno iPhone"), but the Pro server accepted only the desktop's Google client as an ID token's audience. Mail connected, Pro's sign-in from that token was refused, and My Account showed Get Pro. `environments.mjs`'s `providerAudiences(target, env)` now gives the deploy both environments' audiences: the desktop's clients from `.env` (staging adds the dev builds'), plus the phone's from `apps/mobile/app.json`'s `extra.oauth` (Google's iOS client and the Entra app; no Android Google client is configured). Tested: `apps/cloud/test/environments.test.ts` (both environments name the phone's clients, dev clients only in staging) and `provider.test.ts` (a terno.app subscriber's token for the iOS client signs in with Pro and gets its entitlement, through the real Worker with production's audiences). `packages/backend/src/plan.test.ts` covers the phone's Gmail connect: the iOS client and Terno's nonce go to Google, the ID token starts Pro, and nothing is offered to buy. **The owner's step:** this takes effect only once the Pro server is redeployed (`pnpm deploy:staging`, then `pnpm deploy:production`). Nothing was deployed here.
2. **Back and Continue brought Get Pro back.** After Ask to Buy (`pending`) or a purchase Terno couldn't confirm yet (`later`), the plan can still read Free. So Back from Add your mail, then page 2's Continue, offered the Pro step again. The onboarding record gains `proHandedOff`, noted by the step whenever it hands a purchase on to Add your mail. With it, `afterIntro` goes to Add your mail whatever the plan reads, on later launches too. Tested: the record's parsing and a cold launch; `afterIntro`; the step notes it for bought, pending and later, never for a closed sheet or a failure; and page 2's Continue after the handoff, for both `pending` and `later`.
3. **A restore Terno couldn't confirm read as a new purchase.** It got the success haptic and "Purchase received…". `proStepNext(result, action)` now takes the action. A `later` from Restore Purchases says `mobile.onboarding.pro.restoreLater` (en: "Your subscription was found. Add your mail, and Pro starts as soon as Terno confirms it."; es as well). The success haptic is only for a confirmed outcome (`pro`, bought or restored), so a purchase's `later` no longer gets it either. Tested in `lib/onboarding.test.ts` and `ui/pro-step.test.tsx`.
4. **VoiceOver didn't hear the line under the buttons.** `accessibilityLiveRegion` is Android's only. On iOS, each finished action's line (a failure, another account's, nothing to restore…) is now announced once with `AccessibilityInfo.announceForAccessibility`, even when its words repeat. The visible text stays. A closed sheet, and a purchase made (its snack announces itself), add nothing. Android keeps its live region with no announcement on top. Tested in `ui/pro-step.test.tsx`.

Each fix's test was checked to fail without it (1 and 2 by reverting the change; 3 and 4 assert lines and announcements the old code never produced). Typecheck passes for apps/mobile (app and scripts), packages/backend, packages/i18n and apps/cloud (src and tests). `oxlint --deny-warnings` passes. `pnpm --filter @terno/mobile workers` was run after the locale change. Unit tests: the mobile onboarding, record, Pro step, apple-purchase, My Account and routes files; packages/client's apple-purchase; packages/backend's `plan.test.ts` (71). The cloud's `provider.test.ts` and `environments.test.ts` pass too.
