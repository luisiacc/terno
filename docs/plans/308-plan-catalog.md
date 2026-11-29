# Plan 308: Pro's plans on the server, so a Pro+ (and limits) can be switched on from the admin with no app update

## The request

> how can we make it so if in the future i want to bring a pro+ plan and limit people because the 15usd is not profitable, so i can make the mtrigger the pro+ plan for more usage, but initially this won't be like that.

> we won't send things to cheaper models ever because it downgrades user experience. i just want to have this prepared so i can trigger it at anytime from a console or something and people don't have to update for it.
>
> maybe we could have some subscription data that is on the server and we use what's fetched from the server instead of having it hardcoded on our app

Asked here: **"When may a Free user's app fetch the catalog?"** The owner chose **"When a Pro screen opens"**:

- fetched when setup's Pro step, My Account's plan group or the Get Pro box opens, then cached;
- the app ships today's plans as the fallback;
- Pro users also get it with the calls they already make.

**Never cheaper models** (saved as a memory). Model routing stays as plan 168 has it, whatever the cost.

## What exists

- **Plans are hardcoded in three places:**
  - the app: `PRO_MONTHLY`, `PRO_YEARLY` in `core/plan.ts`; `Plan` is `{ tier: "free" } | { tier: "pro", … }`; My Account's six benefits are in i18n;
  - the server: `CREEM_PRODUCT_ID` and `CREEM_PRODUCT_ID_YEARLY` in env, and `productFor` and `intervalOf`;
  - the guard: `AI_GUARD_MICROS`, $50, in `cloud-protocol`.
- **The entitlement token** accepts only `plan: "pro"` (`entitlement.ts`). A token for any other plan fails verification in every installed app, so its subscriber would be treated as Free. **This must change before the first release that sells Pro;** after that, old versions are out there.
- **The guard** refuses `ai_guard` with `until`. The app pauses Terno AI until then and says so (`errors.ai.managed.paused`, Settings → AI).
- **Usage totals** (plan 305) show each user's cost per month: what a limit would be decided from.

## Design

**One catalog on the server: `plan_tiers`** (migration 0006). One row per tier:

| column | holds |
| --- | --- |
| `id` | e.g. `pro`, `pro_plus` |
| `rank` | higher is more |
| `offered` | 0 or 1 |
| `month_product`, `month_cents` | the monthly Creem product and its price |
| `year_product`, `year_cents` | the yearly Creem product and its price |
| `currency` | |
| `guard_micros` | the tier's monthly AI limit |
| `copy` | JSON: `{ en: { name, tagline, benefits[] }, es: { … } }` |
| `updated_at` | |

- Flexible values in a JSON column the server validates (plan 267). No CHECK list beyond the `offered` boolean.
- **No row for `pro`:** the code's default stands in for it: today's products from env, $15 and $144, the $50 guard, Pro's copy. Production keeps working before anyone touches the admin.
- **Every product of every tier, offered or not, stays recognized.** A subscriber to a tier that's no longer offered keeps their Pro, their tier and its limit.
- **Saving a row checks each product against Creem** (`GET /v1/products`): test mode, the price in cents, the currency and the billing period must match. A displayed price can never disagree with what Creem charges.

**What the server serves.**

- **`GET /v1/plans?lang=en|es`** (no auth, cacheable for 5 minutes, no personal data): the offered tiers by rank:
  - `{ id, rank, name, tagline, benefits[], month: { amount, currency } | null, year: … | null }`;
  - strings in the language asked, else English.
- **Checkout** (`POST /v1/checkout`) takes `{ tier?, interval? }`:
  - no tier means `pro`;
  - a tier not offered is refused;
  - `claims.tier` is stored.
- **A subscription's tier is set from its product** (`subscriptions.tier`).
- **The entitlement's `plan` is the tier id.** The protocol accepts any id shaped `[a-z][a-z0-9_]{0,31}`, and the app treats every paid tier as Pro access: it runs Terno AI. The same applies to an unknown tier from a newer catalog.
- **The guard's limit is the subscription's tier's `guard_micros`** (default $50). Lowering Pro's limit later is one admin edit, and it applies to every Pro subscriber at once.
- **Upgrading an existing subscriber** (Pro to Pro+, monthly or yearly): `POST /v1/subscription/change` (session) `{ tier, interval }` moves the account's Creem subscription to that product with Creem's own change API (see "Creem's change API" below). It's never a second checkout: that would bill twice. The subscription keeps its id, and its tier follows the product on the next webhook or resync.

