# Plan 461: Pro yearly on the iPhone, at $94.99

## The request

> i want to update our prices to be 11.99, also for apple and from creem, we will eat the 15% commision, annual plan will be 94.99.

Asked in plan 459 (2026-12-14): "The iPhone sells Pro monthly only. Should the phone also sell yearly at $94.99?" The owner: "Add yearly too". Then: "ok so build it".

## What exists

- **App Store Connect** (plan 372): the group "Terno Pro" (22691912) holds one auto-renewable subscription, `app.terno.pro.monthly` (6846011084), level 1, $11.99 since plan 459. It's "Missing Metadata" (no review screenshot yet).
- **The server** knows one Apple product, `APPLE_PRO_PRODUCT` (`cloud-protocol`):
  - `POST /v1/apple/claim` makes a claim for it (`interval 'month'`, `product`), and offers a pending claim under a day old again, whatever it sells;
  - `ours(tx)` takes a transaction only for that product;
  - the subscription row is written with `interval 'month'` always. **A yearly row would then get one $50 AI guard for its whole year:** `budgetOf` cuts a period into months only for `interval = 'year'` (plan 307).
  - The admin tells Apple purchases apart by `claim.product === APPLE_PRO_PRODUCT`.
- **The backend** (`pro.ts`): `applePrepare()` takes nothing, posts the claim, refuses a `productId` other than the monthly one, and keeps the claim as monthly.
- **The shared flow** (`packages/client/src/apple-purchase.ts`): `APPLE_PRO_PRODUCT_ID`, `load(id)` reads one product, `buy()` buys what `prepare` returned. Its state has one `product`.
- **The phone** (plan 421): `ProOfferPage` with a dock of buttons, in setup (`pro-step.tsx`) and Settings (`app/settings/pro.tsx`). Get Pro shows StoreKit's `displayPrice` ("Get Pro · {price} a month"), and the terms line under it says "Terno Pro, {price} a month, renews automatically…". The page never scrolls at the default text size: the pains give way as the dock grows (`painsThatFit`).
- **StoreKit's module** (`terno-iap`) gives `id`, `displayName`, `displayPrice`, and the period. Not the number.
- **The desktop** (plan 307) has the model to follow: a Monthly | Yearly segmented choice, Monthly first, "Save $48.89" quiet beside Yearly, the button "Get Pro · $94.99 a year", and "$7.92 a month, billed yearly" under it.

## Design

### 1. App Store Connect

Through the API with the team key, as plan 372 and 459 did:

- `app.terno.pro.yearly`, "Terno Pro Yearly", in the same group, `ONE_YEAR`, **level 1, beside monthly** (the same service at another length: Apple makes a change between them a crossgrade that takes effect at the next renewal). Family Sharing off, App Store only.
- Its display name and description, as the monthly one's, in en-US, es-MX and es-ES.
- The US $94.99 point and Apple's equalized point in every other territory; available everywhere.
- It stays "Missing Metadata" until its review screenshot goes up with the monthly one's (from a TestFlight build).

### 2. Protocol (`cloud-protocol`)

- `APPLE_PRO_PRODUCTS = { month: "app.terno.pro.monthly", year: "app.terno.pro.yearly" }` and `appleIntervalOf(productId): ProInterval | null`. `APPLE_PRO_PRODUCT` goes; every use names one of these.
- `appleClaimRequest` gains `interval?: "month" | "year"`. None said is monthly: a phone from before this plan buys what it always did.

### 3. Server (`apps/cloud`)

- **The claim:** made for the interval asked, its `interval` and `product` stored. A pending claim is offered again only when it sells the same product, as Creem's are (plan 308). The answer's `productId` is that product.
- **`ours(tx)`:** this bundle and either product.
- **The row's interval follows the transaction's product**, on insert and on every update (a crossgrade changes the product under the same original transaction). So a yearly row's AI guard runs by month (`budgetOf`), the entitlement says `interval: "year"`, and the admin shows Yearly.
- **The admin's Apple checks** use `appleIntervalOf(claim.product) !== null`.
- No migration: `claims.interval`, `claims.product`, `apple_claims.product_id` and `subscriptions.interval` exist and hold free values.

### 4. Backend (`packages/backend`)

