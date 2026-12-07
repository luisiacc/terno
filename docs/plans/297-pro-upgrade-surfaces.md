# Plan 297: Where Pro is offered (setup's last step, the sidebar box, My Account)

- **Status:** proposed, critiqued by Codex. Sidebar box and copy decided (Decisions); the setup step's layout waits on a second round of mockups.
- **Builds on:** plan 85 (Free and Pro; decisions 12–14: $15 a month, no trial, Terno AI the only provider under Pro), plan 98 (first-run setup), plan 146 (Dev mode's Pro AI), plan 113 (tips' local "seen" idiom).

## The request

> start working on plan 85 for the pro plan, we're in a worktree here.
>
> for making people upgrade to pro we'll have the laststep of the initial configurator be a screen asking them to upgrade to pro with immediate payment, no trial, i want to see multiple mockups of these screen as is very informant so get fable to consult on it as subagent to come up with things that clearly lay out what it solves for them, the pain points have to be explicitly said and how its solved, then we want also if they don't have pro, an 'upgrade to pro' small box on the sidebar bottom , above the 'rules' row, that is dismissable, then it should also be on settings on a "My Account" view

## What exists

- **Setup** (`first-run.tsx`, plan 98): one dialog, steps `layout → look → account`, the step kept in `localStorage["terno:first-run"]`. The account step's `AddAccountForm` calls `onDone`, which ends the setup.
- **No entitlement.** Plan 50's Worker, Creem checkout and signed tokens aren't built. The only "Pro" in the app is Dev mode's **Pro AI** switch (`settings.devAi`, plan 146), on local builds only, which runs AI on Pro's routing.
- **Sidebar bottom** (`sidebar.tsx`): a stack of pills (`SignInNotice`, `ConnectionPill`, `FirstSyncPill`, `UpdatePill`), then the footer row: Rules and the Settings gear.
- **Settings**: `SETTINGS_TABS` (`settings/tabs.ts`); Accounts ends with `OwnerCard`, "Your Terno account … Used to sign in and for billing."
- **Opening a link**: `open-link.ts` (`ternoDesktop.openExternal` on desktop, a new tab on the web).

## Design

### 1. One answer to "is this Pro?": `Plan` in core

`packages/core/src/plan.ts`:

```ts
export type Plan = { tier: "free" } | { tier: "pro"; renews: boolean; periodEnd: number | null; source: "subscription" | "dev" };
/** Whether this build can sell Pro at all (plan 85 rev. 12: a checkout URL is configured). */
export interface ProOffer { available: boolean; priceMonthly: { amount: number; currency: "USD" } }
```

The backend computes `Plan` in one place (`packages/backend/src/plan.ts`) and serves it in `Bootstrap` and on `plan.changed`. Until plan 50 exists, it is `{ tier: "pro", source: "dev" }` while Dev mode's Pro AI is on and `{ tier: "free" }` otherwise; plan 50's verified token later replaces the body of that one function and nothing else. The renderer reads it through `usePlan()`; no component looks at `devAi` to decide what to offer.

`ProOffer.available` is false in builds with no checkout configured (dev, demo, test, forks: plan 85 rev. 12's `TERNO_PRO_CATALOG`/`TERNO_CLOUD_URL`), and then **no surface below shows**, except My Account's plan line ("Free"). Tests and the rating harness point the build at a fake checkout URL to turn them on. The price comes from the offer, formatted with `Intl.NumberFormat`, never written into a string.

### 2. Checkout

`Get Pro` calls `plan.checkout` (RPC), which returns the checkout URL for the owner's address, and opens it with `openLink`. Until plan 50's Worker creates checkouts, the URL is the configured Creem product link with the owner's email prefilled; the plan stays Free in the app until the Worker's token arrives (plan 50), so after checkout My Account says "Finishing your purchase in the browser…" with **Check again**. That waiting state is the only part that changes when the Worker lands.

### 3. Setup's last step: "pro"

`STEPS` becomes `layout → look → account → pro`, shown only when the offer is available and the plan is Free (otherwise the account step ends the setup as today). The account form's `onDone` moves to `pro` instead of ending. The step's layout is the mockup the owner picks (see the consult and mockups linked in the conversation); whatever it is, it keeps plan 98's frame (left column, step dots, footer), says each pain point and how Pro solves it explicitly, shows the price, has one primary **Get Pro** button and a quiet **Continue with Free**, and says in one line that every AI feature also works on Free with your own key or local model. Esc and Skip setup = Continue with Free. Get Pro opens checkout and ends the setup (the purchase finishes in the browser; the app isn't held on a waiting screen).

A reload on the step resumes it (`terno:first-run = "pro"`); an install that already had the setup done never sees it.

### 4. The sidebar box

