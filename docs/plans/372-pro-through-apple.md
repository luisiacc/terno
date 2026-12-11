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

## Revisions after Neon's review

Neon read the plan against the code and made 12 points. All 12 are taken.

1. **Sandbox on the production server.**
   - Production accepts a Sandbox transaction only while `APPLE_ALLOW_SANDBOX=1` is set, which covers App Review and TestFlight.
   - Such a row is stored with `store_env='sandbox'`, and its AI guard is $1.
   - Staging accepts only Sandbox.
   - Both notification URLs (Production and Sandbox) are registered.
2. **The backend's ProService talks to the server.**
   - Two new RPCs: `plan.applePrepare` (`→ {appAccountToken, productId}`) and `plan.appleSubmit({jws, restore?})` (`→ {finish, state}`).
   - `POST /v1/apple/claim` returns `{claimId, claimSecret, appAccountToken, productId}`.
   - A claim's `checkoutUrl` becomes optional in `record.ts`.
3. **One App Store subscription belongs to one Terno account.**
   - A second account trying to take it gets `409 already_linked`, and My Account says: sign in to the Terno account that has it.
   - Renewals for the original subscription still update the row.
   - Restore on a new install works when it is signed in to that account.
4. **The verifier.**
   - It is a small DER/X.509 checker over WebCrypto (`apps/cloud/src/apple/x509.ts`). It checks:
     - Apple's two certificate OIDs and `cA` in BasicConstraints;
     - that `alg` is ES256;
     - that the root's bytes match Apple Root CA G3, pinned;
     - the certificates' dates against the payload's `signedDate`.
   - It turns ECDSA signatures from DER into P1363 form.
   - Updates move forward only, by `signedDate`. A refunded transaction id stays refunded.
   - Without the App Store Server API, a missed notification isn't repaired; that resync is a follow-up.
5. **Notifications V2.**
   - The payload's two nested JWSs are verified.
   - `notificationUUID` is deduplicated in `webhook_events`, in the same batch as the change it makes.
   - `TEST` answers 200.
   - How each notification maps:

     | Notification | Result |
     | --- | --- |
     | `SUBSCRIBED`, `DID_RENEW` | active, or `scheduled_cancel` when auto-renew is off |
     | `DID_CHANGE_RENEWAL_STATUS` | toggles between those two |
     | `DID_FAIL_TO_RENEW` | `past_due` until Apple's grace end, or until the period end |
     | `GRACE_PERIOD_EXPIRED`, `EXPIRED` | expired |
     | `REFUND`, `REVOKE` | revoked, with that transaction id |

   - A newer transaction on a resubscription clears the revocation.
6. **Every place that reads `source`.**
   - `mint()` gives an `interval` for every paid source.
   - The desktop's My Account shows "Managed in Apple Subscriptions" in place of the Creem portal when the store is Apple.
   - The admin's pages, actions, `needsLook` and usage reads learn the `apple` source and can search by the original transaction.
7. **The migration.**
   - `apple_original_tx` and `store_env` are plain columns, plus a partial unique index.
   - The table `apple_claims (app_account_token PK, claim_id UNIQUE, product_id, created_at)`.
   - The claim route is throttled per install, and a recent pending claim is reused.
8. **Where the store is recorded.**
   - The entitlement payload gets an optional `store` (`web` | `apple`, checked in code). For an old token, the snapshot infers `web` when there is an `interval`.
   - `CLOUD_ROUTES` and `CLOUD_ERRORS` get the new routes and `already_linked`.
9. **The offer.**
   - It shows the 3.1.2(c) terms: the title, "1 month", StoreKit's `displayPrice` largest, the auto-renew and cancel terms, and the Privacy and Terms links.
   - It keeps `pro.buy.ai`.
   - It follows `proOfferEligible`, and never shows in the demo.
   - The price formula is $15 / 0.85, which rounds to the $17.99 tier.
10. **Transactions on the phone.**
    - `Transaction.unfinished` is drained and `Transaction.updates` is followed at the app's root.
    - `AppStore.sync` runs only on Restore.
    - A transaction is finished on a final answer: 200, a duplicate, `already_linked`, or revoked.
    - A transaction is kept and retried on the next wake after a network error or a 5xx.
11. **A local Swift module.** `apps/mobile/modules/terno-iap` is a thin StoreKit 2 Expo module (like `terno-sqlite`), used in place of expo-iap, with a `.storekit` configuration for the simulator.
12. **More tests.** Neon's cases are added:
    - an OID refused;
    - an old leaf valid at its `signedDate`;
    - a replay after a refund;
    - auto-renew turned off;
    - notifications out of order;
    - a duplicate UUID;
    - `already_linked`;
    - a resubscription;
    - admin and desktop with `apple`.

