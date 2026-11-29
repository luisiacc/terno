# Plan 302: Pro's server on staging

## The request

> can we set up a staging deployment to test that deployments work and use the testing api keys, you can also use the .env keys for the ai providers to set them up on the staging environment, if you need a url you can use `*.staging.terno.app`

## What exists

Plan 298's Worker (`apps/cloud`) and plan 301's admin run only locally: `configProblem` refuses any `ENVIRONMENT` but `dev`, a non-test Creem key or base URL, and a `PUBLIC_ORIGIN` off loopback. `wrangler.jsonc` has no environments, routes or real D1. Sign-in codes go to a dev-only outbox table. Plan 298's "When we deploy" checklist lists what deploying needs. Wrangler here is signed in to the Cloudflare account that serves terno.app (`apps/site` deploys there with custom domains), with Workers, routes and D1 write access.

## Design

### The environment

- `env.staging` in `wrangler.jsonc`: Worker `terno-cloud-staging`; custom domain **`cloud.staging.terno.app`** (the app's setting is already `TERNO_CLOUD_URL`); its own D1, `terno-cloud-staging`, created once and its id written into the config; `workers_dev` and preview URLs off; Smart Placement on (checklist); Workers Logs on (the request log holds route, status, duration and fixed notes only, plan 298 §3.7).
- **Still test mode only.** `configProblem` accepts `ENVIRONMENT=staging` with the same Creem rules as dev (a `creem_test_` key, the test API) and `PUBLIC_ORIGIN = https://<name>.staging.terno.app`. Anything else, production included, is still refused on every request. Production stays a later plan.
- **Secrets** through `wrangler secret bulk --env staging`, from a mode-600 file written and deleted by the deploy script, never printed: Creem's test key (the file the owner gave for plan 298), the webhook signing secret (below), a staging Ed25519 signing key and its id (made for staging, not the dev one), a code HMAC secret, the admin token, and the AI keys from the repo's `.env` (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `JEV_API_KEY`). Non-secret vars (`ENVIRONMENT`, `PUBLIC_ORIGIN`, `CREEM_BASE_URL`, `CREEM_PRODUCT_ID`) live in the config.
- The staging secrets the developer needs again (the admin token, the signing key's public half) are kept locally in `apps/cloud/.staging.json` (mode 600, gitignored). The public key is also committed as `apps/cloud/staging-public-key.json`, so a dev run can trust staging's entitlements.

### Deploying

`pnpm --filter @terno/cloud deploy:staging`: checks the staging config with `configProblem`; makes the staging secrets on the first run (and keeps them); applies D1 migrations `--remote --env staging`; `wrangler deploy --env staging`; then runs `smoke --origin https://cloud.staging.terno.app`. Rerunning it deploys new code with the same secrets; `--rotate` makes new ones.

### Sign-in codes on staging

Real mail (Cloudflare Email Service with SPF/DKIM) stays on the checklist. Staging keeps codes in the same outbox table as dev, readable only by the developer: `pnpm --filter @terno/cloud last-code -- --env staging <email>` reads the remote D1 through wrangler (the developer's Cloudflare login). `mailSinkFor` uses the outbox for `staging` too.

### The admin on staging

On, with the same one-time-code sign-in: `pnpm --filter @terno/cloud admin -- --env staging` makes the code from the locally kept token. Over HTTPS the cookie is also `Secure`, and the allowed origin is `PUBLIC_ORIGIN` alone. Production will put Cloudflare Access in front instead (checklist); staging holds only test-mode purchases.

### Creem's webhook

The owner registers `https://cloud.staging.terno.app/v1/billing/webhook` in Creem's test-mode dashboard (Developers → Webhooks) and gives its signing secret through T3's secret prompt; the deploy script stores it. Until then the webhook route refuses every delivery (signature) and reconciliation by Creem's API still works.

### Using it from the app

A dev run pointed at staging: `TERNO_CLOUD_URL=https://cloud.staging.terno.app TERNO_ENTITLEMENT_KEYS="$(cat apps/cloud/staging-public-key.json)" pnpm dev`. `checkoutUrlAllowed` already takes `*.terno.app` over HTTPS.

## Tests

- `configProblem`: staging accepted only with a test key and test API and an `https://*.staging.terno.app` origin; production, a live key, an http or other-domain origin refused (`production-boundary.test.ts`).
- The admin's cookie is `Secure` over HTTPS and its origin is `PUBLIC_ORIGIN` alone; the outbox is the sink on staging (Miniflare with staging vars).
- Live: the deploy, the smoke (install → checkout → Creem's hosted page), a sign-in code read back with `last-code --env staging`, a test payment, redeem, the entitlement verified with the committed public key, one relay request, the admin signed in.

## Out of scope

Production; Cloudflare Email Service; Cloudflare Access; rate-limit bindings; the app's release config (`release-env.mjs`).

## Revisions after the Codex review

Twelve points; eleven taken, one declined. These override the design above.

1. `env.staging` names everything it needs: its Worker name, the pinned account, vars, D1 (`terno-cloud-staging`, created once and its id in the config), `workers_dev` and preview URLs off. Every remote command passes `--env staging`.
2. An exact Workers Custom Domain (`cloud.staging.terno.app`, which gets its own certificate; Universal SSL stops one level down). The deploy waits for the Worker to answer over HTTPS before the smoke.
3. Migrations `--remote --env staging`, then `migrations list` must say none is pending (a declined prompt returns normally).
4. Secrets go up with the code in one step (`wrangler deploy --secrets-file`, a private temporary file removed after), not `secret bulk`. `.staging.json` is in `.gitignore` before it's first written.
5. The local launcher has its own check (`devConfigProblem`: dev only), so staging's settings never start a local server. The Worker's rule takes exactly `https://<name>.staging.terno.app`, and on staging a request at any other address (a workers.dev URL) is a 404.
6. **The admin stays off on staging.** Its sign-in was made for loopback; on a public address it needs Cloudflare Access in front (wrangler's login here has no Access permission). Codes and data are read with wrangler (`last-code --env staging`, `d1 execute --remote --env staging`).
7. Platform logs: the Worker's own lines only (`invocation_logs: false`); invocation logs would carry URLs.
8. Staging makes codes only for `@terno.app` and `@example.com` addresses (others get `bad_request`), and the outbox keeps nothing older than an hour, in dev too.
9. **Declined:** "provision a separate, spend-limited key instead of the developer's". The owner asked for the `.env` keys. Exposure is bounded: only an account that paid in Creem's test mode (with `@terno.app` or `@example.com` codes) gets an AI credential, and each has the $50 guard.
10. Without the webhook secret, staging still serves; only the webhook route answers 503 until Creem's webhook is registered and its secret deployed. The deploy says so.
11. The deploy's smoke is `--no-wait`; the paid flow is a separate, manual run. Pointing the app at staging needs the desktop dev build (it has the checkout opener), not the web dev server.
12. No `--rotate`: the deploy keeps staging's secrets. A new signing key means a new key id, both public keys trusted by the app before switching, and the old one retired once its entitlements expire (plan 298's checklist).

## Deployed and run end to end (2026-11-28)

`deploy:staging` created and migrated `terno-cloud-staging` (D1 `ab1c0dfe-…`), deployed `terno-cloud-staging` on `cloud.staging.terno.app` (custom domain, its own certificate) with its secrets (Creem's test key, staging's own signing key `staging-2026-11-28` and code secret, the `.env` AI keys, then Creem's webhook secret once the owner registered the endpoint), and its smoke made a real Creem checkout through staging.

The first deploy's wait timed out although the Worker was serving: this machine's resolver held "no such name" from a lookup made before the record existed (terno.app caches that for 30 minutes). The script now asks 1.1.1.1 whether the Worker answers, then waits for the local resolver before the smoke (3d5528e58).

Then, by hand, against staging with no fakes: an install and a checkout; the owner paid with Creem's test card; Creem's webhooks arrived and passed the signature (`subscription.paid`, `checkout.completed` in `webhook_events`); the claim read **paid**; a code for a `@terno.app` address, read back with `last-code --env staging`, signed in; redeemed (**redeemed**, the subscription active and linked); the entitlement verified offline with `staging-public-key.json` (`active`, renewing, period to 2026-12-28, grace to 2027-01-11); the portal answered with a creem.io URL; an AI credential, and one `claude-haiku-5-5` request through the relay answered 200 and settled at its real cost (7 micro-dollars).

Not yet: a refund, a dispute, a renewal and a cancellation on staging (each now reaches staging by webhook); the desktop dev build pointed at staging; the checklist's measured time to first token through the relay.

## Sign-in mail, the home page and one command (2026-11-28)

The owner: "create an easy package script for me to just do `pnpm deploy:staging` that points to the .env on the main checkout automatically"; "for email sending, we'll use cloudflare email sending feature that is on beta"; "entering here https://cloud.staging.terno.app/ just says 'not found'".

- **`pnpm deploy:staging`** at the root runs the cloud package's deploy. Its AI keys come from this checkout's `.env`, else the main checkout's (the parent of git's common directory), so it works from a worktree with no flags. `-- --allow-email <address>` and `-- --disallow-email <address>` edit staging's mail list; pnpm's `--` is ignored by the scripts.
- **Mail.** `staging.terno.app` is onboarded for Email Sending (`wrangler email sending enable staging.terno.app`: bounce MX, SPF and DKIM on `cf-bounce.staging.terno.app`, DMARC `p=reject` on `_dmarc.staging.terno.app`), so terno.app's own mail (Email Routing) is untouched. Staging's `send_email` binding may send only as `signin@staging.terno.app`. Codes go out for real only to staging's private list (`SIGN_IN_ALLOW`, a secret kept in `.staging.json`, never in the repo; starts with the owner's own terno.app address, which Email Routing forwards to a real inbox); `@example.com` (no mail exists there, and bounces cost the sender's reputation) stays in the outbox for automated runs; anyone else gets `bad_request`, so the public staging address can't be used to mail strangers. A provider refusal is a 503 `unavailable` with a `mail_failed` note. Dev keeps the outbox. The pure rules live in `mail-send.ts` (tests import it without the Worker's types).
- **`GET /`** shows what the address is ("Terno's server for Pro", in English or Spanish) with a link to terno.app, and on staging which deploy is serving (its time and version id from Cloudflare's version metadata), so a deploy can be seen to have landed.
- Live: deployed with `pnpm deploy:staging -- --allow-email <the owner's address>`; the home page shows the new version; a code to that address was accepted by Email Service (nothing in the outbox); a gmail address was refused.

### Codex's review of it

Eight points; six taken, two in part. **#1** every wrangler command gets `--config wrangler.jsonc --env staging`; before anything remote, the script checks the config names staging's own Worker, account, address and D1 id, and drops `CLOUDFLARE_ACCOUNT_ID` and `WRANGLER_*` overrides from its environment. **#2** the secrets file is removed before anything can exit (a failed deploy used to skip the cleanup), and wrangler runs with `WRANGLER_LOG_SANITIZE=true`. **#3** staging's state is one private file for every checkout, `~/.config/terno/staging.json` (a worktree's `.staging.json` moves there once); a missing state with a committed public key is refused unless `--new-identity`; the public key is written only after a successful deploy; paths, not URLs, for git's directories. **#4, in part:** the owner's address is out of this plan. Not changed: whether an address is on the list shows in the answer (400 or 200), and anyone can make the five codes an hour to it; for staging that's an acceptable nuisance. **#5** a code whose mail fails is deleted, so it never counts against the limits and retires nothing; the earlier code is retired only once the new one is sent. Test: six failed sends leave nothing and a code sent before still verifies (fails without the fix). **#6** the outbox is cleared of anything over an hour on every code request, and `last-code` shows only a code from the last 10 minutes. **#7** the deploy waits until the home page names the version it just deployed (through the public resolver, then this machine's), not any answer. **#8, in part:** the staging admin test now holds a valid admin token, so only staging's own rule keeps it shut; the home page's version line is tested on its own (Miniflare has no version metadata binding), with the page's headers.

### Delivery, and production's sender (2026-11-28)

The owner received the code sent to their address through Email Service (Email Routing forwarded it on). Then: "when deploying to production, we should not use the staging domain to send email, but the production one `terno.app`". `configProblem` now requires each environment's sender on its own mail domain exactly (`MAIL_DOMAINS`: staging `staging.terno.app`, production `terno.app`), so staging can't send as terno.app and production, once it exists, can't send as staging; plan 298's checklist says how to onboard terno.app.

## The admin on staging's data (2026-11-28)

The owner chose to run staging's admin locally rather than put it behind Cloudflare Access: "lets do local, on stagings data, but we need then a `pnpm admin:production` too". `pnpm admin:staging` starts a local Worker on a free loopback port bound to staging's own D1 through wrangler's remote bindings (the developer's Cloudflare login), with staging's private state for Creem's test key and a fresh admin secret in a temporary env file, and opens it signed in. Nothing is exposed on the public address (`/admin` there is still a 404). Every page's header says "Staging's data" (`ADMIN_TARGET`), and the page title too, so it can't pass for a local mock. `pnpm admin:production` is the same for production and, until that environment exists, says so and starts nothing; production's live Creem key would also need the local admin to accept it, which is for the production plan. Seen live: the overview showed staging's one account, Pro, and its purchase.

Codex's review of it: six points, four taken. **#1** the local Worker on a deployed environment's data (`ADMIN_TARGET` set) serves `/admin` and nothing else: the app's routes (sign-in, checkout, the relay) answer 404, so none runs against staging's database bypassing staging's own rules (tested). **#4** the temporary secrets are removed once, whatever ends the run, a failed start included. **#6** the signed-out page names the command that opens this admin again (`pnpm admin:staging`). Not taken: **#2** wrangler's DevTools inspector can't be turned off from the CLI (only its programmatic API); it listens on 127.0.0.1 for this user only. **#3** the one-time login link in the browser opener's arguments works once, within a minute. **#5** two launches racing for one port: rare. Live: the overview on staging's data, the app's routes 404, and Ctrl-C freeing the port and the temporary secrets.