`ProOfferCard` (`components/pro-offer-card.tsx`), last in the sidebar's pill stack, so it sits right above Rules. A small card on the sidebar's surface: one line on what Pro does, an **Upgrade to Pro** link button, and BoardUI's close ×. Shown when the offer is available, the plan is Free, the setup isn't open, and it hasn't been dismissed. Dismissing stores `localStorage["terno:pro-offer"] = "dismissed"` (plan 113's idiom, read in every window) and it never comes back; My Account stays the way in. No timers, no re-showing after N days.

### 5. Settings → My Account

A new first tab, `account` ("My Account"), with:

- **Plan**: Free → what Pro adds in three lines, the price, **Get Pro**. Pro → "Pro · renews 12 March" (or "Pro until 12 March" when it won't renew), **Manage subscription** (Creem's portal, once plan 50 gives the link). Dev → "Pro (Dev mode's Pro AI)".
- **Your Terno account**: `OwnerCard` moves here from Accounts, unchanged. Accounts keeps mail accounts only.

Settings search entries follow (`search-index.ts`): "billing, sign in, license, Pro, subscription, upgrade".

### 6. Copy

Every string in `en` and `es` (`pro.*`, `settings.tab.account`). Prices through `Intl.NumberFormat(localeTag(), { style: "currency" })`.

## Tests

- **Unit**: `plan.ts` (dev switch → pro/dev; otherwise free); `ProOfferCard` hidden on Pro, when unavailable, during setup, after dismissal (and in a second window via the storage event); dismiss focuses the next sensible control.
- **E2E** (`first-run.spec.ts`, one `scenario()` with the fake checkout URL): the account step leads to `pro`; Continue with Free ends the setup and the sidebar box shows; Get Pro opens the checkout URL (intercepted) and ends the setup; reload on `pro` resumes it; offer unavailable → the account step ends the setup. Sidebar: dismiss → gone after reload. Settings → My Account: Free shows Get Pro; Dev mode's Pro AI on shows Pro and the box is gone. axe in light and dark.
- **Visual**: the step, the box and My Account, light and dark, looked at.
- **Perf**: nothing new on a hot path; `Plan` rides `Bootstrap`, no request at startup.

## Out of scope

Plan 50's Worker, the signed token, the portal link and webhook reconciliation; hiding provider and key settings under Pro (decision 14); the yearly price.

## Revisions after the Codex review

Codex (read-only, against `0cb395697`) raised 12 points; all are accepted and override the sections above.