## Built

Built on `t3/apple-pro-subscriptions`, 2026-12-11, in six commits: the server (`feat(cloud)`), the backend (`feat(backend)`), the desktop (`feat(web)`), the purchase controller (`feat(client)`), the phone (`feat(mobile)`) and this section.

### What landed

- **The server (apps/cloud).**
  - The verifier is a folder, `src/apple/`, not one `apple.ts`:
    - `der.ts`: strict DER;
    - `x509.ts`: certificates, and ECDSA from DER to P1363;
    - `root.ts`: Apple Root CA G3, copied from macOS's system roots, with its SHA-256 checked in a test;
    - `jws.ts`: ES256 only, an x5c of exactly 3, the root's bytes pinned, Apple's two OIDs, `cA` on the intermediate, the dates at `signedDate`;
    - `state.ts`: revision 5's mapping, pure;
    - `routes.ts`: the three routes.
  - `APPLE_TEST_ROOT` swaps the pinned root for a test chain, and only in `dev` (`configProblem` refuses it elsewhere). `APPLE_ALLOW_SANDBOX` must be `0` or `1`.
  - Migration `0011_apple.sql` adds two columns, a partial unique index and `apple_claims`, nothing else.
  - The subscription row:
    - Its id is `apl_<originalTransactionId>`. Its `creem_updated_at` holds the newest Apple `signedDate`, which is what "forward only" compares.
    - For an Apple row, `eligible_until` is the authority: the window stored with Apple's last word, or 0 while suspended or revoked.
    - Writes are compare-and-set over the row as it was read, with any claim change in the same D1 batch, retried up to 4 times, then 503.
  - Ownership (revision 3):
    - A row already linked to an account refuses any other caller with `409 already_linked`, and still takes the word (a renewal sent from another install updates the row).
    - An unlinked row goes, in this order, to its own claim, the token's pending claim, or the install's newest pending Apple claim.
    - Another install's purchase that was never taken up goes to the account signed in on the install that sends it; without a session, that's `already_linked` too.
  - Notifications never link an account. They pay only a new purchase's own claim, found by its token.
  - The entitlement's `store` is `apple` for Apple rows and `web` for every other paid source.
  - A Sandbox row's AI guard is the smaller of $1 and its tier's guard.
  - The admin (revision 6):
    - shows "App Store · monthly · Sandbox";
    - searches by original transaction;
    - its End Pro and Undo work on Apple rows. Undo recomputes the window from the period end without Apple's billing grace, which Apple's next word restores.
    - It refuses Check with Creem on an Apple claim and gives an Apple claim from its stored row.
- **The backend.**
  - `plan.applePrepare` is refused unless `proOfferEligible`, and also in a demo and on a dev run's stand-in.
  - `plan.appleSubmit` answers `{finish, state}`:
    - `active` or `ended` (Pro now or not), `linked` (`409 already_linked`) and `refused` (a 400) finish the transaction;
    - `later` keeps it: unreachable, a 5xx, a 429, a 401, or a 404 (no purchase for it yet).
  - Restore first makes this install's Apple purchase ready if none is pending, so a transaction the server never heard of has a home.
  - Claims:
    - A claim's `checkoutUrl` is optional in `record.ts`.
    - An App Store claim that was made ready is not shown as a checkout waiting (`purchase.claim` stays `none`).
    - Wake-ups don't ask about it; only paid claims and checkouts are asked about.
    - The desktop's checkout never reuses it.
  - `Plan.store` is optional (`store?: "apple" | "web" | null`), so fixtures elsewhere didn't change. A token from before infers `web` from `interval`. An Apple subscription is never offered a Creem upgrade.
  - The test stand-in answers the Apple routes (without verifying anything) for the backend's tests.
- **The desktop.** My Account says "Managed in Apple Subscriptions" in place of Manage subscription when the store is Apple.
- **The purchase controller (`@terno/client/apple-purchase`).**
  - `createApplePurchase` handles Get Pro and Restore, one at a time.
  - `followTransactions` drains `Transaction.unfinished` and follows `Transaction.updates`, one transaction at a time. The host drains again on each wake.
  - `appleOffered` mirrors `proOfferEligible`, never in the sample mail or on the stand-in, and only where StoreKit is present.
