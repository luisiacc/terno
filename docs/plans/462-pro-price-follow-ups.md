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
3. `worker.test.ts` the deploy's steps and `priceProblem`.
4. `render.test.ts` the price module against core and the old-price scan.

## Out of scope

Deploying the site or the Worker. Until the site is deployed, terno.app says US$15.