1. **Setup survives the account.** `app.tsx` mounts `FirstRun` only while there's no mailbox and no owner, and the backend announces the new account before `onDone` runs, so the dialog would vanish before `pro`. The mount condition becomes "fresh, or the saved step is `pro`", and the account form's success writes `terno:first-run = "pro"` before the account event can unmount anything. A saved `pro` whose offer is no longer eligible reads as `done`.
2. **Pro is entered only from a connected account.** Progress dots and Back/Continue derive from the eligible steps: the account step keeps no Continue, `pro` has no Back (the form is finished; the in-memory draft and its password are cleared at the handoff).
3. **No real checkout until Pro can be delivered.** Selling Pro needs plan 50's verified entitlement and the Terno AI relay (decision 14). Until both exist, the offer is available only where a build says so explicitly (`TERNO_PRO_OFFER`, a loopback fake checkout in tests and the rating harness, a Dev mode switch "Show Pro offers" on local builds), never in release builds. The Free line in the copy says "on your own key or local model" and never promises automatic filing (hosted `jev` only).
4. **No email in the URL.** Checkout is created by the backend from an explicit click and opened as a validated HTTPS billing host (its own allowlist, not `openLink`'s scheme check). No owner address goes to the checkout provider through the URL.
5. **No "Check again".** Without a purchase state there's nothing to check; after Get Pro the app simply stays Free until plan 50's token says otherwise. The waiting state is plan 50's.
6. **The web keeps the click's gesture.** On the web the checkout opens from the click itself (the URL fetched before, or a window opened synchronously then pointed at it); a blocked window leaves the setup open with the error and both choices. Tested in a real browser and with the desktop opener.
7. **One build contract.** `release-env.mjs` gains the offer configuration with plan 85 rev. 12's precedence (release: off until launch; staging: staging; dev, demo, test: off unless pointed at loopback; forks: empty), passed to the desktop backend and the web worker the same way; a bundle scan asserts demo and test builds carry no production billing host. My Account shows "Pro isn't available in this build" when off.
8. **Simulation isn't payment.** `Plan` stays `{ tier: "free" } | { tier: "pro"; renews; periodEnd }`, from a verified token only (none yet: always Free). Dev mode's Pro AI is a separate `simulatedPro` flag on the same `PlanState`; the presentation selector hides offers when either holds. Seeded in `boot.ts`, pushed from the committed settings update, reconciled on reconnect.
9. **Eligibility is one function, checked twice.** `proOfferEligible(state)`: offer available, plan Free, not simulated, not demo, an owner exists (a verified owner whose mailbox was removed stays eligible; it's still who pays). With no owner, My Account says to connect an account first. The checkout RPC re-checks it.
10. **Dismissal is reactive.** A small store over `localStorage["terno:pro-offer"]` that updates the window that dismissed at once, listens to `storage` for the others, and falls back to memory if storage throws. Focus moves to Rules only if it was inside the card. Checked in a short window with every sidebar notice showing, so the nav still scrolls.
11. **My Account is a real tab.** `SettingsTab` gains `account`, `settings-dialog.tsx` renders it, the `accounts.owner` search target moves to it, the owner badge's routes keep working, and the box's action opens `openSettings("account")`. Renewal and expiry dates are formatted, with copy for an unknown date.
12. **Isolated e2e branches.** Continue with Free, Get Pro (checkout intercepted; a failure too) and offer unavailable each get their own fixture; reload-before-choice rides one of them; live dismissal uses two pages in one context. The packaged smoke covers the desktop opener; the sidebar change goes through `pnpm ui:rate` and `ui:gate`.

## Decisions (2026-11-27)

The owner, after the first five mockups:

> 1. i like version 1 and 2 but i'm not convinced on them, i think we can do a better job here, we want to show really good examples for the things in 'what matters', we want to show the 'people' view, ai summaries, replies, tracked follow ups, we need really good examples and show htme in a way that's clear for the user.
> 2. we'll go with B
> 3. it's cancel anytime
> 4. yes we'll build that next

1. **The setup step** shows a strong, faithful example of each of What matters, People, summaries, Reply ready and tracked follow-ups (yours and owed to you), each with its pain said plainly. A second round of mockups is in progress; the step is built once one is picked.
2. **The sidebar box is variant B:** "Who's still waiting on you?", one line on what Pro keeps track of, and **Get Pro · $15 a month** (the price in the action, so nothing surprises).
3. **"Cancel anytime" is true** and stays in the copy under Get Pro and in My Account.
4. **Plan 50's server comes next**, so revision 3's gate opens once checkout and the entitlement are real.

## The setup step, as built (2026-11-27, after round two)

The owner:

> ok i like A, we also need to add the 'ask ai' that's really cool and solve a pain point of searching stuff in the email, we need a good example for it too.
>
> now, the examples need to use our ui and look like our ui, i saw there was some padding lacking on some of the examples cards

**Layout: round two's concept A, with six pains.** A quiet line, "Click one to see it at work.", sits over the rows (the owner: so they read as something to click, not a list). The left column lists six rows, each a pain in bold and its fix under it, as a radio group (arrow keys move, the chosen one is pressed). The right pane shows the chosen feature large: a label, a headline that says the pain, one line, then the feature drawn by **Terno's own components** with sample data, and two or three short notes beside it. It opens on the first row; nothing advances by itself. Under the rows: **Get Pro · $15 a month**, "No trial. You pay today, in your browser. Cancel anytime.", the Free-with-your-own-key line and the privacy line. Footer: **Continue with Free** where Continue sat (Skip setup and Back don't show on this step, rev. 2).

| # | Pain (bold) | Fix | Drawn with |
|---|---|---|---|
| 1 | 41 emails arrived. Which ones need you? | What matters lists only those, most urgent first. | What matters' `Item` and `Heading` |
| 2 | Someone has waited five days for you. | People shows who's waiting, longest first. | People's `PersonRow` and `Heading` |
| 3 | 24 messages to read before you can act. | A summary says where it stands and what's yours. | the summary card |
| 4 | Every reply starts from a blank page. | Reply ready has a draft waiting, in your voice. | the Reply ready card |
| 5 | Promises get made, then forgotten. | Follow-ups keep yours and theirs until they're done. | the follow-up cards and rows |
| 6 | It's in your email somewhere. | Ask your mail answers, citing the emails. | Ask's `AnswerText` and the question field's look |

**Ask's example.** Pain: "You know it's in your email. Search finds 30 messages and you still add it up." Question: "How much did we pay Lumio Energy last winter?" Answer: "€612.40 from December to February: €198.10 in December [1], €221.80 in January [2] and €192.50 in February [3]." The three citations are Lumio's statements, each opening its message in the real app. It shows what search can't: an answer put together from several emails.

**The sample mailbox** is round two's cast (`first-run-sample.ts` grows a `proSample()`): Wednesday 25 November; Maya's dinner, Northwind's flight, Daniel's launch date, Ana's photos, Leo's invite, the 24-message Halden renewal with its summary and Tom's question, Sara's VAT receipts (5 days), Lumio's missed €184.20, Jonas's overdue quote, Elif's silence, and Lumio's three winter statements for Ask. Every string goes through the catalog (`firstRun.pro.*`, en and es); dates are relative to now, so the example always reads as this week.

### The refactor it needs

Drawing these with the real components, with sample data and no store, RPC or timers, needs props-only views, the way plan 98 split `ThreadRow` into `ThreadRowView`. Today only People's row and Ask's answer can do that as they are. The splits, each leaving the live component's behaviour and render counts unchanged:

1. **What matters:** export `Item`, `Heading` and `HeadingCount` from `what-matters/feed.tsx`; `Item` takes the design's face choice and `Heading` its title class as props instead of reading the window's appearance (the preview draws in the style being picked).
2. **People:** export `PersonRow` and `Heading` from `people/people-list.tsx` (already props-only).
3. **Summary card:** `SummaryCardView({ summary, messages, open, mine })` out of `thread-summary.tsx`'s `Ready`; `Ready` keeps its stores and passes them in.
4. **Reply ready:** `ReplyReadyView({ shown, everyone, toAll })` out of `reply-ready.tsx`; `ReplyReady` keeps its stores.
5. **Follow-ups:** `FollowupCardView` out of `thread-followups.tsx`'s `Line`; and `ThreadRowView` takes its owed/debtor line as props (`ThreadRow` computes them, lifting `useOwed`/`useDebtor` out of the view), which also makes plan 98's preview truly store-free.
6. **Ask:** `AnswerText` and the source rows take `visited`/`views` as props (the live ones read them from the store); the question field is a static copy of `CommandInput`'s markup, since cmdk's input can't live outside a command root.

The preview pane stays `inert` and `aria-hidden`, with negative ids (0 is the digest's), no sender icons, and the design and palette being shown passed in. Each view gets a test that it renders from props alone, and the existing render-count gates (`pnpm test:ui-perf`) hold for the live components.

## The Codex code review (2026-11-27)

Codex reviewed `0cb395697..1c6e732c3` and raised 15 points. What changed:

- **#2, a checkout that never opened.** Main opens HTTPS only and silently dropped anything else, so the setup closed as if the checkout had opened. The desktop backend's opener now refuses what main won't open, and `plan.checkout` turns a failed opening into "Terno couldn't open the checkout in your browser. Try again." (en, es). An acknowledged opener from main (the HTTPS open itself failing) comes with plan 50's checkout, which reworks this path.
- **#4 and #5, the setup's state.** Its place (step or done), and whether a connection is in flight, live in one store (`lib/first-run.ts`) that every mount and every window reads: a detour to Settings while the account connects comes back to the connection and then to Pro's step, and finishing the setup in one window closes it in the others. App no longer reads storage on each render; the dialog lets go once it has finished closing.
- **#6, a refused checkout in the setup** is said under Get Pro (the mailbox's snacks are behind the dialog), and a checkout is opened once however many clicks come while it opens (`checkout()` is single-flight, so the sidebar and My Account get the same).
- **#8 and #13, render counts.** The live row's follow-up line and the feed's faces subscribe in their leaves again, as before the splits; the setup's examples take the same values as props.
- **#9, a narrow window** (≤ 760 px, no preview beside the column): the example sits under the six, following the choice.
- **#14, "Para: you"** in the Spanish examples: the recipient is read in the language current when the sample is built.
- **#15**: Settings search's e2e looks for the Terno account under My Account.

Each has a test that fails without it (unit, or e2e in `first-run.spec.ts`: the refused checkout and the narrow window, the Settings detour while connecting, the other window's end).

Not taken, with the reason:

- **#1, a live checkout on a local build.** The offer reads its checkout only on a local (Dev mode) build, from `TERNO_PRO_CHECKOUT_URL`, which a developer sets on purpose; plan 50 needs it pointed at the merchant's test mode while it's built. Release builds carry none until plan 50 ships. Revision 3 is read that way.
- **#3, the web's checkout.** The web build has no offer until plan 50 (its worker gets no checkout), so nothing on the web offers Pro; the gesture-kept checkout is plan 50's, with its Worker-made session.
- **#7, Dev mode's Pro AI in another window.** Settings don't travel between windows anywhere in the app today; Dev mode exists only on a local build. Not worth a channel of its own.
- **#10, focus when another window dismisses the box.** It needs focus on the box in a window that isn't in front; too rare to build for.
- **#11, the box opening My Account.** The owner picked box B, whose action is "Get Pro · $15 a month": the price is in the action, and the checkout page states the terms. Revision 11's "opens My Account" is replaced by the owner's pick.
- **#12, "Pro isn't available in this build" in My Account.** In a release build before launch that sentence would only puzzle; My Account shows the Free plan alone. Revision 7's line is dropped.

## The offer before the account, and Help → Show Setup Again (2026-11-28)

The owner:

> i need a way to trigger the setup screen that starts with appeareane and ends with the pro offer, put it on he app menu inside Help, have an option to trigger it so i can just see it, only in local mode

> instead of having it shown when they first connect the account, lets have it on the setup step instead, then we reconcile the plan when they connect the first account

1. **The order is layout → look → Pro's offer → account.** The offer is a setup step like the others: Back goes to the look, Continue with Free (where Continue sits) and Get Pro both go on to the account, which ends the setup. Get Pro opens the checkout and moves on; a refusal stays on the offer with its reason under the button. This replaces revision 2 (Pro only after a connected account) and revision 1's reload-on-`pro` mount rule: the install is still fresh on the offer's step.
2. **No Terno account is needed to buy.** `proOfferEligible` drops `hasOwner` (revision 9), `plan.checkout` with it, and My Account's "connect an account first" note goes. **Reconciling is plan 50's:** the checkout carries this install's id, never an address, and the Worker binds the subscription to the Terno account the install creates when its first account connects (an owner change later moves it with plan 50's owner rules). Until plan 50, nothing is bought for real (revision 3).
3. **Help → Show Setup Again** (en "Show Setup Again", es "Mostrar la configuración inicial"), on a local build only (main's `devMode`, the same switch as Dev mode): a menu command `setup.show` the preload lets through, which the renderer answers by closing any dialog and showing the setup as a **preview**: layout, look, then Pro's offer whatever this build sells (its price from plan 85's $15 when the build has no offer), no account step (the mailbox has its accounts). A preview saves nothing: the setup's stored place stays as it was, another window's setup doesn't move it, and its end (Continue with Free, Skip, Esc) puts the setup back where it was. Get Pro in a preview behaves as it does anywhere (a refusal says why).

Tests: the menu (`menu.test.ts`: the item only on a local build, sending `setup.show`), the keyboard's command (`keyboard.test.ts`: a preview over any dialog), the preview's store (`lib/first-run.test.ts`: nothing saved, the end restores, other windows don't move it), and `first-run.spec.ts`'s Pro tests in the new order (Back, Continue with Free and Get Pro go on to the account; the detour while connecting ends the setup; another window's step and end reach this one). The baselines show the offer as the third of four steps.

### Codex's review of the preview and the new order

Eight points on `4a0c2c621..04d100642`. Taken: **#1** the setup and its preview are modal for the keyboard (Delete behind the preview trashed the open conversation); **#2, #4, #5, #8** a preview opens only when the real setup isn't showing, never twice, never reaches the account step, and a checkout's late answer moves only the setup that asked; **#3** the preview puts the layout, style and colors back as they were when it began ("nothing saved" now holds for the look too); **#6** the Help item is shown on an unpackaged dev run only (`isDev`, `packagedApp`), as DevTools. Tests: `keyboard.test.ts` (keys do nothing behind it; fails without the guard), `lib/first-run.test.ts` (the look restored, no account step, not over the real setup). Not taken: **#7** (a diagnostics report preview left open under it): it needs Settings' report details open at the moment Help's item is chosen, on a dev build.

## The selling screen, after the owner's review (2026-11-28)

The owner passed on an outside review of the offer and asked for it to be acted on:

> 1. Show Pro on their own mail, not sample mail. … Ideally, offer a one-time "What matters" preview of their last 48 hours, with explicit consent, before asking for money. If that isn't possible, add a 7-day trial. … If you keep no-trial, add a 14-day money-back guarantee.
> 2. Don't let the BYO-key paragraph decide against Pro. It's right to mention it … But "Pro is the same AI with nothing to set up" sells convenience and nothing else to people who already have keys. Give them the actual math, something like "A typical inbox uses about $X–Y a month in API calls. Pro is a flat $15, with models already tuned for each feature." If Pro has anything BYO doesn't (model routing, tuned prompts, no rate-limit headaches), name it. You could also add a line that Pro funds the free, open-source client.
> 3. Make the privacy line a trust block, not fine print. … "Goes through Terno to Anthropic and OpenAI" reads as though both companies get all your mail. Say which feature uses which provider, that the providers don't train on it or keep it, and link the relay's source code. "Terno reads your mail as it arrives" sounds alarming to privacy people. "Pro sorts your mail as it arrives, and only after you turn it on" says the same thing.
> 4. Lead with your strongest line. The left headline, "Let Terno keep track of your mail," is generic, while the right one, "41 emails arrived. Six need you.," is excellent. Use the stronger line, or a version of it, as the main headline. The left side is also dense … Shorten the intro and cut the footer down to one line plus a "How your data is handled" link.
> 5. Rework the price block. Add an annual option (e.g., $144/yr). … Reorder the microcopy so it doesn't lead with a negative … Try "Cancel anytime · Refund within 14 days · Secure checkout in your browser." A small comparison line ("Local-first, open source, half the price of Superhuman") … Only add it if you're comfortable naming a competitor.
> 6. Add some form of social proof. … a two-line founder note … A GitHub star count works too.
> 7. Don't rely on this one screen. … add contextual upsells at moments that hurt: a reply that's been waiting four days, or a 30-message thread. Make them dismissible and rare.

### Built

- **(4) The strong line leads.** Title "Dozens of emails arrive. A few need you." (es "Llegan decenas de correos. Pocos te necesitan."): the right pane's "41 emails arrived. Six need you." can't be said before there's mail, so the left says its general form and the first example says the number. The intro is one line: "Pro finds them, and keeps track of the rest."
- **(5, part) The terms lead with the positive:** "Cancel anytime · Secure checkout in your browser". "No trial" goes (the button carries the price, the checkout states the terms).
- **(2) Your own keys, named, not priced.** The footer's line: "Free is the whole email client, forever. Its AI runs on a local model or your own keys. Pro has nothing to set up, and files new mail into your categories too." A first version gave the API-call math (about $5 a month for a typical inbox, $15 or more for a busy one); the owner took it out the same day: Terno doesn't advertise that own keys usually cost less. Not said: tuned prompts (they're the same either way), "open source" (Terno is source-available under the BSL).
- **(3) The trust block.** The privacy line becomes a link button, **How your data is handled**, opening BoardUI's Popover over the column: "Pro sorts your mail as it arrives, once you turn Pro on."; who reads what, from `routeFor`'s Pro routing (plan 168): **OpenAI (GPT)** “What matters”, summaries, follow-ups and the newsletter digest (Reply ready's check and reading a drafting instruction too, the small jobs); **Anthropic (Claude)** drafts, Ask your mail and rules; **TypeSafe (jev)** filing new mail into your categories; "Only the text a feature needs from a conversation is sent. Terno's relay passes it on and stores none of it, and Anthropic's and OpenAI's API terms say they don't train their models on it."; "Everything else stays on your Mac: your mailbox, search and settings." Nothing about retention (no zero-retention terms yet, revision 5) and no source link (the relay isn't public). The sample note under the examples says "sorted as it arrives", not "read".
- The six examples, the preview, Get Pro, Continue with Free and Back are unchanged. Tests: `first-run.spec.ts` (the headline, terms and own-key line; the block opens, is axe-clean in light and dark, and Esc closes it without leaving the step; the column fits a 900 px-tall window unscrolled; at 700 px the block still opens from the column's end), and the Pro baselines in `visual.spec.ts` plus `first-run-pro-data` with the block open, light and dark.

### Waiting for the owner (with a recommendation)

1. **Their own mail before paying.** The offer now comes before the account (2026-11-28), so there is no mail to show. Options: a consented, one-time 48-hour "What matters" preview right after the account connects (needs AI to run on Terno's relay for someone who hasn't paid: a cost per install and a CASA question, decision 14), or a 7-day trial (the owner said no trial, 2026-11-23), or a 14-day refund promise (a legal and payment decision with Creem). **Recommendation:** the 14-day refund now (cheapest, no new data path), and the 48-hour preview after the account once plan 298's relay exists, capped per install.
2. **Annual price** ($144 a year suggested; plan 85 leaves it undecided). Recommendation: yes, at $144, shown as a toggle in the price block once plan 50's catalog carries two prices.
3. **A competitor line** ("half the price of Superhuman"). Recommendation: no; it dates fast and invites comparison on features Terno doesn't have.
4. **Social proof:** a founder note's words, or a GitHub star count (the repo may not be public). Recommendation: a two-line note in the owner's words under the terms; no star count while the repo is private.
5. **(7) Contextual upsells, a design note, not built.** Where: opening a thread of 30 or more messages (the summary's place above it) and a conversation where you've owed a reply for 4 or more days (People's "Waiting on you" line). How rare: at most one a week, each kind shown at most three times ever, never in Spam (owner's rule), never during the setup. Dismissal: BoardUI's close × with "Don't show these" behind it, stored like the sidebar box (`terno:pro-offer`), and gone once the box is dismissed. The catch: a Free user with no AI provider sees no AI surface today (plan 147), so these would be the first AI-shaped surface without one; it needs the owner's word that an offer may appear there, and should go through the plan 113 tip base rather than a new popover.

## The chosen row joins the example (2026-12-07)

The owner: "when something is selected it would have the same background as the preview background, and the option it would melt along side it kind of like a chat bubble spike, and when clicking another item it would have a smooth transition to it".

- **The rows lose their boxes.** They're `RadioRow`s (new in `@terno/ui`, beside `RadioCard`): the radio with no box of its own and a tint wash on hover, its words on the column's line (the group is `-mx-3`, the shapes wider).
- **One tab behind them,** the preview's `bg-tint`, placed behind the chosen row by measuring it (`offsetTop`, `offsetHeight`; a resize observer re-places it at once as the rows rewrap). With the preview beside the column it runs to the column's edge and meets the preview through two concave corners of the tab's own radius (`--radius-xl`), the speech bubble's tail. Under the six (a narrow window) it is a plain rounded fill.
- **A choice slides it** on setup's curve and length (`--motion-setup`, 240 ms, drawer ease), the owner's setup exception to the 100 ms cap, so the tab and the example's cross-fade move as one. The first placement and a resize jump; motion off, nothing moves.
- **Tests:** `first-run.spec.ts`: the tab sits on the chosen row, ends at the preview's left edge in the preview's colour, and leaves the column without sideways scroll; with motion on it slides through the rows between on 240 ms. The Pro offer's visual baselines are retaken.

### The Codex code review of the joined tab (2026-12-07)

- **#1, the choice vanished in dark.** The tint is a hair off the dialog in dark palettes (Relief Dark: the same colour), and the rows had lost their checked edge. The chosen row now also says so in its ink: the others' words are grey until hovered. `tabOn` checks that the chosen row's ink differs from the others'.
- **#2, a scrollbar that takes room** (macOS's "always show") sat between the tab and the preview. The tab joins only when the column's scroller has no gutter, else it's the plain rounded fill; `tabOn` asserts a joined tab is flush with the preview and never leaves a gap, also in a short, wide window.
- **#3, a rewrap the group's height hides:** the resize observer watches each row as well as the group.
- **#5, the slide's test** read frames in a 600 ms window; it now holds the transition halfway (`currentTime = 120`), checks it is between the rows, then finishes it and checks where it lands.
- **#6, coverage:** the tab is checked on first entry, after a reload, in a narrow window and a short one, and with motion off (it jumps, no animation).
- **Not changed, #4:** a choice reversed mid-slide runs CSS's shortened reverse, so the tab can land a little before the example's fresh 240 ms cross-fade. It's barely visible and both end in the right place.

## Gemini's review of the offer, built in full (2026-12-07)

The owner: "i think we want to say that Terno works best (or works really really good or whatever term you can find) with the pro plan, and then we lay out the benefits. how could we better accomplish that in this page and make it immediately known to the user so they are inclined to give it a shot". Gemini 4 Neon reviewed the page in a clean room (the code, the copy, the owner's rules, no conclusion handed to it); the owner: "proceed with geminis feedback fully and build it".

What it found: the title sold one feature, not Pro, and said the same thing as row 1 and the preview's headline; "AI", and why Pro costs money, first appeared under the price; the rows led with six complaints, the feature names buried mid-sentence; the Free note sat under Get Pro as fine print with a Pro kicker; the preview had a label over its headline (an eyebrow) and an empty lower third beside a column of notes.

Built:
- **Title** "Terno is at its best with Pro" (no full stop, as the other steps' titles). **Line** "Pro turns on Terno’s AI to keep your inbox calm. It’s paid because it runs on paid models, with nothing for you to set up."
- **Rows lead with the name** (`firstRun.pro.<n>.label`), the benefit under it (`.benefit`, new), each with its mark at 1.15em, muted until hovered or chosen (the sidebar's Sun, Users and ListChecks for What matters, People and Follow-ups; SummaryDoc, MessageSquareReply, Sparkles). The names are the ink at 75 % until chosen or hovered. "Click one to see it at work." is gone (the rows read as choices now). `.pain` and `.fix` are gone; the pains stay as the preview's headlines.
- **Terms in two whole lines:** "14-day money-back guarantee · Cancel anytime" and "Opens in your browser · How your data is handled" (the data link moves here from the Free note).
- **Free in two lines about Free alone:** "Free is the full email client without AI, and still the best way to do email. You can add your own AI keys, with setup and upkeep on you."
- **The preview:** no label over the headline (the joined tab names the feature); the example at the page's width; its three notes, trimmed to 9–14 words, in a row under it; the caption "Sample mail. With Pro, your inbox works this way as soon as you connect." The page is 860 wide now (was 1040, the notes beside the example) and at least 800 tall, so the example scales up to fill the pane and Reply ready's and Follow-ups' buttons aren't cut (measured: 68 and 81 px over at 640).
- **Tests:** `first-run.spec.ts` checks the title, the line, the six rows' words, both terms lines, the Free note, the preview's header (headline and line only), the notes in one row under the example and the caption; axe in light and dark and the 900 px fit still pass. The Pro offer's visual baselines are retaken.

### The Codex code review of Gemini's round (2026-12-07)

- **#1, the names not chosen were 4.03:1 in Catppuccin Latte** (the ink at 75 % on the dialog). They take `foreground-soft`, now derived to hold 4.5:1 on `popover` as well as the background and card, and registered there in `CONTRAST_PAIRS` (no built-in palette's value changed). `tabOn` compares the names' ink, not the mark's.
- **#2, the narrow window's example shrank to a third** with the taller page. Its box is `h-112` (was `h-80`); the narrow test checks the example draws at half its size or more.
- **#3, Free ran to three lines in English and four in Spanish**, a risk to the 900 px fit. Shorter in both ("Your own AI keys work too, set up by you."); a Spanish test checks the column still fits 900 px.
- **#4, the checkout line's "·" and link order were fixed in code,** and the Spanish guarantee wrapped mid-phrase. The line is one catalog message with a `<data>` tag; the Spanish guarantee is shorter ("Devolución garantizada 14 días"); the Spanish test checks each terms line is one line.
- **#5, the data link in a grey line said it was a control by colour alone** (1.03:1 against its line in Catppuccin Mocha). It is underlined at rest.
- **#6, each radio's name read the benefit too.** Named by the feature (`aria-labelledby`), the benefit its description; checked by name and description.
- **#7, nothing caught a clipped example.** The feature loop checks Reply ready's "Use as draft" and Follow-ups' nudge end inside the example's frame.
- **#8, the Reply ready note dropped "Use as draft".** Back in both languages.

### The owner: no reason for the price (2026-12-07)

The owner: "i don't think we need to say 'It’s paid because it runs on paid models, with nothing for you to set up.', we don't need to justify why its paid". The line under the title is now "Pro turns on Terno’s AI to keep your inbox calm." (es: "Pro activa la IA de Terno para mantener tu bandeja en calma."). That Pro is the AI stays said; why it costs isn't.

### The owner: the Free note read oddly (2026-12-07)

The owner: "this sentence is kind of weird, we should improve it 'Free is the full email client without AI, and still the best way to do email. Your own AI keys work too, set up by you.'" Now: "Free is the whole email client without AI, and still the best way to do email. You can also bring your own AI keys and set them up yourself." (es: "Gratis es el cliente de correo completo sin IA, y sigue siendo la mejor forma de llevar tu correo. También puedes usar tus propias claves de IA y configurarlas tú."). Three lines in English; the 900 px fit holds in both languages (tested).

The owner, again: "this is weird too 'Free is the full email client without AI', lets make it read like a normal sentence". Now: "Without Pro, you get the whole email client, just without AI. It’s still the best way to do email, and you can bring your own AI keys and set them up yourself." (es: "Sin Pro, tienes el cliente de correo completo, solo que sin IA. Sigue siendo la mejor forma de llevar tu correo, y puedes usar tus propias claves de IA y configurarlas tú."). The 900 px fit holds in both languages.

The owner: "for the button 'continue with free', lets say 'continue without pro'". The footer's button is "Continue without Pro" (es: "Seguir sin Pro").

### What Gemini and Claude agreed would get more people to try Pro (2026-12-07)

The owner asked for "psycological tricks … to get people to try it and click on the button, maybe putting some kind of checkbox on the button", with Gemini (Neon). Both separately ruled out a ticked box that buys Pro (the EU's Consumer Rights Directive art. 22 refunds a charge inferred from a default; the FTC wants express consent; it would cost trust, refunds and chargebacks), and fake urgency, guilt-trip wording and made-up reviews. The one honest form of the box, a ticked "Remind me before the 14 days end", the owner declined ("we have no trial"). The owner: "lets apply the things where you and neon agree". Built:
- **"Continue without Pro" is quiet** (`ghost`, as Back), still plainly there: its outline drew the eye to the way out, in the place where Continue stood the step before.
- **The refund in plain terms beside the button:** "Full refund within 14 days · Cancel anytime" (was "14-day money-back guarantee · Cancel anytime").
- **The mail's privacy in plain sight,** not only behind the link: "Your mailbox stays on your Mac · Not used to train AI" (the data popover says the same: only the text a feature needs is sent, the relay stores none of it, the providers' API terms say they don't train on it).
- **Yearly's saving in money:** "Save $36" (was "Save 20%"), here and in My Account; `pricesOf` works it out from the two prices, nothing when they're in different currencies.

Not built yet, also agreed: a "Without Pro (41)" / "With Pro (6)" switch on What matters' example. The example is a picture by design (inert, hidden from assistive tech, plan 98), so the switch needs a real control outside it and a 41-email Inbox drawn from the sample mailbox: its own small plan. Kept against Neon: the line under the button keeps its room (the owner's earlier "the button jumps"), and Get Pro doesn't say "risk-free" (it charges today).

#### The Codex code review of it (2026-12-07)

- **#1, the privacy line said more than is true.** "Your mailbox stays on your Mac · Not used to train AI": Pro's AI does send text from your mail (through Terno's relay to the models), and the training claim rests on providers' API terms the repo can't show for every route. Now "Your mailbox is kept on your Mac · AI gets only what a feature needs" (es: "Tu buzón se guarda en tu Mac · La IA recibe solo lo necesario"), what the data popover already says.
- **#2, the refund read as a payout by day 14.** The terms give 14 days from each payment to ask. Now "Full refund on request within 14 days · Cancel anytime" (es: "Reembolso si lo pides en 14 días · Cancela cuando quieras").
- **#4, the saving was tested on one price.** `pricesOf` is tested to the cent in euros, with a year that isn't cheaper, one dearer, two currencies and a missing price.
- **#5, the focus ring missed 3:1 on dialogs** in Gruvbox Dark and Luma Dark (and a hair in a third), and a quiet footer button is found by its ring alone. The ring is derived for `popover` too and registered in `CONTRAST_PAIRS`; those palettes' rings go from 0.55–0.65 to 0.6–0.7 alpha.
- **#6, the footer check passed with the outline back.** It compares background and border colour with Back's, and the background is transparent.
- **Not changed, #3:** a monthly and a yearly product with different tax modes would overstate the saving. Terno's own catalog sets both; noted for plan 308's admin.
