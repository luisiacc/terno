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
