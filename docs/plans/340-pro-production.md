# Plan 340: Pro's server in production

- **Status:** deployed 2026-12-06 (`cloud.terno.app`, version `76baa653`); selling waits on "Before selling".
- **Branch:** t3/pro-production.

## The request

> ok lets set up now now the server for real production and everything needed for this to work

The owner's answer when asked which AI keys production's relay uses: "Same keys as staging" (the main checkout's `.env`, as plan 302 does; one redeploy swaps them later).

## What exists

- **The server** (`apps/cloud`, plans 298, 301–308) runs on staging only (plan 302): `cloud.staging.terno.app`, its own D1, Creem's test mode, sign-in mail from `signin@staging.terno.app` to a private allowlist. `configProblem` refuses `ENVIRONMENT=production`, a live Creem key and the live API on every request. `pnpm deploy:staging` deploys it: it checks the config, applies migrations, uploads the code and its secrets in one step, waits for the new version to serve and runs a smoke.
- **Production's private state** (`~/.config/terno/production.json`, mode 600) already holds what plan 298's "Billing" checklist made on 2026-11-30: Creem's live key, the live products (monthly `prod_RYdtNdC1qlwtcfhdF0LDO`, yearly `prod_38blXW8UkoCJuL8isFWs5w`) and the live webhook (`wh_2pXeuCfHRqdt20e6qvYk2N`, at `https://cloud.terno.app/v1/billing/webhook`) with its signing secret. No signing key or code secret yet.
- **Mail:** `terno.app` is onboarded for Cloudflare Email Sending (SPF, DKIM, DMARC `p=reject`, 2026-11-28; `wrangler email sending list` shows it enabled).
- **The app:** a dev build reads `TERNO_CLOUD_URL` and `TERNO_ENTITLEMENT_KEYS` from its environment (`backend-entry.ts`, `devMode` only). A release build has no server: it never offers Pro (`proOfferEligible` needs a checkout it may open, `checkoutUrlAllowed` takes `*.terno.app` over HTTPS).
- **The admin:** `pnpm admin:production` exists and refuses to start ("production's Creem key isn't a test key").
- **The site** already says what `cloud.terno.app` receives (privacy policy, plan 298's 2026-11-30 entry).

## Design

### The environment (`wrangler.jsonc` → `env.production`)

Staging's shape, with production's names:

- Worker `terno-cloud-production`, the pinned account, the custom domain **`cloud.terno.app`** (the address the live webhook and the privacy policy already name); `workers_dev` and preview URLs off; Smart Placement on; Workers Logs with the Worker's own lines only (no invocation logs, which carry URLs).
- Its own D1, **`terno-cloud-production`**, created once here and its id written into the config. D1 Time Travel is on by default (30 days on the paid plan), which is the database's backup.
- Vars: `ENVIRONMENT=production`, `PUBLIC_ORIGIN=https://cloud.terno.app`, `CREEM_BASE_URL=https://api.creem.io`, the two live product ids, `MAIL_FROM=signin@terno.app`.
- `send_email` allows only `signin@terno.app`; version metadata bound.

### The Worker's rule (`configProblem`)

- **Production is accepted** only with: a live Creem key (`creem_`, never `creem_test_`), Creem's live API (`https://api.creem.io`), `PUBLIC_ORIGIN` exactly `https://cloud.terno.app`, both product ids, the webhook secret (production never runs without it), the signing key and code secret, and `MAIL_FROM` on `terno.app`.
- **Dev and staging still refuse a live key and the live API** (`production-boundary.test.ts` grows a case for each). Staging can't take production's values, nor production staging's.
- The one exception: a **local admin on production's data** (`ENVIRONMENT=dev` with `ADMIN_TARGET` set, below) may hold the live key and API. That Worker already serves `/admin` alone; every app route is a 404 (plan 302's admin section).

### What production does differently in the Worker

- **Its own address only:** a request at any other origin is a 404, as on staging.
- **Sign-in mail to anyone, through Email Service.** No allowlist (that's staging's guard) and never the outbox: a production code is never stored readable. `@example.com` (where no mail exists) is refused with `bad_request` instead of bouncing, which would cost terno.app's sender reputation.
- **The home page** says what the address is, without staging's deploy line.

### Deploying (`pnpm deploy:production`)

`deploy-staging.mjs` becomes one script for both, `deploy.mjs --env staging|production`, with a table of what each environment is (Worker, account, address, D1 name and id, state file, public key file, Creem key prefix). `pnpm deploy:staging` runs as before.

For production:

- **State:** `~/.config/terno/production.json`. The Creem key must be live; the products in the state must equal the vars in `wrangler.jsonc`; the webhook secret must be there.
- **Signing identity:** made on the first deploy (Ed25519, key id `production-<date>`) and kept in the state. Its public half is committed as `apps/cloud/production-public-key.json` after the first successful deploy. A missing state with a committed public key is refused (no `--new-identity` without the owner saying so).
- **Secrets** in one step with the code (`--secrets-file`, a private temporary file removed whatever happens): the live key, the webhook secret, the signing key and id, the code secret, the `.env` AI keys, the Sentry DSN (plan 303, `environment: production`). No `SIGN_IN_ALLOW`.
- Migrations `--remote`, then none may be pending; deploy; wait for this version on the public address (through 1.1.1.1, then this machine's resolver).
- **Smoke:** the home page names this version; an install, then a live checkout session for the monthly product is created (it proves the live key and product; nobody pays it, and Creem lists it as an open checkout). No payment awaited.
- Nothing is printed but names and states.

### The admin on production's data (`pnpm admin:production`)

As `admin:staging` (a local Worker on loopback, production's D1 through wrangler's remote bindings, a fresh admin secret), with the live key from production's state. Every page says "Production's data". Nothing is exposed on `cloud.terno.app` (`/admin` there is a 404).

### The app: release builds point at production

- `scripts/release-env.mjs` gains `buildCloud(env)`: a release (`TERNO_RELEASE=1`) gets `{ cloudUrl: "https://cloud.terno.app", entitlementKeys: <production-public-key.json> }`; `TERNO_CLOUD_URL=""` turns it off (a fork), and a release without the committed public key fails; dev, demo and test builds get none.
- `apps/desktop/scripts/build.mjs` bakes it as `process.env.TERNO_BUILD_CLOUD` (as it does the DSN and the OAuth clients). `backend-entry.ts`: a dev run reads its environment as now; any other run takes the baked value, and a test build has none.
- So the next release offers Pro (the setup step, the sidebar box, My Account), and its checkout opens Creem's live page.
- The web build stays without a server (its checkout is out of scope, plan 298's checklist).

### Cost guard in the relay

Plan 298's checklist: Anthropic's server-side `fallbacks` are billed at each fallback model's rate, which the $50 guard's reservation doesn't price. The relay stops forwarding `fallbacks` (dropped from a managed request before it goes upstream).

## Tests

- `configProblem` (`production-boundary.test.ts`): production accepted with its exact values; refused with a test key, the test API, another origin (staging's, a workers.dev one, http), no webhook secret, a sender off terno.app or on staging.terno.app, a missing yearly product. Dev and staging refuse the live key and the live API. A local admin with `ADMIN_TARGET` may hold them; the same without `ADMIN_TARGET` is refused.
- Worker (Miniflare with production's vars): another origin is a 404; a code to an outside address goes to the `EMAIL` binding and nothing lands in the outbox; `@example.com` is `bad_request`; the home page has no deploy line.
- Relay: a managed request with `fallbacks` reaches the upstream without it.
- `buildCloud`: release with the key file → production's URL and key; `TERNO_CLOUD_URL=""` → none; non-release → none; release without the key file → throws. The desktop's build and backend tests: a release build's backend gets the baked cloud, a test build none.
- The deploy script's table (staging and production) is checked by a test that reads `wrangler.jsonc` (each env names its own Worker, address and D1; production's products match the plan's ids).
- Live: `pnpm deploy:production` end to end; the home page; the smoke's live checkout; `admin:production` shows the empty production database; Creem's webhook deliveries reach the Worker (Creem's dashboard shows 200s after a test event, or the first real one).

## Perf

Nothing on a hot path changes. The relay's request path stays two D1 round trips (Smart Placement on, as staging).

## Out of scope (the owner's, or later)

- **Creem's account review** (Balance → Payout Account, live mode): live checkouts need it before anyone can pay. And Creem's store branding.
- **A copy of the production signing key outside this Mac** (in the owner's password manager). Losing it means every Pro entitlement needs an app update to be checked again.
- Hard monthly spend limits in the Anthropic, OpenAI and TypeSafe consoles; zero-data-retention terms.
- A real sign-in code to a Gmail and an Outlook inbox with SPF, DKIM and DMARC passing (the owner's first sign-in).
- Publishing a release (this plan makes the next one offer Pro); the packaged smoke's cloud case; the web build's checkout.
- Cloudflare rate-limit bindings (the D1 throttles stay: 100 installs per network an hour, codes per address and install), alerts, D1 read replication.

## Revisions after the Codex review

Twelve points (the first run stopped before its answer but had found the first blocker below; the second finished).

0. **A live payment never counted** (found first, the launch blocker): `billing.ts`'s `ours` and the admin's product check took only Creem's test mode. One rule now, `creemModeOk`: `prod` (checked against Creem's live API: our product answers `mode: "prod"`) in production and in a local admin on production's data, `test` or `sandbox` everywhere else. Every Creem object goes through it: a checkout as it's made (a wrong-mode one is a 502, never handed to the app), a checkout and a subscription as they're reconciled, a product the admin adds.
1. **One target check for the deploy and the admin** (`scripts/environments.mjs`): `wrangler.jsonc`'s env must name the environment's own Worker, account, exact custom domain, D1 binding, name and id, and its own `ENVIRONMENT` and `PUBLIC_ORIGIN`, before anything remote. `pnpm admin:production` runs as `ENVIRONMENT=dev` with `ADMIN_TARGET=Production`: the only configuration besides production that takes the live key and API, and that Worker serves `/admin` alone. The local server's launcher refuses any `ADMIN_TARGET`, and a deployed Worker refuses one.
2. **The products are Creem's before anything is deployed:** the deploy asks Creem for both and requires this environment's mode, active, recurring, the right interval, and in production $15 and $144 USD (the prices the app shows before it reads the catalog). The admin gets the yearly product too, so it sees the deployed catalog.
3. **A launch gate before the first customer:** the server can go live now, but no release that offers Pro goes out until Creem's account is approved and one controlled live purchase has gone through end to end (below, "Before selling").
4. **The signing identity:** the state is written whole or not at all (a temporary file renamed), and the key pair is checked before it's kept or deployed (it signs an entitlement its public half must verify). Trusted keys are Ed25519 public keys (32 bytes, base64url) with an id each, every id once, at build time (`buildCloud` throws) and at run time (`parseKeys` drops the rest). Rotation is below.
5. **Nothing secret is printed:** the production smoke checks its checkout is Creem's own HTTPS page and doesn't print it; wrangler runs sanitized with no account overrides, as on staging. Not taken: a narrower admin (it needs the signing key and code secret to start under the Worker's rule; it stays on loopback for this user).
6. **Codes from one network:** 30 an hour across installs and addresses (`codes:<keyed network>`), counted as attempts, so a provider failure doesn't give one back. Not taken: a service-wide breaker (it would lock real people out under a flood).
7. **Production mail fails closed:** never the outbox, a missing binding is a 503, `@example.com` is refused; a Miniflare test sends through a real `send_email` binding. Inbox placement is the owner's check below.
8. **The relay:** `fallbacks` and its beta header are dropped (an app that still sends them is served the model it named); production refuses to deploy without all three AI keys. A provider spend ceiling is the owner's (below).
9. **Which runs talk to which server:** `chooseCloud`: a dev build its environment, a demo none (a signed release can open the demo mailbox), anything else what the build carries (none in a test build, production's in every release channel, nightly included).
10. **The offer in a release:** not changed here. The browser opener's acknowledgement and the packaged smoke stay on plan 298's checklist; the launch gate (3) covers a real purchase in the packaged app.
11. **The deploy's version check:** production's home page also names the version serving ("Deployed …", without staging's word), so the deploy waits for it there too. The production smoke makes one monthly checkout.
12. **Migrations on the empty production D1:** the deploy applies them remotely and requires none pending, on the real, empty database (created 2026-12-06, `d2c7544d-…`).

## Before selling (the owner's)

- **Creem:** the account review (Balance → Payout Account, live mode) and the store's branding.
- **One controlled live purchase**, then a refund: a dev build pointed at production (`TERNO_CLOUD_URL=https://cloud.terno.app TERNO_ENTITLEMENT_KEYS="$(cat apps/cloud/production-public-key.json)"`), Get Pro, pay, the webhook in `webhook_events`, the code in the owner's inbox (SPF, DKIM, DMARC passing; Gmail and Outlook), redeemed, Terno AI answering, the portal, then the refund ending Pro.
- **Provider ceilings:** hard monthly limits in the Anthropic, OpenAI and TypeSafe consoles (the keys are shared with staging).
- **The signing key's copy:** `~/.config/terno/production.json`'s `signing` into the owner's password manager. Losing it means an app update before anyone's Pro can be checked again.
- **Then a release:** the next `TERNO_RELEASE=1` build carries production's address and key and offers Pro.

## Rotating the signing key (when it's needed)

Make the new pair beside the old in production's state; add the new public key to `production-public-key.json` (both trusted) and release; once most installs have it, switch the Worker to sign with the new key; drop the old public key after its last tokens' grace has passed (period end plus 14 days). After a compromise: the same, at once, with the old key dropped in that release.

## What the Codex code review changed

Twelve findings; nine taken, three not. Each taken one has a test that fails without it where a test can hold it (checked by putting the old code back: the paid order, the network's count, the demo).

1. **The deploy's target can't be moved from outside:** every `CLOUDFLARE_*`, `CF_*` and `WRANGLER_*` variable is dropped (an API address override would have taken the upload, secrets included, elsewhere), a `.env` beside `wrangler.jsonc` stops the deploy (wrangler reads it for its own settings, a Worker name override among them), and the Worker wrangler says it uploaded must be the environment's.
2. **The published identity:** a state whose key the app doesn't trust (a stale copy, another machine's) is refused unless `--new-identity` says it's a rotation; a key id never changes key; the public key file keeps the keys already trusted beside the new one; new key ids carry the time, so two never share one.
4. **Paid means paid:** a completed checkout counts only with its order `paid`, as Creem's real completed checkouts have (checked on staging's paid one); its time is the order's.
5. **No server for a demo, a dev build's included;** `pnpm dev --withserver` sets staging's address and key as a pair (never an inherited address with staging's key), and `--withserver=production` is the explicit live one, said as real money (for the controlled purchase below).
8. **A network's sign-in codes:** counted only once a code is issued (a retry the address's own limit refuses never uses the network's quota up), still counted when the provider then fails; an install that has signed in as the address before isn't held by its network; IPv6 counts by its /64.
9. **Sign-in mail's binding** is checked with the sender before anything remote: `EMAIL`, allowed to send as exactly `MAIL_FROM`.
10. **What a deploy keeps:** a new Creem key, webhook secret or mail list is written to the state only after a deploy and smoke that worked (a new signing identity at once, before it's used); the webhook secret is proven by a signed delivery (a `terno.deploy_check` event, answered 200 and acted on by nothing) and an unsigned one refused.
11. **Private files:** a state or key file that isn't JSON is named, never quoted (a parse error prints part of it); a Ctrl-C during the upload still removes the secrets file.
12. **Tests and the smoke:** the test-mode subscription behind a live checkout is varied on its own; the smoke refuses production's address without `--live`, and `--live` anywhere else.

Not taken: **3**, one cloud record per profile across servers (only a developer mixing staging and production in one profile meets it; dev and release profiles are the developer's own). **6**, the local admin's cookie on `localhost` (loopback, this user, one run). **7**, staging's separate AI keys (the owner chose the same keys; the ceilings below cover both).

## Deployed (2026-12-06)

- **Staging first,** twice through the new script (`pnpm deploy:staging`): products checked, no migration pending, the new version serving, the signed webhook check, the smoke's checkout.
- **Production:** `pnpm deploy:production` checked both live products with Creem (`prod`, active, $15 monthly and $144 yearly), applied migrations 0001–0006 to the empty `terno-cloud-production` (`d2c7544d-…`) with none left, made production's signing identity (`production-2026-12-06T20-37-03-752Z`, its public half committed as `apps/cloud/production-public-key.json`), uploaded `terno-cloud-production` with its secrets, waited for version `76baa653` on `https://cloud.terno.app`, proved the webhook secret (the signed `terno.deploy_check` taken, the unsigned refused), and the smoke made one install and one live monthly checkout, left unpaid. Production's database afterwards: one install, one pending claim, one deploy-check event, nothing in the outbox.
- **A release build carries it:** `TERNO_RELEASE=1` built into a scratch folder: `backend.cjs` holds `https://cloud.terno.app` and production's public key, nothing of staging's; a non-release build holds neither.
- Not run: `pnpm admin:production` (it opens the browser on this Mac; the owner's to try), a real code mailed by production, a paid purchase (both are in "Before selling").