- **The phone.**
  - `modules/terno-iap` is an Expo module in Swift. It's autolinked from `modules/`, so `package.json` doesn't change. It adds no entitlement (`Terno.entitlements` stays empty after prebuild).
  - It uses `purchase(confirmIn:)` on iOS 17 and later. `Transaction.updates` runs only while the root listens.
  - `StoreWatch` is the listener. It sits at the root for your mailbox only and drains on each return to the front.
  - My Account on Free shows:
    - the six lines and `pro.buy.ai`;
    - "Terno Pro", StoreKit's `displayPrice` in large figures, and "1 month, renews automatically";
    - "Get Pro · {price} a month" and Restore Purchases;
    - the renewal terms as the section's note, and Terms and Privacy rows;
    - what came of a purchase or a restore, said under the section.
  - Pro bought through Apple shows Manage subscription, which opens iOS's sheet.
  - `apps/mobile/storekit/Terno.storekit` is the local StoreKit configuration.

### Deviations

- The server's code is the `src/apple/` folder rather than `src/apple.ts`, and the x509 code is `src/apple/x509.ts` as planned.
- `Plan.store` is optional (see above).
- A transaction with no purchase for it yet (404) is kept, not finished. The next wake or Restore sends it again.
- Prebuild doesn't put the `.storekit` file in the scheme. For a simulator purchase, pick it in Xcode: Edit Scheme → Run → Options → StoreKit Configuration.
- Not done here:
  - the Codex code review (step 4);
  - the UI rating (plan 158);
  - screenshots of the phone's offer. I was told not to drive the simulator, so it was built but never opened.

### Tests run

- apps/cloud:
  - `apple-verify` (9), `apple-state` (13) and `apple` (14, on Miniflare) all pass, as does the Apple config case in `production-boundary`.
  - The whole suite: 370 of 372 passed on a machine at load 60–120. `admin` (a 30-second timeout) and `share-joining` (a timing assertion) failed there, and each passed when run alone.
  - `tsc` passes for both of the Worker's tsconfigs.
- `packages/backend/src/plan.test.ts`: 64 tests pass, 5 of them new. The backend's `cloud/` tests pass, and the backend typechecks.
- `packages/cloud-protocol`: tests and typecheck pass.
- `packages/client/src/apple-purchase.test.ts`: 11 tests pass. They caught a real bug: an optional call skipped sending a transaction.
- The desktop's `my-account-tab.test.tsx`: 5 tests pass, and the web app typechecks.
- The phone: both tsconfigs typecheck. `expo prebuild --platform ios --clean` works, and the Release simulator build succeeds (`BUILD SUCCEEDED`) with no warnings from the module.
- oxlint passes on every changed path.
- Failures that were already on the branch:
  - `packages/core` typecheck: `memory.test.ts` has no Node types;
  - `i18n/scan.test.ts`: hard-coded strings in `apps/site` and `apps/cloud/src/copy.ts`;
  - `backend/architecture.test.ts`: a global fetch in `apps/site/src/blog/posts-batch-3.ts`.

### For the owner

1. **App Store Connect agreements.** Sign the Paid Applications agreement and set up banking and tax, if they aren't active.
2. **The product.**
   - Create the subscription group "Terno Pro" and an auto-renewable subscription, `app.terno.pro.monthly`, of 1 month.
   - Price it at the $17.99 tier ($15 / 0.85).
   - Give it English and Spanish names and a review screenshot. Leave Family Sharing off.
3. **App Store Server Notifications V2.**
   - Production URL: `https://cloud.terno.app/v1/apple/notifications`.
   - Sandbox URL: the same while TestFlight builds point at cloud.terno.app (they do, in `app.json`). Use `https://cloud.staging.terno.app/v1/apple/notifications` only for a build pointed at staging.
4. **`APPLE_ALLOW_SANDBOX=1`** on production, for TestFlight and App Review. Sandbox rows are stored as `store_env='sandbox'` under a $1 AI guard.
5. **The App Store metadata:** a Terms of Use (EULA) link and the Privacy Policy link, as 3.1.2 asks.
6. **A production deploy** of the Pro server: migration 0011, the Apple routes, the `store` in entitlements. Then a phone build with the module (TestFlight). The desktop's "Managed in Apple Subscriptions" needs the desktop release that carries it.
7. **A sandbox purchase on TestFlight** with a sandbox tester: buy, Restore on a reinstall, cancel in Manage Subscription, and check that the renewal notifications arrive.
8. **Follow-ups:**
   - a resync through the App Store Server API, for a missed notification;
   - yearly on the phone;
   - Google Play.

## Revisions after Astra's review

