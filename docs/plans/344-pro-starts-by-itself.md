# Plan 344: Pro starts by itself after paying

Status: building.

## Request

> ok so when pro is activated there is a screen and there is a button to activate 'Terno AI', that should be activated automatically, i shouldn't have to click it.
>
> also why can't we just not send the code at all and just activate their plan directly without having to send a code , that is very annoying
>
> also, when the pro plan gets activated(and terno ai as well automatically) we need to show a happy dialog indicating the purchase worked and now they have the Terno Pro plan, we need a happy messaging with the list of things they can do with the pro plan in plain words but that address simply the things that we do well, worded in a way that is clearly understood.

The owner's choice (2026-12-06), from three options (no code with this Mac first; an automatic code; Google/Microsoft sign-in): **no code, this Mac first.** Pro starts on the Mac that paid, the moment the payment lands. The code is asked for only to move Pro to another Mac.

## What exists

- **The purchase (plan 298):** an install buys and the server keeps a claim, proven by the claim's secret. A paid claim moves to a Terno account (`/v1/claims/redeem`) only with a session. A session comes from a 6-digit code mailed to the owner's address (`/v1/auth/code/verify`), so My Account and the setup show "Pro is paid for. Confirm it's you" with Send code (`ProConfirm`). A purchase paid while already signed in is redeemed at wake-up with no code (`redeemOnWake`).
- **Accounts:** `accounts.email` is `NOT NULL UNIQUE`. The address is proven by the code; restoring Pro on another Mac signs in with a code to that address.
- **Terno AI** waits for a yes after Pro starts (`aiConsent`, rev. 7: `TernoAiReady`, "Use Terno AI"). The setup's Pro step has already said how the data is handled before Get Pro ("How your data is handled").
- **Nothing celebrates.** Pro starting shows "Pro is on, and so is Terno AI." in the setup, or the plan line in My Account.

## Design

### The server: an account the purchase proves

- **Migration 0007:** `accounts.email` may be NULL (an account no address has proven yet). A new `claimed_email` is the address the app said is its owner: never trusted, only kept for the admin and for restoring. `adopted_at` records when a code proved it. The table is rebuilt (SQLite can't drop NOT NULL) with foreign keys deferred, as D1 documents.
- **`POST /v1/claims/start`** (install auth; `{ claimId, claimSecret, email? }`) answers `{ session, accountId, token }`:
  - It takes the install's own paid claim (reconciled with Creem first when pending, gated as status is), not expired, its subscription giving Pro (the redeem rule).
  - It makes a **new** account with no proven address (`claimed_email` from the hint, normalized, only when it looks like an address) and redeems the claim to it with `redeemStatements`. It opens a session for this install, all in one batch, and answers with the entitlement.
  - It never joins an existing account: only the purchase is trusted, not the address.
  - A retry after a lost answer gets a new session for the same account: the claim is redeemed to an account with no proven address, and it's this install's.
  - Everything else is refused as today: still being paid → `claim_not_paid`; void or expired → `not_found`; no Pro → `not_pro`; someone else's → `claim_used`.
- **Restoring on another Mac (a code):** proving an address that has no account yet adopts the oldest account that claimed it and has no proven address: its email is set and `adopted_at` stamped, in the code's batch. The new Mac then has the same account, its subscription and its Pro.
  - Every other session of the adopted account is revoked in the same batch, with their AI credentials. Whoever planted a claim on someone else's address would otherwise share that person's account after they prove it. The first Mac (normally the same person) keeps Pro on its signed token, and the next refresh asks it for a code once.
  - An address that already has an account adopts nothing; the admin can still find the purchase by its claimed address.
- **Admin:** an account with no proven address shows "no address proven" and its claimed one; search finds claimed addresses too.

### The app: Pro starts on its own

- **`ProService`:** whenever a paid purchase is found (status at wake-up or on the window's return, an owner just connected), it's redeemed:
  - with the session when signed in to the owner's linked account (as today);
  - otherwise with `/v1/claims/start`, the owner's address as the hint. The session and account are kept as a sign-in keeps them (`email` = the owner's, `signedIn`), so everything after (entitlement refresh, the AI credential, the portal) works unchanged.
  - With no owner yet (Pro bought before an account was connected), it waits; connecting one starts it.
- **Terno AI is on when Pro starts:** a purchase's redemption sets `aiConsent` (any path: start, redeem at wake-up, a restore's code). The owner turning Terno AI off later stays off; `TernoAiReady` remains for turning it back on.
- **`welcome`:** a purchase's redemption also sets `welcomeDue`, kept in the record until the dialog is seen (`plan.welcomeSeen`), so a restart before seeing it still shows it. `PlanState.purchase.welcome` carries it.
- **My Account and the setup**, with a paid purchase not yet on:
  - "Starting Pro…" while it's being started, with Try again when the last try failed (its plain reason);
  - "Connect an email account to start Pro." with no owner.
  - `ProConfirm` remains only for a restore and for "Confirm it's you to keep Pro".

### The welcome dialog (`ProWelcome`)

Shown once Pro has started from a purchase, over whatever is open; after the setup when the setup is up. One dialog (the base Dialog):

- At the top, a soft celebratory mark: Terno's icon on a blue wash, no motion beyond the dialog's own.
- **Title:** "You’re on Terno Pro". **Lead:** "Your purchase went through, and Terno AI is on. Here’s what it does for you:"
- **Six plain lines**, each with its feature's icon:
  - See only the email that needs you, most urgent first
  - Know who’s waiting for your reply
  - Get the gist of a long conversation in a few lines
  - Find a reply already written, in your voice
  - Keep track of what you promised, and what you’re owed
  - Ask your email anything, and see where the answer came from
- **A quiet line:** "Only the text a feature needs is sent, through Terno’s relay, which keeps none of it. Turn Terno AI off any time in Settings → AI." **One button:** "Start using Pro". Closing marks it seen.

The page after paying (plan 343) says the same six lines and no longer mentions a code: "Pro starts in Terno on its own. Open Terno to see it."

## Tests

- **Cloud:**
  - start: a paid claim → session, new account (no proven address, the claimed one kept), entitlement verifies; pending → `claim_not_paid`; void/expired → `not_found`; another install's → `not_found`; a retry → the same account; an address already with an account is never joined.
  - Adoption: a code for the claimed address adopts the account, revokes its other sessions and their AI credentials; an address with an account adopts nothing; the oldest of two is adopted.
  - The migration keeps every row; admin pages with an unproven account.
- **App (`ProService` against the real Worker, `app-client.test.ts`):** install → checkout → paid → wake-up → Pro with no code, `aiConsent` and `welcome` set; welcomeSeen clears it; no owner waits, then ownerChanged starts it; a start that fails keeps the purchase and the next wake-up retries.
- **Renderer:**
  - the dialog shows for `welcome` and Pro, not during the setup, and closing calls welcomeSeen (en and es);
  - My Account's "Starting Pro…", its retry and no-owner states.
- Screenshots of the dialog in light and dark.

## Perf

One more request after paying, and none otherwise; the dialog renders once.

## Out of scope

- Moving two purchases' accounts into one on restore (only the oldest unproven account is adopted).
- An account that already has a proven address absorbing a later unproven one (the admin moves it by hand).
