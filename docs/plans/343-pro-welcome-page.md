# Plan 343: the page after paying for Pro

Status: built.

## Request

> ok we need something better than this [the return page: "Todo listo. / Vuelve a Terno."] when the payment confirms, needs to be better

## What exists

- Creem sends the buyer's browser to `GET /v1/return?checkout_id=…` (plan 298). `checkoutReturn` (`apps/cloud/src/account.ts`) reconciles the claim with Creem and answers `returnPage(lang, paid)` (`copy.ts`): two lines in the middle of a blank page, "You're all set. / Go back to Terno." or "Your payment is being confirmed. / Go back to Terno; it finishes there in a moment." No mark, no next step said plainly, no way back to the app but finding its window.
- In the app, a paid purchase still needs the owner to confirm it's them (a 6-digit code mailed to them, plan 298; filled in from the mailbox, plan 304), then to say yes to Terno AI. The backend asks about a waiting purchase when a window comes forward (`ProAccount.focused`, at most every 10 s); My Account and the setup show `ProConfirm` once it's paid, and elsewhere a snack leads to My Account.
- Terno registers the `terno:` scheme (plan 201, `protocolsFor`); main reads `terno://message/…` and mailto links (`linkTarget`, `LinkReceiver`) and hands a target to the window (`openInWindow` → `onOpen`). Anything else it ignores, though macOS still brings Terno forward for a link of its scheme.
- The tier's words (name, tagline, benefits) are the server's (plan 308, `catalog.ts`); the default Pro has none, and the app words it (`pro.plan.benefit.1…6`).

## Design

### The page (`copy.ts`)

One calm column in terno.app's Letter look (its tokens: white, ink #111214, hairlines #e8e8eb, the brand blue #2f5bff; dark follows the system with Letter's dark tokens). Terno's icon on top (the brand SVG, inline: the CSP stays `default-src 'none'`), then by state:

- **Done** (paid and not expired, or confirmed; its subscription still giving Pro): "Welcome to Terno Pro" (the tier's own name), "Your payment went through." Then what's next, said once: "Open Terno to start using it. If Terno asks you to confirm it's you, press Send code: the 6-digit code arrives by email and Terno fills it in." The button **Open Terno** (`terno://pro`). Under a hairline, "Pro includes" and the tier's benefits (the server's words; the default Pro's are the app's six, kept here in en and es). At the foot, muted: "Receipts, changing plan and cancelling are in Terno, under Settings → My Account."
- **Waiting** (a claim still pending): "Confirming your payment", "This usually takes a few seconds." **Check again** reloads the page (`href=""`, nothing echoed) and **Open Terno** beside it; then "Or go back to Terno: Pro starts there once the payment is confirmed."
- **Unknown** (void, expired, refunded, no claim, no checkout id): "Nothing to confirm here", "This page can't tell how this payment stands. Terno shows your plan under Settings → My Account." **Open Terno**, and "Charged, but no Pro in Terno? Write to support@terno.app."

Nothing from the request is echoed (the claim's tier is looked up, never the query's). No script: the CSP is unchanged. `returnPage(lang, state, words)` takes the state and the tier's words; `checkoutReturn` reads the catalog only for a paid or redeemed claim.

### `terno://pro` in the app

- `OpenTarget` gains `{ kind: "pro" }`. `linkTarget` reads `terno://pro` (any case, an optional trailing slash, nothing else) as it.
- Main hands it to a window like any target (it comes forward: the backend's focus asks about the purchase). Preload passes the kind through.
- The window opens Settings → My Account (where `ProConfirm` waits), unless the setup is open: its Pro step shows the same confirmation.

## Tests

- Cloud (`purchase.test.ts`): each state's words in en and es, the tier's name and benefits (the default Pro's and a tier with its own words), `terno://pro` on the button, still echoes nothing, CSP unchanged; redeemed says Pro is on.
- Desktop (`mail-links.test.ts`): `terno://pro`, `TERNO://PRO/` → pro; `terno://pro/x`, `terno://pros`, `terno://pro?x` → null.
- Preload and renderer: the existing open-target tests take the kind (a pro target opens My Account; with the setup open, nothing more).
- Screenshots of the three states in light and dark, en and es, at phone and desktop width.

## Revisions after the Codex review

1. **"Pro is on" was a claim about the past.** A purchase confirmed and then refunded or disputed stays `redeemed`. There's no separate "on" state: paid and confirmed are one "done", and only while its subscription still gives Pro (`eligible_until`), the rule redemption keeps.
2. **A paid claim past its window can't be redeemed.** "Done" uses the claim rule the app's status uses (`stateOf`, now exported): paid and not expired, or redeemed.
3. **Void, missing and unknown checkouts aren't being confirmed.** They get their own state, "Nothing to confirm here", pointing to My Account and support@terno.app. "Confirming your payment" and Check again are only for a claim still pending.
4. **Reloads would reach Creem each time.** The page reconciles a pending claim only when it wasn't asked about in the last 5 s (`RECHECK_MS`, shared with the app's status).
5. **The catalog's words are the admin's.** Every one is escaped; the icon is static.
6. **Privacy.** The page shows only the tier's name and benefits and never whether the purchase was confirmed (paid and redeemed read the same). Headers unchanged (`no-store`, `no-referrer`); the deep link carries nothing.
7. **Retired tiers.** The tier is looked up in the whole catalog (`tierById`), worded by `tierWords` (now shared with `catalogResponse`: language, then English, then the page's own Pro words). A tier with no benefits lists none.
8. **Not every buyer gets a code.** The page says "if Terno asks you to confirm it's you, press Send code", naming the button.
9. **A window already in front hears no focus.** The pro target asks about the purchase itself (`proLinkOpened` → `checkPurchase`).
10. **The setup may be on another step.** With the setup open, the link only asks about the purchase; the setup keeps its place.
11. **Every dispatch point.** `LinkTarget`, preload and `startAttention` each take the kind, after the existing supersessions.
12. **Packaged delivery.** `links.smoke.ts` opens `terno://pro` through `open-url` and a second launch.

Not taken: a separate return proof to hide the tier from whoever holds the URL (the URL lives in the buyer's own browser; the tier's name says little).

## Perf

One catalog read (one D1 batch) only when the claim is paid or redeemed; the page stays a few KB with no requests of its own.

## Out of scope

- Refreshing the page by itself (it would ask Creem again with each load; the app finishes it anyway).
- The price on the page (Creem's receipt and the billing portal have it).
- The web build: it has no `terno:` link; the button does nothing there and the line under it still says what to do.

## What the Codex code review changed

- **#3 A stale subscription.** The page reads the subscription again from Creem when it's a minute old, so it gives the app's answer after a refund whose webhook never came.
- **#4 The Creem check.** It's reserved in D1 before Creem is asked, shared with the app's status, and counts even when Creem fails.
- **#7 A retired tier with no words** keeps its own name and lists nothing.
- **#8–#11 The page:**
  - long words wrap;
  - links in a sentence are underlined;
  - the list keeps its list role in Safari;
  - the catalog's words carry their language.
- **#5 The page's words.** With plan 344, it no longer mentions a code: "Pro starts in Terno on its own, with Terno AI on."
- **#1, #2, #6 The deep link.** `terno://pro` only asks about the purchase. It opens nothing, so no dialog, form or setup step is replaced, and no second check runs. Plan 344's welcome says Pro started.
