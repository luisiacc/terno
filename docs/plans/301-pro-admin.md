# Plan 301: an admin page for Pro

## The request

> is there a way i can manually edit subscriptions in the server with a ui? in case i need to make manual changes for wahtever reason?

(I answered that there's none, recommended an admin page of named actions behind the owner's login, and the owner replied:)

> ok build the admin ui, and i need a wayto access it locally so i can test it , have a way to have some mock data inside so i can see how things work.

## What exists

Plan 298's Worker (`apps/cloud`) runs only locally against Creem's test mode (`configProblem` refuses anything else). Its D1 holds `accounts`, `installs`, `claims` (pending → paid → redeemed, or void), `subscriptions` (Creem's state as last read, `eligible_until` from the one eligibility rule, `revoked` for a refund or dispute that sticks whatever Creem says later), `sessions`, `ai_credentials` and `ai_ledger` (the $50 guard per account per billing period, keyed by the subscription's id and dates). Pro is decided in one place, `proFor`, from the account's subscriptions (re-read from Creem when older than 10 minutes). The relay's reservation checks `subscriptions.eligible_until` and the period's spend in one statement. Creem's dashboard can cancel or refund; nothing can give Pro without a purchase, move a purchase, sign an install out or lift the guard.

## Design

### Where and who

- `GET /admin…` and `POST /admin/action` on the same Worker. The pages are rendered on the server: plain HTML forms, no script (CSP `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'`), `no-store`, `noindex`.
- **Local access.** `pnpm --filter @terno/cloud dev` makes a fresh admin token each run (32 random bytes), passes it as `--var ADMIN_TOKEN`, writes it to `apps/cloud/.dev-admin-token` (mode 600, gitignored) and prints the admin address. `pnpm --filter @terno/cloud admin` opens `/admin/login?token=…` in the browser from that file. The login compares in constant time, sets an `HttpOnly; SameSite=Strict; Path=/admin` cookie holding an HMAC (keyed by the token) of an expiry 12 hours out, and redirects to `/admin` without the token. A new run's token invalidates old cookies.
- **Without `ADMIN_TOKEN`** (at least 32 characters) every `/admin` path is a plain 404, as is any `ENVIRONMENT` other than `dev`. Production access (Cloudflare Access in front of `/admin`, its JWT verified by the Worker) belongs to the deploy plan; nothing here is reachable from outside loopback today.
- **Forgery.** Every POST needs the cookie and an `Origin` equal to the request's own origin. Every action needs a written reason, which goes to the log.

### Pages