Astra's security review (13 findings) changes the design in these places. The bar: nobody gets Pro without paying, nobody who paid loses it, and one subscription never double-bills or binds to two accounts.

1. **The purchase's own claim is kept.** The claim named by the transaction's signed `appAccountToken` stays the buyer's. Another install never takes it over, signed in or not (`409 already_linked`). The buying install proves it with its install credential, and an account it was redeemed to proves it with that account's session. Only a transaction with no claim of its own (no token, an unknown one, or this install's own void claim) falls back to this install's pending purchase, then to the account signed in here.
2. **A session is proven, never inferred.** `/v1/apple/transactions`, `/v1/apple/claim` and `/v1/checkout` take an optional `session` in the body. The server counts it only when it's live and bound to the install that sent it. The server no longer reads "the install's most recent session".
3. **One person, one store.** `/v1/apple/claim` refuses `409 already_subscribed` when that session's account already pays for Pro (terno.app or the App Store). `/v1/checkout` refuses the same when it pays through the App Store.
4. **Two clocks, and the facts the other columns don't hold.** Migration `0012_apple_facts.sql` adds one JSON column, `apple_facts`, which the Worker writes and checks (plan 267):
   - `grace`: Apple's billing grace deadline. It's kept until Apple changes it, the period renews, or the subscription expires or is revoked.
   - `txAt`: the newest phone transaction's `signedDate`. The phone's transactions compare against it. Notifications compare against `creem_updated_at`, which is now theirs alone. A notification about an older period than the row's changes no status.
   - `refund`: the latest refund decision (REFUND, REVOKE, a revocationDate, or REFUND_REVERSED) and its `signedDate`. An older decision about the same transaction changes nothing, in either delivery order.
5. **The window keeps Apple's grace.** For any live status, `untilOf` takes the later of its own end and the stored grace. The admin's Undo End Pro recomputes from the stored facts, grace included.
6. **Sandbox follows the flag at read time.** With `APPLE_ALLOW_SANDBOX` off on production:
   - `choosePro` (every entitlement, the share and device checks) skips sandbox App Store rows;
   - the relay's atomic reservation skips them too;
   - a terminal notification (EXPIRED, GRACE_PERIOD_EXPIRED, REFUND, REVOKE) still closes an existing sandbox row.
7. **The relay's $1 sandbox cap is inside the reservation's SQL.** It's not only the catalog's fallback.
8. **Paid means Pro now.**
   - A claim moves to paid only when the transaction gives Pro now.
   - A row that stops giving Pro, without a refund, puts its unredeemed paid claim back to pending, so the phone's Get Pro and Restore come back. A refund still voids it.
   - A transaction that gives Pro on the buying install reissues the paid claim's proof and its 30-day window, in the same batch. `{claimId, claimSecret}` comes back in the answer.
9. **The backend keeps what the server took.** Before StoreKit finishes a transaction the server took, the backend writes it down: a reissued claim is kept as paid, and the record is marked stale. The next wake then starts or refreshes Pro even when this answer's follow-up failed.
10. **Restore retries.** The purchase controller keeps a restore marker in host storage (the phone's keychain). It's set before Restore sends anything and cleared only when every subscription got a final answer. Each drain while it's set reads the current entitlements again (never `AppStore.sync`, which stays on the explicit Restore).

## Astra's review

Astra reviewed the security of the built series and found 13 problems. All 13 are fixed, each with a regression test that fails without its fix. The design changes are under "Revisions after Astra's review".

1. **P1: another account could take a paid claim before the buyer started it.** The claim the signed `appAccountToken` names now stays the buyer's. Another install gets `409 already_linked`, signed in or not, and the claim is never voided or moved; the old test that expected the transfer now expects the refusal.
2. **P1: the relay could spend past the $1 Sandbox limit.** The reservation's SQL now caps a Sandbox row at $1 itself, whatever the tier's stored limit (tested with a stored tier of $50).
3. **P1: a 5xx while starting Pro could leave a payer Free.** Before StoreKit may finish, the backend writes down what the server took: the paid purchase, under its reissued proof, and a stale record. The next wake then starts Pro; if that write fails, the transaction isn't finished.
4. **P1: Restore could bind to an account the person had signed out of.** The server no longer reads "the install's most recent session". It counts only the session the request sends, live and bound to the sending install, and the backend sends it only while signed in.
5. **P1: a terno.app subscriber could buy again on the iPhone.** `/v1/apple/claim` refuses `already_subscribed` when the sent session's account already pays for Pro (either store), and `/v1/checkout` does the same for an App Store subscriber. The backend says why in plain English and Spanish.
6. **P1: a same-period transaction erased Apple's billing grace.** The grace deadline is kept in `apple_facts` until Apple says another, the period renews, or it expires or is revoked. Every live status's window takes it into account.
7. **P1: a phone transaction could make a delayed billing notification be dropped.** Notifications compare against their own clock (`creem_updated_at`) and phone transactions against theirs (`apple_facts.txAt`). A notification about an older period than the row's changes no status.
8. **P1: an older refund could undo a newer refund reversal.** The latest refund decision and its `signedDate` are kept per transaction, including REFUND_REVERSED, so an older decision changes nothing. Both delivery orders are tested.
9. **P1: turning Sandbox off left Sandbox accounts Pro.** `choosePro` and the relay's reservation take the environment's policy at read time, so turning the flag off ends their Pro. A word that ends a subscription (EXPIRED, GRACE_PERIOD_EXPIRED, REFUND, REVOKE) still closes an existing Sandbox row.
10. **P2: an expired transaction could block Get Pro and Restore.** A claim is paid only by a transaction that gives Pro now. A row that stops giving Pro, without a refund, puts its unredeemed paid claim back to pending, so the phone's controls come back after the next wake.
11. **P2: a subscription could outlive its unredeemed claim.** A transaction that gives Pro on the buying install, while the purchase is on no account yet, reissues the claim's proof and its 30-day window in the same batch, and returns the new proof.
12. **P2: a failed Restore of an already-finished purchase never retried.** The purchase controller keeps a Restore mark in the phone's keychain, set before anything is sent and cleared only when every subscription gets a final answer. Each drain reads the current subscriptions again while the mark is set, without `AppStore.sync`.
13. **P2: Undo End Pro lost Apple's billing grace.** The grace lives in `apple_facts`, apart from the admin's suspension, so Undo recomputes the window from Apple's latest word, grace included.

One more fix came out of my own review of the change: a row from before migration 0012 holds no `apple_facts`. It's now written once, so a word that changes nothing about it is still marked, and a reissued proof is still given.

### Tests run

- apps/cloud (Miniflare): `apple` (21), `apple-state` (20), `apple-verify`, `relay`, `admin`, `purchase`, `start`, `production-boundary`, `catalog`, `yearly`, `sign-in`, `usage`, `billing-repairs`, `review-2026-11-28`, `environments`, `provider`, `share-ai` and `share-devices`: 268 of 268 pass.
  - The new route tests were run against the routes as they were: all 7 fail there. The relay's $1 test fails with the cap taken out of the SQL, and the pre-0012 row test fails without its fix.
- `packages/backend/src/plan.test.ts` and the backend's `cloud/` tests: 79 pass, 4 of them new.
- `pnpm exec vitest run --project unit apps/mobile packages/client packages/cloud-protocol`: 692 pass, 2 of them new in `apple-purchase.test.ts`.
- Typecheck passes for apps/cloud (both configs), packages/backend, packages/cloud-protocol, packages/client, packages/i18n, apps/mobile (both configs) and apps/web (both configs).
- `oxlint --deny-warnings` passes on every changed file.
- The Swift module didn't change, so there was no native build. `pnpm --filter @terno/mobile workers` was run again after the locale change.

### For the owner

- Production needs migration `0012_apple_facts.sql` with 0011 when the Pro server is deployed.
- Neither this series nor this section has had a Codex code review (step 4).

## App Store Connect, set up (2026-12-11)

Done through the App Store Connect API with the team's Admin key (the one the TestFlight upload uses), under the owner's authorization for the product; nothing was signed, paid or deleted.

- Subscription group "Terno Pro" (22691912), its name in en-US, es-MX and es-ES.
- Auto-renewable subscription "Terno Pro Monthly", `app.terno.pro.monthly` (6846011084): one month, group level 1, Family Sharing off, multi-seat off, App Store market only (no Apple Business or School seats: Pro is one person's).
- Display name "Terno Pro" and the description "AI that reads your mail and shows what matters." / "IA que lee tu correo y te muestra lo importante." in en-US, es-MX and es-ES.
- Price: the US $17.99 point (proceeds $15.29, the Small Business rate), and each of the other 174 territories at Apple's equalized point for it; available in every territory and in new ones.
- App Store Server Notifications V2, production and sandbox: `https://cloud.terno.app/v1/apple/notifications`.
- Still "Missing Metadata": the review screenshot. The purchase screen shows only with a real account (never in the sample mail), so it's taken from a TestFlight build and added with the first submission.