**The admin (the console).** A "Plans" page:

- each tier, with its products and prices (as Creem has them), limit, offered state and copy in `en` and `es`;
- a form to add or edit a tier;
- each save logged, with a reason, as the other actions are.

Turning on Pro+ later:

1. make its two products in Creem;
2. add the `pro_plus` row;
3. set Pro's limit;
4. press Offered.

No app update.

**The app.**

- **`ProOffer` becomes `{ available, tiers: OfferTier[] }`.** Each `OfferTier` has id, rank, name, tagline, benefits, and month and year prices.
  - The backend builds it from the cached catalog, else the built-in one (today's Pro).
  - Pro's name and benefits fall back to the app's own i18n (the six in My Account) when the catalog has no copy in that language.
- **`Plan`** gains `tierId` and `name`. `tier: "pro"` stays the paid case, so every gate reading `tier === "pro"` keeps working for every tier.
- **The fetch:** `plan.catalog` (RPC), called when setup's Pro step, My Account's plan group or the box mounts.
  - It asks at most once an hour (cached in the cloud record with its time) and publishes when the catalog changes.
  - A Pro user's entitlement refresh asks too.
  - It never runs at launch for a Free user, and never without a configured server.
- **Buying:**
  - with one tier offered, everything looks as today;
  - with more than one, setup's `ProBuy` and My Account show a tier choice (cards: name, tagline) above Monthly | Yearly, with the selected tier's benefits;
  - checkout sends `{ tier, interval }`.
- **On Pro with a higher tier offered:** My Account shows "Get more with {name}": its benefits, its prices and **Upgrade**, which calls `plan.change`. Creem prorates by its own rule, which is said in words before the click.
- **At the limit** (`ai_guard`):
  - the pause note in Settings → AI and the AI error line add "Get more with {name}", opening My Account, when a higher tier is offered;
  - otherwise the pause reads as today.

## Creem's change API

From Creem's docs, read 2026-11-28 (`api-reference/endpoint/upgrade-subscription`, `features/subscriptions/managing`):

- **The call:** `POST /v1/subscriptions/{id}/upgrade`, body `{ product_id, update_behavior }`. It returns the `SubscriptionEntity`.
- **`update_behavior`:**
  - `proration-charge-immediately` (the default): access changes now and the prorated difference is charged at once; a downgrade refunds the unused time;
  - `proration-none`: nothing extra is charged this period;
  - `proration-charge`: deprecated, the same as the first.
- **What Terno uses:** `proration-charge-immediately` for an upgrade. The app says before the click, in words, that the difference is charged now.
- **Limits Creem states:** only single-item subscriptions (Terno's are), and a subscription with a discount may be refused. A refusal is said plainly ("This subscription can't be changed here; email support@terno.app").
- **No webhook is documented for a plan change** (`subscription.update` is the likeliest). So after the call the server reads the subscription back from Creem (`fetchSubscription`) and writes it, which sets the new tier and period at once, and never waits for a webhook. Creem's guide doesn't say the subscription id stays the same: the server stores whatever the answer carries, and the test-mode run checks it.
- **A price change for existing subscribers** isn't a product edit (that affects new checkouts only). It's a new product, and each subscription moved with `proration-none`. This plan doesn't do it; the admin could later, one subscription at a time.
- **The portal** lets customers switch products only inside a Creem bundle with self-service upgrades turned on. Terno doesn't rely on it.

## Tests

- **Cloud:**
  - the default `pro` with no row;
  - `/v1/plans` serves offered tiers in `en` and `es` (English fallback), never a product id;
  - checkout by tier and interval, an un-offered tier refused, `claims.tier` stored;
  - a subscription's tier from its product, including a tier no longer offered;
  - the entitlement carries the tier;
  - the guard uses the tier's limit, and lowering it applies at once;
  - the change endpoint calls Creem's change API with the right product and refuses without an active subscription;
  - the admin's Plans page saves only when Creem's product matches;
  - a migration test from 0005.
- **Protocol:** any well-formed tier verifies; a malformed one doesn't.
- **Backend:**
  - the catalog is fetched only by `plan.catalog` or a Pro refresh, at most hourly, and never at launch for Free (`fake.calls` empty);
  - the offer comes from it, the built-in one offline.
- **Web:**
  - one tier: unchanged;
  - two tiers: the tier choice changes the benefits, the prices and the checkout;
  - a Pro user sees the upgrade, and Upgrade calls `plan.change`;
  - the paused note offers the higher tier.
- **e2e** with the fake cloud serving a Pro+ tier; screenshots light and dark.

## Out of scope

- Downgrades (Creem's portal).
- A tier's limits other than its monthly AI cost.
- Any model change (never).
- The terms' wording for a Pro limit: when one is turned on, the terms' "AI use" changes, and subscribers are emailed first, as the terms promise.

## Scope (asked here)

**"How should I build it?"** The owner chose **"All of it now"**:

- the app side;
- the server's catalog, per-tier limits, checkout by tier and the admin's Plans page;
- moving an existing subscriber to a higher tier through Creem's change API, checked in Creem's test mode.

## Revisions after the Codex review of the plan

Twelve points; all are taken. They change the design above as follows.

1. **The token keeps `plan: "pro"` for every paid tier and adds `tierId`.** Installed apps' schema isn't strict, so they ignore the new field and keep Pro access. The protocol's `tierId` is optional; a missing one is `pro`. The release blocker goes away with no change to the old verifier.
2. **Old apps:**
   - a checkout without a tier is Pro's, at Pro's price;
   - a new app opens a checkout only when the server's answer confirms the tier and interval it asked for (plan 307's check, extended);
   - old apps never see Pro+; their Pro subscribers keep Pro.
3. **The catalog is fetched only when the user opens a Pro screen:** setup's Pro step, My Account, or Get Pro. It's never fetched on the sidebar box mounting (the box renders from what's cached or built in), never at launch, and never by a generic refresh. It goes through the backend's cloud client without credentials.
4. **Staleness:**
   - the cache is keyed by origin and language, and concurrent fetches are coalesced;
   - an empty catalog (no tier offered) is told apart from an unavailable one;
   - the checkout and the change send the catalog revision they showed, and the server refuses a stale one (`offer_changed`), so the app refreshes and asks again.
5. **Languages:**
   - the endpoint says which language each tier's copy is in;
   - an offered tier must have English and Spanish copy (the admin refuses otherwise);
   - Pro's built-in copy stays in the app's i18n;
   - disclosures and errors are app strings;
   - a retired tier's name comes in the subscriber's token as its `tierId` and in the catalog's `known` list (names of tiers that exist but aren't offered).
6. **Spend across a change:**
   - an admin edit of a tier's limit keeps every period's spend (it's the ceiling that moves);
   - an upgrade keeps spend when Creem keeps the period's dates (same key, higher ceiling), and opens the new period's bucket when Creem moves them;
   - the limit is read inside the reservation's statement (by the subscription's tier), so an edit can't race a request.
7. **The admin's views** (meter, lift, near-guard) use the tier's limit plus lifts. Near-guard's candidates start at 80% of the lowest tier's limit. A successful change or lift tells the app, which clears its pause after reading the new entitlement.
8. **The change:**
   - only from an active, account-owned Creem subscription;
   - only to a higher offered tier, in the same billing interval (yearly to monthly is refused);
   - the charge is disclosed before the click;
   - after Creem answers, the subscription is read back and its id, customer and product verified before success is published;
   - a different id is refused (an error, logged), never stored unlinked.
9. **One change at a time** per subscription (`tier_changes`, a unique open row):
   - a timeout or an unclear answer is reconciled by reading the subscription from Creem before anything else is tried;
   - a paid purchase not yet redeemed blocks a change ("finish that first");
   - each new claim stores its exact product, and reuse needs the same tier, interval and product.
10. **Products are a history, not two columns.** `plan_products` (product id, tier, interval, cents, currency, `retired_at`) maps every product ever sold to its tier.
    - Adding a product checks it against Creem (`GET /v1/products`): test mode, active, recurring, period, currency, price.
    - A retired product keeps its mapping, so its subscribers, resyncs and pending claims still work.
    - Pro's env products are the default rows when none exist.
11. **Catalog edits are admin actions:**
    - signed cookie, same origin, bounded input, escaped HTML;
    - a reason, plus before and after values in the audit row, in the same batch as the change;
    - the tier id and both languages validated.

    The admin is test mode only, as today.
12. **Tests for the failure paths:**
    - an old verifier reading a token with `tierId`;
    - a Free app with the sidebar making no cloud request;
    - stale, empty, malformed and bilingual catalogs;
    - the 0006 migration on populated rows;
    - concurrent changes, a timeout after Creem charged, yearly to monthly refused;
    - a cross-origin admin write refused;
    - Creem's test mode for a real change.

## The upgrade prompt (asked while this was being built)

> i also want an easy way so that i can set things like , when they hit X (like 40usd, i can control that number) prompt them to upgrade because they reach the limit

- **Each tier gets `prompt_micros`,** set in the admin's Plans page: "ask them to upgrade at $X this month". Empty means never. It's separate from the hard limit (`guard_micros`).
- **The relay tells the app on its answers.** It reads the period's spend in parallel with the provider's call (never before it, and not awaited before the provider answers). The answer then carries `x-terno-hint: upgrade` when all of these hold:
  - the spend is at or past the tier's prompt amount;
  - a higher tier is offered;
  - upgrades are possible for this subscription.

  No header otherwise. The SDKs ignore it.
- **The app:**
  - `relayFetch` sees the header and tells Pro (`access.hint("upgrade")`);
  - Pro marks the suggestion for the current period and publishes it;
  - the window shows a calm prompt above Rules, in the sidebar box's place, styled like it: "You've used a lot of Terno AI this month" / "{name} gives you more." / "See {name}" opening My Account. It's dismissable, and a dismissal holds until the next month.
  - At the hard limit, the pause note offers the same upgrade.
- **Tests:**
  - the header appears only past the amount with a higher tier offered;
  - the provider's call isn't delayed by the spend read;
  - the app's prompt shows once, is dismissed for the period, and opens My Account.

## Built

**Server** (a53e048a7):

- Migration 0006: `plan_tiers` (rank, offered, `guard_micros`, `prompt_micros`, JSON copy), `plan_products` (every product ever sold, `retired_at`), `tier_changes` (the one-open-change lock), `claims.tier`/`product`, `subscriptions.tier`.
- `catalog.ts`: the catalog read once per request, with the default Pro from env when no row exists; `GET /v1/plans?lang=`.
- Checkout by tier on the revision shown; the guard reads the tier's limit; the relay's `x-terno-hint: upgrade` past the prompt amount, read beside the provider call.
- `POST /v1/subscription/change` through Creem's upgrade API, settled from Creem, never charged twice.
- The admin's Plans page: tiers, products checked against Creem, every save logged with before and after.

**App** (92a88cbbd):

- The token says how a Creem subscription is billed (`interval`, optional), so the upgrade is offered in that interval.
- `ProOffer` is `{ available, tiers, revision }`; `Plan`'s Pro adds `tierId`, `name` and `interval`; `PlanState` adds `upgrade` and `suggestUpgrade`.
- The backend reads the plans (`plan.catalog`) only when setup's Pro step or My Account opens, at most hourly and per language, with one read shared by every caller. A failed read keeps the last for five minutes. It never reads at launch or without a server. A hint or a pause also reads them when due, so the prompt and the note can name the plan up.
- A checkout sends the tier and revision and refuses a server that sells another tier. `offer_changed` reads the plans again and says "Terno's plans just changed".
- `plan.change` verifies and keeps the new token and lifts the pause.
- The relay's hint is kept at most hourly. It lapses after a week without one, and a dismissal holds for 30 days.
- Web:
  - a plan choice (cards) above Monthly | Yearly in setup and My Account, shown only with two or more plans;
  - the chosen plan's benefits;
  - "Get more with {name}" with the charge said before Upgrade;
  - the sidebar prompt in the offer's place;
  - the AI pause note's link.
- Strings in en and es.
- Tests:
  - backend `plan.test.ts` (catalog rules, checkout by tier, stale revision, upgrade, yearly, hint);
  - relay hint (`contract.test.ts`);
  - web units;
  - e2e `pro-offer.spec.ts` (Pro+ chosen, bought as Pro, prompted, upgraded);
  - the My Account baselines updated (they predated plan 307's approved layout).

## Codex code review (2026-11-28)

Twelve points. Ten were fixed, each with a regression test; two were left, with reasons.

1. **An upgrade or checkout could charge at a price the window didn't show.** The window now sends the revision it rendered and, for an upgrade, the interval whose price it showed. The server refuses another interval before anything is charged.
2. **An unanswered Creem call could be tried again while its charge was still unknown.** The lock now stays open until Creem's word settles it:
   - a timeout or 5xx that leaves the old product keeps it locked;
   - a stale lock is released only when Creem can be read, never on a failed read;
   - Creem's own 4xx refusal charged nothing, so it's released and said at once.
3. **A change could act on a subscription another change had just moved.** Under the lock, the subscription is read again (tier, Creem's `updated_at`, status) before Creem is called. Settling an earlier open change answers success only for the same target.
4. **The revision was a timestamp.** It's now a `plan_revision` counter, bumped in each edit's own batch (in migration 0006, which hasn't shipped yet).
5. **Not fixed: a price edited inside Creem behind the catalog.** Prices live in Creem, and the owner's rule is that a new price is a new product (see "Creem's change API"). The admin checks every product's price when it's added.
6. **A resync read before an upgrade could put the old tier back.** Tier and interval now move only on a Creem read as new as the stored one, or fill in a value never set.
7. **A pause outlived a plan change.** Any tier change seen in a verified token (an upgrade here, or a refresh after one made on another Mac) lifts the pause.
8. **The limit was read before the reservation.** It's now read inside the reservation's SQL, by the subscription's tier, with the catalog's value as the fallback.
9. **An expired paid claim blocked upgrades.** Only a paid claim that can still be redeemed blocks one now.
10. **After a rollback, the app kept a newer server's plans.** A `not_found` from `/v1/plans` restores the built-in Pro. An unreachable server keeps the last read.
11. **Not fixed: a pre-308 app's fixed $15.** There are no installed users yet (the owner, 2026-11-23). Changing Pro's own product, or taking it off sale, is the owner's deliberate act.
12. **The prompt's dismissal followed the install across periods and accounts.** A dismissal now lasts until the month's period end (at most 30 days). A hint is kept only for the account it was heard under, and another account starts clean.

## The Plans page in plain words (the owner, 2026-11-29)

> i dont understand those pages, please make them more intuitive and easy to use and understand, like wth is 'rankk'

Each plan is now a card that answers the owner's questions directly:

| Line | What it says |
| --- | --- |
| Price | "$15 a month or $144 a year" |
| AI allowance | "up to $50 of AI per subscriber each month" |
| Upgrade nudge | "after $40, they're asked to move to a bigger plan", or "Never" |
| Customers read | the words the app shows |
| On sale / Not on sale | its state, with **Start selling** or **Stop selling** |

A plan that can't be sold yet says what's missing ("add a price and its name in Spanish").

- **No jargon.** The page never shows rank, tier, offered or guard.
- **Order.** Plans are listed smallest to biggest, and **Move up** / **Move down** set the order. The stored rank is spaced again on every move.
- **Changes.** Each change is its own small form ("Change the price", "Change the AI allowance or the upgrade nudge", "Change what customers read") and its own action: `plan_ai`, `plan_words`, `plan_sale`, `plan_move`, `product_add`, `product_retire`.
- **New price.** Creem's steps are written out, and the prices on sale now come first, each with **Stop selling this price**.
- **Add a plan.** It takes a name (English, and Spanish if different) and an allowance. Its code comes from the name (Pro+ → `pro_plus`) and never changes. A new plan starts off sale, at the bottom of the list.
- **Note for the log.** Optional. Every change is still logged with its before and after.
- **Dark mode.** Primary buttons get dark text on the light blue, so the label reads.

## A changed plan, settled in place (the owner, 2026-11-29)

> if it says 'look them over and try again' we should just update them in place, not say this BS that doesn't help

The window now sends the price it showed, along with the plans' revision. When the server refuses a checkout or an upgrade because the plans changed, the app reads them again and the window updates in place:

- **The plan is still sold at the price shown:** it goes on at once with the new revision, and nothing is said.
- **The price changed:** nothing is bought or charged, and the one fact is said ("Pro+ now costs $35 a month.").
- **The plan was taken off sale:** "Pro+ isn't sold any more."
- **The server refuses a second time, or the plans can't be read:** it's said as the server not answering. A stale plan is never retried in a loop.

"Terno's plans just changed. Look them over and try again." is gone, in both languages.
