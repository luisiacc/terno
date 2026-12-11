# Plan 372: Pro through Apple (and Google) on the phone

## The request

Owner, plan 370 (2026-12-10): "we'll need to allow buying pro with apple and google thru their platforms, we'll just add the 15% on top." Owner, 2026-12-11, through AskUserQuestion: "Build it all, incl. product" (the App Store subscription product too, in their browser, pre-authorized).

## What exists

- **Pro is sold by Creem today** (plans 298, 307, 308). The flow:
  - the app asks Terno's server for a checkout (`POST /v1/checkout`), which makes a **claim** bound to the install;
  - the person pays in the browser;
  - the server learns of the payment from Creem's webhook and resync, and writes a `subscriptions` row (`source = 'creem'`);
  - the app's code sign-in moves the paid claim to the Terno account;
  - plan 344: a paid claim starts Pro by itself once there's an owner.
- **Entitlements** are minted from `subscriptions` (`apps/cloud/src/pro.ts`), whatever the source. `grant` (plan 301) is the second source, so a third fits the same table.
- **The phone** has My Account (plan 380 §3). It never opens a checkout: the backend refuses `plan.checkout` and `plan.portal` on the phone (plan 380, Neon's review 10), as App Store guideline 3.1.1 requires.

## Design

### 1. The product (App Store Connect)

- **One auto-renewable subscription:** "Terno Pro", monthly, in a group "Terno Pro".
- **Price.** $15 plus Apple's 15% is $17.25. The nearest US price point at or above that is $17.99, and other storefronts follow Apple's equalization.
- **No trial** (the owner's pricing: no trial). The product id is `app.terno.pro.monthly`.
- **Who does it.** It's created in the owner's browser, which the owner pre-authorized. If the Paid Applications agreement isn't active, that's a legal agreement: it stops and goes to the owner.
- **Yearly** can follow the same way; it's not in this plan.

### 2. Buying on the phone (`expo-iap`, StoreKit 2)

- **My Account on Free** shows Pro's offer, as the desktop's plan group does: what Pro adds (the six lines), "Get Pro · $17.99 a month" in the store's own localized price, the terms line, and Restore Purchases. The Terms and Privacy links are App Store requirements for a subscription (3.1.2).
- **A purchase is bound to a claim, as on the desktop.**
  1. The phone asks Terno's server for an Apple claim (`POST /v1/apple/claim`, install-authenticated). The answer is a UUID.
  2. StoreKit buys with that UUID as `appAccountToken`.
  3. The signed transaction (JWS) goes to `POST /v1/apple/transactions`. The server verifies it, finds the claim by `appAccountToken`, and writes the subscription. From there it's the desktop's flow: a paid claim starts Pro by itself once the phone has an owner (plan 344), or a code sign-in moves it to another Terno account.
- **Every transaction is finished only after the server took it.** The transaction listener (`Transaction.updates`) sends any unfinished transaction at start and on each update: a renewal, a purchase approved later (Ask to Buy), a purchase from another device on the same Apple ID.
- **Restore Purchases** syncs StoreKit (`AppStore.sync`) and sends the current entitlements' transactions.

### 3. The server (`apps/cloud/src/apple.ts`)

- **Verification.** A transaction's JWS is verified offline:
  - the x5c chain to Apple Root CA G3, which is pinned in the code;
  - the leaf's signature over the payload;
  - the bundle id `dev.terno.mobile`, the product id, and the environment (Sandbox for TestFlight, Production).
  - No App Store Server API key is needed for this.
- **The subscription row.** `source = 'apple'`, keyed by `originalTransactionId`. It records `period_end = expiresDate` and `eligible_until` with the same grace as Creem's. `revoked` is set when Apple says `revocationDate` (a refund).
- **App Store Server Notifications V2** (`POST /v1/apple/notifications`) are verified the same way. They update the row on a renewal, an expiry, a refund or a billing retry. The URL is set in App Store Connect with the product.
- **Schema.** The schema changes only in shape: `subscriptions` gains `apple_original_tx` (unique, nullable), and an `apple_claims` table maps an `appAccountToken` to its claim. `source` is a descriptive value: the store checks what it writes (plan 267), so `'apple'` needs no CHECK change.

### 4. Managing it

- **A purchase made through Apple** is managed on Apple's page: My Account's "Manage Subscription" opens iOS's own sheet (`showManageSubscriptions`).
- **A purchase made on terno.app** names no website: "Your subscription is managed where you subscribed." (plan 380).
- **Which is which.** The entitlement says where Pro was bought (`PlanState.plan.store: 'apple' | 'web' | null`), from the subscription's source.

### 5. Google Play

The same shape with Play Billing (`expo-iap` covers both): a `purchaseToken` verified through the Google Play Developer API, which needs a service account. The product and the service account are the owner's Play Console setup, so Google follows once the Android build exists (plan 376's leftovers). This plan builds Apple; it leaves the server's source and the phone's purchase code ready for a second store.

## Tests

- **Server:**
  - the JWS chain verifies with Apple's own test vectors (a fixture chain built in the test, its root pinned for the test);
  - a wrong bundle, product, environment or signature is refused;
  - a claim moves to paid once;
  - a renewal notification extends `eligible_until`; a refund revokes;
  - a transaction replayed for another claim is refused.
- **Phone, unit:**
  - the purchase controller: a claim, then the purchase, then the server, then finishing the transaction;
  - an unfinished transaction is sent at start;
  - cancelled and pending (Ask to Buy) say what happened.
- **TestFlight:** a sandbox purchase is the owner's to make, with their sandbox tester. Agents never buy.

## Perf and resources

- The transaction listener is StoreKit's own: no polling.
- The offer's price is read when My Account opens.

## Out of scope

- Yearly on the phone.
- Google Play's server verification, until the Android build (§5).
- Promotional offers.
- Family Sharing: off, since Pro is one person's.

## For the owner

- **The Paid Applications agreement and banking/tax in App Store Connect,** if they aren't active.
- **A production deploy** of the Pro server, which carries the Apple routes, the migration, and the phone's Google client among the accepted audiences (plan 380).
- **A sandbox purchase** on TestFlight.
