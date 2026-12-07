# Plan 307: Pro yearly ($144) and the 14-day money-back guarantee, on the site and in the app

## The request

> lets do a yearly plan too then, create it in creem as well, in the test mode, and lets mention the 14 day money-back guarantee, we must have these nicely set in the pricing page

Asked here:

- **"What should Pro cost per year? (Monthly stays $15.)"** The owner chose **$144 a year** ($12 a month, 20% off).
- **"Where should people be able to choose yearly and see the guarantee?"** The owner chose **Site and app**: the app is where checkout starts, so yearly has to be buyable there.

**Done already:** the yearly product in Creem's test mode, `prod_7i6cYKd2eqKkr6K6JHi370` ("Terno Pro (yearly)": 14400 cents USD, `every-year`, tax exclusive, `saas`, `external_id` `terno-pro-yearly`). Its settings match the monthly product, `prod_6GGmbR31PwG8GghNUzop5N`.

## What exists

- **Server:**
  - One product, `CREEM_PRODUCT_ID`. `ours()` (`billing.ts`) accepts only it.
  - `creem.createCheckout` sends it.
  - `POST /v1/checkout` takes no body, and offers a pending claim under 24 hours old again (the same checkout URL).
- **The guard:** `budgetOf` (`pro.ts`) keys a Creem subscription's guard on its whole billing period (`sub:start-end`). A grant's runs by calendar month. **A yearly subscription would get one $50 guard for the whole year.**
- **App:**
  - `PRO_MONTHLY` (`core/plan.ts`) and `ProOffer.monthly`.
  - `plan.checkout` takes nothing.
  - "Get Pro · $15 a month" in setup (`ProBuy`), the sidebar box (`ProOfferCard`, direct checkout) and My Account (`PlanGroup`).
  - Terms lines: `firstRun.pro.terms` and `pro.terms` ("Cancel anytime · Secure checkout in your browser").
- **Site:** `pro.price` "Planned: US$15 a month." The terms already give a 14-day refund ("Refunds"), but "Renewal" says monthly only.
- **Admin:**
  - The usage dashboard's margin is against `PRO_PRICE_MICROS` ($15).
  - Subscriptions don't record their product.

## Design

**Protocol (`cloud-protocol`).**

- `PRO_INTERVALS = ["month", "year"]`.
- `checkoutRequest = { interval?: "month" | "year" }`. An app that sends no body (older builds) buys monthly.
- `PRO_PRICES = { month: 15, year: 144 }` (USD) in `core/plan.ts`, beside `PRO_MONTHLY`, which stays as `PRO_PRICES.month`.

**Server.**

- **Environment.** `CREEM_PRODUCT_ID_YEARLY`:
  - required on staging (`configProblem`, and the staging config in `wrangler.jsonc`);
  - optional in dev, where without it a yearly checkout is refused `unavailable` (503) and monthly works as before. `setup:dev` takes `--product-yearly`.
- **Migration 0005** (shape only): `claims.interval TEXT` and `subscriptions.product TEXT`. Both nullable: old rows are monthly and unknown. No CHECK list (plan 267): the server writes only `month` or `year` and product ids.
- **`POST /v1/checkout`** reads `{ interval }`:
  - it reuses a pending claim only when its interval is the same, so picking Yearly after Monthly gets a yearly checkout;
  - it makes the checkout with that interval's product and stores the interval on the claim.
