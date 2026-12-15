# 462 · Pro's new price: the follow-ups to plan 459

## Request

Plan 459 ([459-pro-at-1199.md](459-pro-at-1199.md)) moved Pro to US$11.99 a month and US$94.99 a year. A second session built the same change in parallel (branch `t3/pro-price-1199-first`) and found it already on main. The owner's agent, on landing what main didn't have (2026-12-14): "land the gaps as a follow-up on top of main's plan 459, in this order of priority: 1 (the Terms' "Last updated" date), 2 (no checkout at a price the window didn't show, including refusing a server that can't state its price), 3 (the price check in `pnpm deploy:site`), and 4 (one site price module), since 3 builds on it. Land 5 (admin margins from the catalog) only if it rebases cleanly; otherwise leave it on the branch and say so. Rebase onto current main and keep plan 459's work wherever the two overlap; never overwrite it."

Everything plan 459 did stays as it is: its prices, products, catalog rows, App Store points, wording and the claim's revision (its Codex review #1).

## The gaps

1. **The Terms' date.** Plan 459 changed the Terms' Price point but left them "Last updated: December 7, 2026". They're dated December 14, 2026 (en, es, and `POLICY_DATES.terms`, which Windows' copy compares with). The Windows-ships test said "between the two dates, only the older moves" with the Terms as the older; it now works out which is older.
2. **No checkout at a price the window didn't show.** A window that shows a price but not which plans it showed (the built-in Pro before the plans are read, or plans read after it drew) passes `price` and no `revision`. `checkout` then opened on the plans last read, so a price change between the two charged a price the user never saw. Now a price without a revision is checked against the plans (those kept, or read, shared with a read already under way) before anything opens: at that price it goes on, on those plans; at another it says the new price, as `offerStill` already does for `offer_changed`. A server that can't state its price (no plans, or unreachable) sells nothing: "That plan isn't available right now" or "Terno's server can't be reached". The new price is formatted in the windows' locale (`localeTag()`, as the windows do), not `getLocale()`.
3. **`pnpm deploy:site` checks the price.** A production deploy asks `cloud.terno.app/v1/plans` what Pro sells for and stops if it isn't the site's price (monthly and yearly, in cents and currency), before the tests and again right before going live. Previews don't ask. Any failure (network, status, shape) stops with the step's message.
4. **One price for the site.** `apps/site/src/pro-price.mjs` holds US$11.99 and US$94.99, the month of a year (US$7.92) and the saving (34%); the pages, the Terms, the blog and the feeds read it, in plan 459's words. The deploy step (3) compares the catalog with it, and a test holds it to core's `PRO_MONTHLY` and `PRO_YEARLY`. A scan of every page and text file refuses the old prices.
5. **The admin's margins from the catalog** (only if it applies cleanly over plan 459's constants).

## Tests

Each comes with the fix and fails without it.

1. `render.test.ts` "plan 462: the Terms' Price point changed…"; `windows-ships.test.ts` "between the two".
2. `plan.test.ts` "plan 462: a window that showed a price but not which plans buys only at that price".
3. `worker.test.ts` the deploy's steps, `priceProblem` and `pricesAt`.
4. `render.test.ts` the price module against core, the old-price scan of every page and text file, and the source scan.

Run: the site's unit tests (257), `plan.test.ts` (77), the site's and the backend's typecheck, lint, and the e2e specs `pro-offer.spec.ts` and `first-run.spec.ts` (Pro's offer).

## What landed

1–4 as above. In 4, every page, post and text file renders byte for byte as plan 459 wrote it (checked by dumping all routes and text files before and after); the Spanish pages keep plan 459's "US$11.99", the Spanish Terms its "11,99 US$". Against production on 2026-12-14, `GET /v1/plans` answers 1199 and 9499 cents USD, so the deploy check passes today.

5 didn't apply: its commits conflict in seven files with plan 459's admin work (`usage-read.ts`, `usage-pages.ts`, `charts.ts`, `catalog.ts`, `wrangler.jsonc`, `scripts/deploy.mjs`, `yearly.test.ts`). It stays on `t3/pro-price-1199-first` (`ed4ebfe0e`, `6cbd13f5b`). Plan 459's margins against fixed US$11.99 and US$94.99 / 12 are right until the price next changes.

## Codex code review (of this series only)

1. **A pre-308 server rollback after the plans were kept** would open its own checkout at its own price: it ignores the revision and says no tier, which reads as Pro. Not changed: main already does the same for any window that sends a revision, and it needs production rolled back past plan 308 while an app holds plans from the newer server.
2. **A price without an interval skipped the check.** The contract says "monthly unless said", so a price shown is now a monthly choice, held to that price like any other (never Open checkout again). Test: `plan.test.ts` "a price shown without an interval…", fails without the fix.
3. **A malformed catalog with the right prices passes the deploy.** Not changed: an app that can't read the catalog falls back to the built-in Pro, which is the site's price, so terno.app still says what checkout charges.
4. **An outage read as a price change.** A catalog that can't be read now says so ("couldn't be read, so the price isn't confirmed: deploy again once cloud.terno.app answers"), at either check, never "put the new price on sale" or "the price changed". Test: `worker.test.ts`, the steps' test, fails without the fix.
5. **The deploy's tests mocked the read itself.** The read is now `pricesAt` beside the steps, tested with its own fetch (one request, `no-store`, `redirect: manual`, a timeout; 503, a redirect, not JSON and offline all unread), and a preview runs every step without asking once. Fails without the fix.
6. **The copy's tests passed with the prices hardcoded** (the strings are the same). A scan of the site's source now refuses Pro's price, its month or its saving anywhere but `pro-price.mjs` (only Free's US$0 and the Terms' US$50 cap are allowed). With plan 459's copy back, it lists 142 places.

## Out of scope

Deploying the site or the Worker. Until the site is deployed, terno.app says US$15.