- `plan.applePrepare({ interval? })` (none: monthly). The claim is posted with it; an answer whose `productId` isn't that interval's product is refused (StoreKit would sell what the screen didn't show). The claim is kept with its interval.
- The dev stand-in sells both, by the same rule.

### 5. The shared flow (`packages/client`)

- `APPLE_PRO_PRODUCT_IDS` (the same two ids; the package doesn't depend on `cloud-protocol`, and a test checks they match).
- `load()` reads both products. State: `products: { month, year }` (each a `StoreProduct` or null) and `missing` (no monthly: nothing is sold).
- `buy(interval)`: prepared for that interval, StoreKit's sheet for the product the server named.
- `StoreProduct` gains `price` (StoreKit's decimal, as a string) and `currency` (its ISO code), so the saving and a month of the year can be said in the store's own currency.
- `applePrices(products, locale)`, framework-free: the two `displayPrice`s, the saving (twelve months less a year, `Intl` in the store's currency, none when it isn't cheaper or the currencies differ) and a month of the year, to the cent. Yearly is offered only when StoreKit has both.

### 6. StoreKit's module (`terno-iap`)

`product(id)` also gives `price` (`product.price` as a string) and `currency` (`product.priceFormatStyle.currencyCode`).

### 7. The phone's offer (setup and Settings alike)

- **One component, `IntervalChoice`**, above Get Pro in the dock, only when yearly is sold: a segmented Monthly | Yearly in the phone's palette, 44 pt to the touch, "Save {amount}" quiet beside Yearly, Monthly chosen first (the desktop's rule). VoiceOver hears it as two radio buttons, "Yearly, save $48.89", the chosen one selected. Locked while a purchase runs.
- **Get Pro:** "Get Pro · {price} a month" or "Get Pro · {price} a year".
- **The terms line** (App Store 3.1.2: name, length, price, renewal): monthly as today; yearly "Terno Pro, {price} a year ({month} a month), renews automatically. Cancel anytime in your Apple Account's subscriptions." The month of the year sits in this line, not in a line of its own, so the dock grows by the choice alone.
- **The page still never scrolls at the default text size:** the dock is measured, and the pains give way (`painsThatFit`, as now).
- i18n in en and es: `mobile.pro.interval.month`, `mobile.pro.interval.year`, `mobile.pro.offer.termsYearly`; `pro.getYearly` and `pro.interval.save` are the desktop's.

### 8. StoreKit test configuration

`Terno.storekit` gains the yearly product at 94.99, level 1, so the simulator sells both.

## Tests

- `cloud-protocol`: `appleIntervalOf`.
- `apps/cloud` (Miniflare, `apple*.test.ts`):
  - a yearly claim stores `year` and the yearly product, and answers its id; no interval is monthly;
  - a pending monthly claim isn't offered again for yearly, and the other way round;
  - a yearly transaction is taken, its row is `interval 'year'`, its guard runs by month, and its entitlement says yearly;
  - a crossgrade (the same original transaction, the yearly product) moves the row to yearly; another bundle or product is still refused.
- `packages/backend` (`plan.test.ts`): `applePrepare({ interval: "year" })` posts it, keeps the claim yearly, and refuses an answer for the other product.
- `packages/client` (`apple-purchase.test.ts`): both products read, `buy("year")` buys the yearly product, `applePrices` (the saving, a month, currencies that differ, a year that isn't cheaper, yearly missing).
- `apps/mobile`: `IntervalChoice` (shown only with both, locked while buying, its labels); the offer's button and terms follow the choice, in setup and Settings.
- **Looked at:** a Release build on the simulator with the StoreKit configuration, setup's and Settings' offer in Monthly and Yearly, at the default text size and a large one.

## Performance and resources

Two StoreKit product reads in parallel where one was, only while an offer screen is open. Nothing at rest.

## Out of scope

- Android (no in-app purchase yet).
- Moving an existing Apple subscriber between monthly and yearly from Terno: Apple's own subscription settings do it.
- The review screenshots: taken from a TestFlight build with the first submission.

## Revisions after the Codex review and Neon's

Codex (GPT, read-only, against the code at `86e0b1b50`) gave twelve points and Neon (Gemini 4) seven. What changed:

1. **The interval goes end to end** (Codex 1, Neon 6): `plan.applePrepare` takes `{ interval? }` (strict), the handler passes it on, `appleVia.prepare(interval)`, `flow.buy(interval)` and `appleAct(flow, "buy", interval)`. The phone's test presses Yearly and checks that the backend was asked for `{ interval: "year" }`.
2. **The interval is one of Apple's facts, not a column written beside them** (Codex 2, Neon 5). §3 said the row's interval follows every transaction, but a late monthly transaction after a yearly renewal would have moved the row back. `AppleFacts` now holds `interval`. `nextApple` moves it only with the period it accepts: a first purchase, a renewal, or a resubscription. It's in `same`, in the batch's guard (`holding`) and in the conditional UPDATE.
3. **A crossgrade is two events** (Codex 3): `DID_CHANGE_RENEWAL_PREF` carries the current transaction, so the period, the interval and Pro's window stay as they are. The renewal on the other product moves them. Both directions are tested. Both products are at level 1 in group 22691912, checked through the API after creation.
4. **A newer purchase after a refund replaces the period whole** (Codex 4): before, a monthly resubscription after a refunded yearly kept the refunded year's end, so Pro ran to it. Now a newer purchase that clears a refund takes its own dates and interval. This was a bug before this plan too, but only yearly makes the new period end sooner. The test fails without the fix.
5. **Restore sends the transaction first** (Codex 5): Restore used to make a purchase first, and the server refuses that (`already_subscribed`) for an account that already pays. So the very subscriber restoring got `later` forever. Now the backend submits, and makes a purchase only when the server says it has no home for the transaction (`not_found`). That purchase is for the product the transaction names, read unverified from its payload only to choose. The test fails with the old order.
6. **Restore's fallback claim is the same product's** (Codex 6): the server prefers this install's pending claim for the transaction's product, then the newest. Paying a claim writes the product and interval actually bought. The dev stand-in now answers as the Worker does (a pending purchase of this install's, else the held session's account, else `not_found`), and takes the account's own restore with its session.
7. **Not changed: Apple's billing retry beside a web checkout** (Codex 7). After Apple's grace runs out, the server allows a Creem checkout while Apple may still recover the renewal. This was already so for monthly, and this plan doesn't make it more likely. It belongs with plan 372's one-subscription rule, not here.
8. **Deployment order** (Codex 8): deploy the server before the phone build that sells yearly. Once the yearly product exists, a subscriber can switch to it in iOS Settings even on an old app, and that build sends the renewal to the server. The old server refuses it and the phone finishes it. The new server takes it.
9. **The stand-in models yearly** (Codex 9): a claim for the length asked, a 365-day period for a yearly one, `store: "apple"` on every start (the redeem path left it out).
10. **The admin says the App Store row's length** (Codex 10): "App Store · yearly · Sandbox". The test's bad-product transaction is now a made-up id, not the yearly one.
11. **Products in one request, checked, in the storefront's money** (Codex 11, Neon 4 and 5):
    - `AppleStore.products(ids)` replaces `product(id)`: one `Product.products(for:)`, so one timeout can't hide Yearly alone.
    - Each product is taken only with its id and a one-month or one-year period. A yearly product missing or set up wrong leaves monthly sold, and `buy("year")` is refused without one.
    - The native module gives `price` as `NSDecimalNumber.stringValue` (never `.formatted()`), `currency`, and the storefront's `locale` (BCP 47).
    - `appleYearlySums` formats in that locale and currency with the currency's own minor unit (JPY has none), not the app's language and not "to the cent". It gives nothing when the numbers are missing, the currencies differ or yearly saves nothing.
12. **The dock** (Codex 12, Neon 1, 2, 3 and 7):
    - Equal halves, with "Save {amount}" stacked under "Yearly" as a caption, not beside it.
    - Both lengths' terms are laid out in one row, the unchosen one unseen and hidden from VoiceOver. The dock is as tall as the taller one, so switching never moves the button or makes a pain give way.
    - Yearly terms read "{price} billed yearly ({month} a month)", with a plain fallback when a month can't be worked out (`mobile.pro.offer.termsYearlyPlain`).
    - The existing `pro.interval.*` keys are reused, not new `mobile.pro.interval.*` ones.
    - The radios say `checked` and `selected`.
    - While Restore runs, the choice and Get Pro stay, not pressable, rather than leaving the dock.
- Not done from §5: a test that the client's ids match the protocol's. `packages/client` doesn't depend on `cloud-protocol`; both lists sit side by side with a comment naming the other.

## Live

- App Store Connect, 2026-12-14: `app.terno.pro.yearly` (6847378041), "Terno Pro Yearly", group 22691912, level 1, `ONE_YEAR`, Family Sharing off, App Store only, multi-seat off (the API made it on, with Business and School markets, so it was patched to match monthly). en-US, es-ES and es-MX as monthly's. Monthly's 175 territories plus new ones. US $94.99 (proceeds $80.74) and Apple's equalized point in all 175 (CAN 129.99, GBR/DEU/ESP 99.99, MEX 1999, JPN 15000). "Missing Metadata" until the review screenshot.

## Codex code review

Codex reviewed the two commits (48799cd4d, e8f4e279a) and gave eleven findings. Each fix below has a regression test that fails without it, unless the entry says otherwise.

1. **A refund arriving after the monthly resubscription revoked the paid month** (high). A monthly purchase that ends before the refunded year was ignored, so the late REFUND then revoked the whole row. Apple's periods are now ordered by purchase date, then by end: a later purchase is the period held even when it ends sooner. An earlier purchase never comes back over it. The same purchase ending later is an extension.
2. **The refunded year sent again by the phone came back over the month** (high): fixed by the same ordering. The phone's own clock no longer lets an older purchase through on its longer end.
3. **A Restore the server links straight to the held account left Terno AI off**: no claim started, so plan 344's consent never applied. After any App Store transaction that makes Pro active, Terno AI is now on, unless the user turned it off. This is the same rule as a restore by code.
4. **A late monthly word about a row already yearly paid the monthly claim**: the fallback claim and the claim's recorded product now follow the period the row accepted (`next.interval`), not the incoming transaction's product.
5. **The unchanged-row path said it held when the row had moved**: a guarded proof reissue could miss, and `active` came back without the proof. The batch now begins with a `SELECT` over the same guard, and a miss is retried. *No regression test:* it needs a write between the read and the batch, and the Worker harness can't interleave one.
6. **A product without a subscription period was sold as one**: `soldAs` now requires exactly one month or one year. `buy("year")` also needs monthly sold, as the offer does.
7. **The SE (375 × 667)**: checked on the simulator (below).
8. **The stand-in's periods**: an owner's renewal (a crossgrade's too) moves its subscription. A start uses the transaction's own end, not a fresh 365 days.
9. **The dock still collapsed when Pro or a paid purchase arrived during Restore**: the screens remember whether Get Pro showed as Restore started, and keep it until Restore ends. One that wasn't showing doesn't appear.
10. **The same-account Restore test accepted any final answer**: it now asserts `active`, that the session went with the request, and that a yearly renewal then reaches the plan.
11. **The preference tests carried no other product**: the renewal fixture takes `product` and `next` (`autoRenewProductId`), and each direction names the other product.

## Looked at

- A Release simulator build of e8f4e279a, made from a separate worktree because the shared checkout held another session's native work. Two worktree-only patches, never committed: the staging server, and StoreKit's two products as a fixture. Prebuild doesn't put `Terno.storekit` in the scheme, so a command-line build gets no prices. On an iPhone 17 (402 × 874), setup's Terno Pro step at the default text size:
  - Monthly chosen: Monthly | Yearly ("Save $48.89" under Yearly), "Get Pro · $11.99 a month", the monthly terms. One pain fits.
  - Yearly chosen: "Get Pro · $94.99 a year" and "Terno Pro, $94.99 billed yearly ($7.92 a month), renews automatically…". The button, the terms and the links don't move.
- **Open: the iPhone SE (375 × 667).** The device tools don't offer an SE or a 16e simulator on this machine, so it wasn't seen. Measured on the iPhone 17, the title, sample rows and card take about 312 pt, and the dock about 310 pt. On the SE that comes to about 690 pt of 667, so setup's page would scroll by a line or two at the default text size, which breaks plan 421's no-scroll rule there. Before this plan, the dock was about 60 pt shorter and fit. This needs a compact layout on short screens, and that's a design decision for the owner (Codex review, 7).
- Not seen: a larger text size, Spanish, and Settings' copy of the offer. Settings shows the same `OfferBuy` under a shorter dock.