- **`ours()`** accepts either product. The subscription upsert stores Creem's `product`.
- **The guard by month for a yearly subscription.** A Creem subscription whose period runs longer than 45 days is cut into monthly slices from its `period_start` (calendar months added in UTC, each slice ending at the next or at the period's end). The guard keys the slice now (`sub:sliceStart-sliceEnd`), and its `end` is the slice's. Monthly subscriptions are unchanged.
- **Admin:**
  - each subscription shows Monthly or Yearly (from `product`);
  - the usage dashboard's margin per user is against that user's monthly price ($12 on yearly, $15 on monthly or unknown);
  - the tile's "against $15" stays the list price.

**App.**

- `ProOffer` gains `yearly: { amount, currency } | null`.
- `plan.checkout({ interval })`. The backend's `ProService.checkout(interval)` posts it, and the purchase it records is unchanged: the claim is the claim.
- **One component, `ProPlanChoice`** (`components/pro-plan-choice.tsx`):
  - a segmented Monthly | Yearly control (BoardUI's segmented `ToggleGroup`), with "Save 20%" quiet beside Yearly;
  - the button: "Get Pro · $15 a month" or "Get Pro · $144 a year";
  - under Yearly: "$12 a month, billed yearly";
  - the terms line below: **"14-day money-back guarantee · Cancel anytime · Secure checkout in your browser"**.

  Used by setup's `ProBuy` and My Account's plan group. The choice defaults to Yearly? **No: Monthly**, the price every surface has said until now. Yearly is the visible saving one click away.
- **The sidebar box** stays one line and one link, and stays monthly and direct ("Get Pro · $15 a month"), plus "or $144 a year" quiet in its body. It opens the checkout for monthly, as now. **Open point for the critique:** it could open My Account's choice instead.
- **i18n**, `en` and `es`:
  - `pro.plan.monthly`, `pro.plan.yearly`, `pro.plan.save`;
  - `pro.getYearly` ("Get Pro · {price} a year");
  - `pro.yearlyPerMonth` ("{price} a month, billed yearly");
  - the guarantee in `firstRun.pro.terms` and `pro.terms`;
  - the box's "or {price} a year".

**Site.**

- **The Pro section:**
  - the price reads "Planned: US$15 a month, or US$144 a year (US$12 a month)";
  - a line "14-day money-back guarantee: email us within 14 days of a payment for a full refund." links to the terms' Refunds.
- **Terms:**
  - **Price:** "Pro is US$15 a month, or US$144 a year."
  - **Renewal:** "billed monthly or yearly in advance, as you choose at checkout; each period starts on the day you subscribed."
  - **Refunds:** already 14 days, unchanged. `en` and `es`.

## Tests

- **Cloud:**
  - a yearly checkout uses the yearly product and stores `year`;
  - no body means monthly;
  - a pending monthly claim isn't reused for yearly, and the other way round;
  - yearly unconfigured in dev is refused 503, monthly still works;
  - a yearly subscription's webhook and resync are "ours", and `product` is stored;
  - **the guard runs by month inside a yearly period:** $50 spent in month one refuses until month two's slice, then allows; a monthly subscription's guard is unchanged;
  - the admin shows Yearly, and the margin uses $12.
- **Backend:** `plan.checkout({ interval: "year" })` posts `year`; the offer carries both prices.
- **Web unit (`ProPlanChoice`):**
  - Monthly by default;
  - Yearly changes the button, the per-month line and what `checkout` is called with;
  - the guarantee line is shown.
- **e2e:** setup's and My Account's choice opens the yearly checkout (the fake cloud records the interval); text in en.
- **Site:** render tests with the new price and guarantee lines, `en` and `es`.
- **Screenshots** of setup's Pro step and My Account, light and dark; the site's Pro section.

## Out of scope

- Switching between monthly and yearly on an existing subscription (Creem's portal handles changes, if at all).
- Prorating.
- Any production product: production stays blocked (plan 302).

## Revisions after the Codex review of the plan

Twelve points: ten taken, two taken in part.

1. **A yearly guard by months from its own start.**
   - Each boundary is counted from the start, clamped to the month's last day: a Jan 31 start runs to Feb 28 or 29, then Mar 31.
   - A subscription is yearly by its stored interval (`subscriptions.interval`, from its product). A row from before plan 307 is yearly by a period over 45 days.
   - A yearly row with no start Creem gave runs by calendar month.
2. **Past the year's end (grace),** the last month keeps counting; the relay's short renewal retry applies as for monthly.
3. **The slice is `budgetOf`'s for everything that reads a period:** the ledger, `ai_spend`, the lift, the account meter and near-the-guard. The usage totals stay on calendar months.
4. **Yearly entitlements:** the app refreshes a token once it's 30 days old (`REFRESH_AGE_MS`), whatever the period, so a refund or suspension shows within a month. The relay refuses at once either way.
5. **Taken in part.** Claim reuse is by interval; a claim from before plan 307 counts as monthly. The same-interval race that already existed (two simultaneous requests) is unchanged.
6. **The app's own reuse is by interval** (`Claim.interval`), and a re-offered claim replaces its entry. The choice is locked while a checkout opens. Open checkout again (no interval) reopens the pending one, whichever it sells. *The e2e caught this: it opened a monthly second checkout.*
7. **Bound to the product:**
   - the checkout Creem makes must be for the product asked;
   - a claim is settled only by a payment for its own product, and its subscription's product must match the checkout's;
   - a subscription's interval is filled in on any read.
8. **Yearly opens only when the server says it sold yearly** (`checkoutResponse.interval`). A server from before plan 307, which sells monthly whatever it's asked, is refused with "Yearly isn't available yet." `PRO_MONTHLY` keeps its shape; `PRO_YEARLY` is beside it.
9. **Taken in part.** The admin's subscriptions show "Creem · monthly", "Creem · yearly" or "Creem" (not known). The margin is against the user's latest purchase's monthly price ($12 yearly, $15 otherwise), labelled "a month (billed yearly)". The overview's $15 stays the list price.
10. **The sidebar box:** with a yearly price it says "Get Pro · from $12 a month" and opens My Account, where the two are chosen. Monthly only, it opens the checkout as before.
11. **The site:** all three designs show both prices and the guarantee, linked to the terms' Refunds (`/terms/#refunds`, `/es/terms/#refunds`). The terms' Price and Renewal say monthly or yearly and renewal "automatically". My Account keeps "No trial".
12. **Fixtures:**
    - the fake Creem knows both products (a yearly subscription is a year long);
    - the harness buys either;
    - the app's fake cloud can act as a server from before plan 307 (`saysInterval`);
    - the staging smoke makes a yearly checkout too;
    - the config refuses a missing yearly product on staging, or one equal to monthly.

## Built

- **Creem (test mode):** `prod_7i6cYKd2eqKkr6K6JHi370`, "Terno Pro (yearly)", $144.
- **Cloud:**
  - migration 0005 (`claims.interval`, `subscriptions.interval`);
  - `CREEM_PRODUCT_ID_YEARLY` (staging `wrangler.jsonc`; dev `setup:dev --product-yearly`);
  - `productFor` and `intervalOf`;
  - the checkout reads `{ interval }`;
  - the payment binding;
  - `budgetOf`'s yearly months (`months.ts`);
  - the admin's labels and margin.
- **App:**
  - `ProOffer.yearly`;
  - `plan.checkout({ interval? })`;
  - `ProPlanChoice` (`components/pro-plan-choice.tsx`), in setup's `ProBuy` and My Account;
  - the box's "from $12 a month";
  - the guarantee in `firstRun.pro.terms` and `pro.terms`, `en` and `es`.
- **Site:** `pro.price` and `pro.guarantee` in Letter, Lumen and Midnight; the terms' Price and Renewal, and their date.

Screenshots, light and dark: setup's Pro step and My Account with Yearly chosen, and the sidebar box.

## Codex code review (2026-11-28)

Twelve points: eight taken, four declined.

1. **A click for one interval took another's checkout still opening** (one promise shared across surfaces): taken. Another interval waits for it, then opens its own.
2. **Declined: a Yearly request to a server from before plan 307, with a Monthly checkout pending, rotates that one's proof.** Such a server exists only before this deploy (staging is updated with it; no users).
3. **Declined: rolling back the Worker after the migration.** Not planned. The columns are additive and the old Worker reads them as monthly.
4. **Declined: changing a configured product id with checkouts outstanding.** A configuration change that would get its own plan.
5. **My Account offered only "Open checkout again" while a checkout was open:** taken. "Choose another plan" shows the choice again.
6. **A yearly row without a start date got a fresh calendar month in grace:** taken. Its month is the one before its end.
7. **Declined: the renewal lookup skipped for a row synced in the last 10 minutes.** Monthly has always worked this way; the next retry finds the renewal.
8. **The admin margin used a refunded purchase over a later one:** taken. A refunded purchase never comes first.
9. **The terms said the AI pause lasts until the next billing period:** taken. It's a month's in both languages, "on a yearly plan, each month of the year", and tested.
10. **The yearly relay test passed with a guard stuck on the first month:** taken. The stored dates are fixed 40 days into the year, and the second month's key and refusal date are asserted.
11. **The "no body" test sent `{}`:** taken. It now sends a literal POST without a body.
12. **The interactive smoke printed the yearly link but waited on the monthly one:** taken. It makes the yearly checkout without printing it.

## The line under the button keeps its room (2026-12-07)

The owner: "when i click this, the button jumps because a line is added, lets not do that". "$12 a month, billed yearly" came and went with the interval, and setup's buy block sits at the column's foot, so Get Pro jumped up a line. `YearlyPerMonth` now draws its own line for both intervals, unseen for monthly (`invisible`: no box change, nothing read out), in setup and My Account alike. Monthly shows a line's more air between the button and the terms. Tests: the unit test checks the line is there and unseen for monthly; `first-run.spec.ts` checks Get Pro's position doesn't change on choosing yearly.