- **Overview** (`/admin`): search by email, account id, claim id, subscription id or Creem customer id (exact, case-insensitive for email; a partial email matches by prefix). Counts: accounts, Pro now, purchases paid and not redeemed, AI spend this month. Lists: purchases paid but not redeemed (support's usual case), the most recent accounts (50) with their Pro state.
- **Account** (`/admin/account?id=`): email and dates; Pro now (from `proFor`'s rule, without calling Creem: the page reads, it never syncs); each subscription (source, status, period, eligible until, revoked and why, last read from Creem); its purchases; sessions (install, created, last used, expires, revoked); this period's AI spend against $50 with any lift, and the last 20 ledger rows (model, state, cost; never content, which is never stored); the actions log for it.
- **Purchase** (`/admin/claim?id=`): status, checkout, subscription, the install, the account it went to.
- **Log** (`/admin/log`): every action, newest first, 100 per page.

### Actions (each one batch with its log row)

1. **Give Pro until a date** (account): a subscription row with `source = 'grant'`, status `granted`, its period from now to the date. The eligibility rule reads it as Pro until that date, not renewing (`status: active, renews: false` in the token, so the app says "Pro until …"). The relay's period and guard work unchanged, keyed by the grant's id. Creem never reads or writes it (`resyncStale` and webhooks skip non-Creem rows).
2. **End Pro now** (subscription): `revoked = 'admin'`, `eligible_until = 0`. It sticks across Creem's updates the way a refund does. Billing isn't touched: cancel or refund in Creem's dashboard too (the page says so, with the customer id).
3. **Undo "End Pro now"** (subscription): only for `revoked = 'admin'` (never a refund or dispute); `eligible_until` is computed again by the rule.
4. **Move Pro to another email** (subscription): to that address's account, made if it doesn't exist (the owner can sign in with it later). The old account stops being Pro at its next check; its sessions stay.
5. **Give a paid purchase to an email** (claim, paid only): redeems it for that address's account, as `/v1/claims/redeem` would.
6. **Sign out everywhere** (account): every session revoked, every AI credential deleted. The app asks for a code next time.
7. **Lift this month's AI limit** (account, current period): a row in `ai_guard_lifts` adding what's been spent so far this period, so the account starts again from $0 of headroom up to $50; the reservation statement counts lifts. Spend stays as it was in the ledger.
8. **Read again from Creem** (account): its Creem subscriptions re-read now (`resyncStale` with age 0).

When does the app notice? Pro given or moved: at its next entitlement check (the app refreshes on wake-up and Check again). Ended: the relay refuses at once; the offline entitlement holds until it's refreshed or its grace runs out. The account page says this beside the actions.

### Mock data

`pnpm --filter @terno/cloud seed:dev` fills the local D1 with fictional accounts at `@example.com` covering every state: Pro active, scheduled to cancel, past due, cancelled and expired, refunded (revoked), ended by admin, granted; purchases pending, paid and not redeemed, redeemed, void; sessions live, revoked and expired; one account near the $50 guard, one over it; a few log rows. Every mock id starts `mock_`, and every run first deletes the rows with those ids, so it can run again and never touches real test-mode rows. Mock subscriptions are `source = 'creem'` with ids Creem doesn't know: "Read again from Creem" on one says Creem has no such subscription (the honest answer) and leaves the row alone. The seed refuses to run unless the local `.dev.vars` passes `configProblem`, and it only ever writes `--local`.

### Schema (`0002_admin.sql`, shape only)

- `subscriptions.source TEXT NOT NULL DEFAULT 'creem'` (descriptive, no CHECK list: plan 267).
- `ai_guard_lifts (account_id, period, micros, created_at, action_id)`.
- `admin_actions (id INTEGER PRIMARY KEY AUTOINCREMENT, at, action, account_id, subject, reason, detail TEXT /* JSON */)`.

### Copy

The admin is the owner's tool, in English only: it's not part of the product a user sees, and the Worker's own en/es table covers only what users read. Its words live in one module (`src/admin/words.ts`).

## Tests

`apps/cloud/test/admin.test.ts`, on the real Worker (Miniflare) with Creem faked:
- 404 without `ADMIN_TOKEN`; the login refuses a wrong token; a forged or expired cookie and a POST from another origin are refused; the token never appears in the page or a redirect.
- Each action: its effect, its log row, a missing reason refused. Give Pro → `/v1/entitlement` mints `renews: false` until that date and the relay accepts; End → the relay refuses and the entitlement is null, and a later Creem update doesn't undo it; Undo only for admin's own end; Move → the new account is Pro and the old isn't; Give purchase → redeemed to the address; Sign out → the session and the credential are refused; Lift → a request over the guard fits afterwards; Read again → a changed Creem status shows.
- The seed's SQL runs on the test D1, the overview and an account page render, and a second run leaves the same row counts.
- Pages escape what they show (an email with `<script>` renders as text).

## Out of scope

Production access (Cloudflare Access) and deploying; refunds or cancellations from the admin (Creem's dashboard does them); editing raw fields; more than one admin.

## Revisions after the Codex review

Twelve points, all taken; these override the design above where they differ.

1. **"End Pro now" is its own field.** `subscriptions.suspended_at` (and the action's id), never `revoked`: a refund found later still lands in `revoked`, and Undo clears only the suspension (`WHERE suspended_at IS NOT NULL`). Eligibility reads both; a claim's void-on-refund stays tied to `revoked`.
2. **Grants in the one rule.** `eligibility()` takes the row's source: a grant is `status: active, renews: false, until = its end` (no grace), so the token's `periodEnd = graceUntil = the grant's end`. One pure selector picks Pro from an account's rows, for `proFor` and for the admin pages (which never sync). `eligible_until` is written from the same rule.
3. **Which row owns the AI budget.** The selector prefers an eligible Creem subscription over a grant (the paid one's period and $50 bucket apply while it lasts), then the grant that ends last. A grant's bucket is per calendar month (`<grant id>:<YYYY-MM>`, UTC), ending at the month's end or the grant's, whichever is first. Not taken: re-checking the period's dates inside the reservation (a renewal between `proFor` and the insert charges the old bucket once; rare and harmless).
4. **Lifts count everywhere.** `ai_guard_lifts` adds to the ceiling in all three ledger paths (a fresh reservation, a released retry, and the refusal's reason). A lift adds only settled spend above earlier lifts for that period, computed in its own statement, so pressing it twice adds nothing. The app's pause after `ai_guard` is in memory: AI resumes after the app restarts, or when the pause ends. The page says so.
5. **Giving a paid purchase shares redemption's statements.** `claims.ts`'s redeem is split so the admin action runs the same batch: paid, not expired, the subscription eligible and not someone else's, all inside the statements, with the log row in the same batch. Addresses are normalized as sign-in does.
6. **Move is for grants only.** A Creem purchase stays with the account that redeemed it (its portal, its claim). To change who has Pro on a paid purchase: give the new address a grant and end the old one. Not changed here: the app's Manage subscription on a grant-only account opens nothing (the portal answers not found); a follow-up in plan 298's app.
7. **What each action stops, said exactly** on the account page: the next entitlement check (on wake-up when due, Check again, or the app's hourly refresh) and every relay request see it at once; a signed token already in the app holds until refreshed or its grace ends; a request already admitted finishes. Tested with a second eligible subscription when one is ended.
8. **Read again from Creem returns what happened** per subscription (updated, unchanged, unknown to Creem, Creem failed), its writes and the log row in one batch, through the validated fetch and the versioned write. `writeSubscription` updates only `source = 'creem'` rows.
9. **The admin secret stays out of arguments and URLs.** `dev.mjs` writes it to a private env file (`.dev-admin.vars`, mode 600, gitignored) passed with `--env-file` beside `.dev.vars`, and the port beside it (`.dev-admin.json`). `pnpm --filter @terno/cloud admin` computes a one-time login code (an HMAC of a 60-second expiry under the secret) and opens `/admin/login?code=…`; the Worker accepts each code once (`admin_logins`), sets the cookie and redirects.
10. **Pinned origin.** Allowed origins are `PUBLIC_ORIGIN` and the same port on `127.0.0.1`; a POST without `Origin`, or with another, is refused. The cookie is host-only, its MAC and expiry both checked. With admin off, `/admin` is 404 before the configuration check.
11. **Escaping and headers.** Text and quoted attributes escaped by one helper; links built from fixed paths with encoded parameters; `base-uri 'none'` and `Referrer-Policy: no-referrer`. Reasons live only in `admin_actions`, never in the request log. Tests put markup in an email, a search, a reason and a detail.
12. **Mock data in its own D1.** `pnpm --filter @terno/cloud dev:mock` wipes and seeds a separate local database (`.wrangler/mock`) and runs the Worker on it, so nothing done there can reach the real test-mode rows. No `mock_` prefixes are needed. The mock Worker still talks to Creem's test mode, so "Read again" on a mock subscription answers "unknown to Creem".

## Built (61cf95c6b)

As revised above. `pnpm --filter @terno/cloud dev:mock` empties and seeds `.wrangler/mock` (10 fictional accounts in every state, purchases pending, paid, expired and void, a few log rows) and runs the Worker on it; `pnpm --filter @terno/cloud dev` runs it on the real test-mode database. Both print the admin's address; `pnpm --filter @terno/cloud admin` opens it signed in. The i18n scan skips `apps/cloud/src/admin/` as it skips the MCP server: the owner's tool, in English. Seen in a real browser (Playwright, light and dark): the overview, an account near the guard, and Undo End Pro through its form. That run found what the tests had hidden: under `Referrer-Policy: no-referrer` a browser posts a same-site form with `Origin: null`, so every action was refused; the pages now send `same-origin`, and the test says why.

## Codex code review (2026-11-28)

Ten findings; nine taken, one in part. **#1** Undo writes only over the row as read (suspension, Creem's version, revocation), else "changed while this was open"; no test (a race inside one action). **#2** the cookie is named for the port (`terno_admin_8789`), so two local servers keep their own sign-in; not taken: checking the origin on GET pages (any program the cookie could reach runs as the same user). **#3** `choosePro` breaks ties by period end, then id, so the page and the relay pick the same row in any order. **#4** giving a purchase is refused (expired, not Pro, someone else's) before an account is made for the address; the test now uses its own unowned, eligible subscription. **#5** the log follows the claim's own paid → redeemed change, not the subscription's (a same-value update counts as a change in SQLite), so giving twice logs once. **#6** a refund found by reading Creem voids a purchase nobody redeemed, as the refund webhook does. **#7** Read again logs "refund: Pro ended" rather than "unchanged". **#8** each dev run keeps its admin files by port (`.dev-admin-<port>.*`); `admin -- --port <port>` picks one when several run. **#9** the mock grant's requests fall inside the current month however early in it. **#10** a grant ends at the last moment of the chosen day, so the page and the app show that day. Tests: each fails on 61cf95c6b (6 of them), plus the mock data's month.
