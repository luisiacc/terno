# Plan 305: what Terno AI costs, per user, feature and model, in the admin

## The request

Relayed from the side chat (thread 28f2d2cb), the owner's words and decisions:

- A usage and cost dashboard in the cloud admin: per feature, per model and per user. The main view lists users with their monthly cost, with history by month and all-time totals. Switching the grouping should be easy. A user's drill-down shows request metrics only.
- Shown: cost, tokens in and out, cache, feature, model, outcome, and latency if it's cheap. "always only metrics, no content whatsoever".
- All the logic runs on the server. The app sends only a feature tag header (e.g. `X-Terno-Feature`), checked against an allowlist. An unknown value is recorded as "other", and a request without the header still works.
- A "nice dashboard with very useful information and nicely designed": margin against the $15 price, users near the $50 guard, cost per request by feature, cache hit rate, the costliest model, and the trend over months. Charts are inline SVG, nothing loaded from outside.
- A local command with mock data (e.g. `pnpm admin:demo`): fake users and about a year of requests. It never touches staging or production.
- Retention: "instead of 62 days lets do a year" for per-request detail, plus monthly rollups that last. Then, while this plan was in review, the owner replaced that:

  > for the database cap, lets be sure of not calculating the totals of each user from their current logs, we need to update them so even if each request of ai is deleted the data remains accurate, actually lets just not storr each ai request as a row, but just collect their totals and update those users totals with it, that way we wont have a problem with the database
- Estimate the database's growth against D1's limits.
- Keep the metric write off the path to the provider.
- Tests for: recording with no content stored, the header allowlist, the retention, the rollups, and the pages.

## What exists

- `ai_ledger` (migration 0001): one row per request id within a billing period. `reserve` inserts it already `dispatched` (one statement, under the guard). `settle` updates it once, with the verified cost or the maximum. `sweep` runs after the answer (`waitUntil`): it settles what a lost Worker left, and it deletes finished rows older than `LEDGER_KEEP_MS` (62 days), per account. `ai_spend` (0003) is a per-period counter kept by triggers.
- The relay already reads each answer's usage (`TokenUsage`: input, output, cache read, cache write) to price it (`usage.ts`), and then discards it. Only the cost is stored.
- Admin (plan 301): server-rendered HTML, no script (the CSP forbids it), English only, `href` with fixed paths. Its pages are an overview, an account, a purchase and the log. The account page shows "AI this period" with its last 20 ledger rows. The overview's "AI spend this month" sums `ai_ledger` by `settled_at`, which is a scan.
- `dev:mock` seeds a separate local database (`mock-data.mjs`), and `admin` opens a local admin signed in.
- The app: `AiService.managedTask(task, …)` builds one relay client per job (its cache key includes the job). `relayFetch` (`packages/ai/src/relay.ts`) sets the credential's headers on each request. The jobs are `AI_JOBS` (`packages/core/src/ai-routing.ts`).

## Design

### What the app sends

The app sends one header, `x-terno-feature: <job>`.

- `relayFetch` sets it when its config names a feature. `managedTask` passes its `task`.
- The values are listed once in `@terno/cloud-protocol` (`RELAY_FEATURES`, `RELAY_FEATURE_HEADER`), the wire contract both sides share. A core test checks that every `AI_JOBS` entry is listed.
- The relay never forwards the header: it builds upstream headers fresh (`upstreamHeaders`). The relay is reached only from the backend, so CORS is unchanged.
- On the server, the value is read once (`relay/feature.ts`). If it is absent, empty, too long or not listed, it is stored as `other`. It is never logged or echoed, and a request is never refused because of it.

### What the server keeps: totals, never a row per request

**The ledger is the guard's working table, not a history.** A request's row exists while the $50 guard needs it: it is reserved, then settled. After that it stays only as long as a retry of the same request id must be recognised. `LEDGER_KEEP_MS` drops from 62 days to **1 day**, deleted per account by the existing sweep. The ledger holds about a day of requests at most, whatever the number of users.

Four columns are added to carry one request's metrics into the totals; they go with the row:

- `feature`, set at reserve;
- `outcome`, set at settle;
- the four token counts, set at settle, **observed only**. They are null when the provider didn't report usage; a billing estimate is never recorded as tokens;
- `first_byte_ms`, the time from dispatch to the provider's headers, one `Date.now()`.

The request id is stored as a fixed-width hash of the SDK's idempotency key (22 characters, base64url SHA-256), never the key itself. Retries still match, and a caller can't put text into the table through that header.

**The guard's spend counter keeps its total when rows go.** Migration 0003's `ai_spend_delete` trigger subtracts a deleted row's settled cost. With rows now deleted after a day, that would hand a user's spend back mid-period and let them past $50. Migration 0004 replaces it: a deleted row gives back only what it still held in flight, and settled spend stays counted. The admin's account page, the lift action and the overview read `ai_spend` (plus lifts) instead of summing the ledger.

**Totals, updated as each request settles, kept for good:**

| table | key | read by |
| --- | --- | --- |
| `ai_usage_users` | account, month | the by-user view, a user's history and all-time totals, users per month |
| `ai_usage` | account, month, feature, upstream, model, outcome | a user's drill-down |
| `ai_usage_totals` | month, feature, upstream, model, outcome | tiles, the trend, by feature and by model |

- Each table counts:
  - `requests` (provider calls) and `refused`;
  - `metered` (calls with observed usage) and the four token sums;
  - `cost_micros` (billed);
  - `duration_ms`, `first_byte_ms` and `timed` (calls that got a response).
- The month is the UTC month in which the request settled.
- One write path for all three: a view, `ai_usage_add`, whose `INSTEAD OF INSERT` trigger adds a row's numbers to each table (an upsert). It is fed from three places:
  - the ledger's settle transition (`reserved`/`dispatched` → `settled`), with the cost as NEW − OLD;
  - a ledger insert that is already settled (mock data, tests);
  - the relay's refusal count.

  So the rule for adding up lives in one place, and every path counts.
- Deleting ledger rows touches none of it.

**Outcomes**:

- `ok`: usage verified.
- `no_usage`: answered without usage, charged the maximum.
- `provider_error`: the provider's error, which it doesn't bill.
- `failed`: unreachable, or the answer dropped; charged the maximum.
- `stopped`: the app went away mid-answer.
- `lost`: settled by the sweep.
- `refused`: the guard said no.

There is no `CHECK` list (plan 267). The admin reads an unknown value as itself.

**Refusals**: only the final guard refusal is counted, after the renewal retry, from `reserve` (`ai_guard`, or `too_large` against the ceiling). It is added in `waitUntil` once the refusal is answered. `ai_busy`, validation caps and pre-account refusals aren't counted. Refusals never enter cost per request, cache or latency: those divide by `requests`, `metered` and `timed`.

**The sweep's cut** gains a minute's margin past the provider timeout, so a stream that started a moment after its reservation isn't settled as `lost` while it is still live.

**Migration 0004** is shape only, plus one small backfill. It:

- adds the columns;
- creates the three tables, the view and the triggers;
- replaces `ai_spend_delete`;
- adds the existing settled rows into the totals (feature `other`, outcome `unknown`, month from `settled_at` or else `created_at`).

There are no users yet, so the backfill is staging's handful of rows.

### The relay path

- `reserve`: the same statement, with one more bound value (the feature).
- `settle`: the same statement, with six more bound values. Its triggers make three small indexed upserts inside that statement, as `ai_spend`'s trigger already does.
- The refusal count goes in `waitUntil`.

There is no new round trip and no new await before or after the provider. A settle was already awaited before a JSON answer returns; it stays one statement.

### Admin pages (English, no script, inline SVG)

Both pages are linked from the header ("Usage") and from each account page ("Usage →").

**`/admin/usage?month=YYYY-MM&by=user|feature|model`**: defaults to this month, by user. The month moves with ‹ › links, and the grouping is a three-way switch (links).

- Tiles:
  - the month's AI cost;
  - provider calls;
  - users with AI;
  - average cost per user against the $15 price, with the margin;
  - cache hit rate (cache read ÷ all input, metered calls only);
  - the costliest model, with its share;
  - refusals;
  - the database's size against D1's 10 GB (`meta.size_after`).
- The trend: twelve months of cost as bars, and the average cost per active user as a line against a dashed $15 line. Bars carry SVG `<title>` tooltips, and the chart has a text summary.
- Near the guard: accounts whose current period's `ai_spend` is at least 80% of $50 plus lifts, each with a meter and the period's end. The period comes from the one rule (`choosePro` + `budgetOf`).
- The grouped table (the top 200, with a note when there are more):
  - by user: email, cost, calls, tokens in and out, cache %, margin against $15 (a grant is "given", no revenue), share of the guard, all-time cost;
  - by feature or by model: calls, cost, cost per call, tokens, cache %, average latency and first byte, errors, refused, and a share bar.
- All-time totals.

**`/admin/usage/account?id=&month=`**: one user, metrics only:

- their all-time totals;
- cost by month for every month they have (a chart);
- this period's guard meter;
- the selected month by feature, by model and by outcome: calls, tokens in and out, cache read and write, cost, average duration and first byte.

Reads per page stay small. Tiles and the trend read `ai_usage_totals` (a few hundred rows). The by-user view reads one month of `ai_usage_users` (one row per user). All-time figures are read only for the users shown, by key.

- Numbers in SVG are finite and formatted, and labels go through `html`/`esc`.
- The login's `next` maps to the exact fixed paths. The `Location` header is built by `href`, and anything else goes to `/admin`.
- The CSP and `no-store` stay as they are.

### `pnpm admin:demo`

A root script runs `@terno/cloud admin:demo` (`scripts/admin-demo.mjs`):

1. It starts the mock server on its own port and its own local database (`.wrangler/mock-<port>`, removed when it stops), so two runs never share one. It is local only: `wrangler dev --local`, no remote binding.
2. It waits until the server answers HTTP, then opens `/admin/usage` signed in.
3. On Ctrl-C it stops only the server it started, by its PID.

The mock data:

- About 40 fictional `example.com` users over a year. They join through the year, so the base grows, and each has a persona: light, normal, heavy, near the guard, at the guard, given Pro.
- Their monthly totals go in through `ai_usage_add`, the same path the relay uses. The mix is Pro's routing: small jobs on Luna; drafting and Ask on Sonnet; filters on Opus; the planner on Haiku; categorizing on JEV. Mostly `ok`, with a few errors, `no_usage`, `stopped` and refusals.
- The guard personas keep their current-period ledger rows (they show the guard's states through the same triggers).
- Generated users get their current period's `ai_spend`.
- The seed is deterministic for a given time, empties every table including the totals first, and loads in seconds.

### Size against D1's limits

- **Ledger:** about one day of requests at any time. A row is about 450 B with its indexes, so even 100k requests a day is about 45 MB.
- **Totals:**

  | table | rows | size | per user-year |
  | --- | --- | --- | --- |
  | `ai_usage` | about 20 per user per month | about 250 B each with its key | about 60 KB |
  | `ai_usage_users` | 12 per user per year | — | about 2 KB |
  | `ai_usage_totals` | about 100 per month | — | (not per user) |

- **Against D1's 10 GB:** that is about **150,000 user-years of history**, for example 10,000 users for 15 years. If that's ever close, the per-user detail of old months can be folded into `ai_usage_users`. The size tile shows where we are.

## Tests

`apps/cloud/test/usage.test.ts` (Miniflare):

- **Recording:**
  - a JSON answer and a streamed one add feature, observed tokens (with cache), outcome `ok`, cost and first byte to all three tables;
  - a dump of every table and column contains no word of the prompt, the answer, an idempotency key, or a feature header that isn't listed.
- **Allowlist:**
  - a known job is kept;
  - an unknown, too long or markup value becomes `other`;
  - without the header the request still answers, as `other`;
  - the header never reaches the provider.
- **Outcomes:**
  - a provider error is `provider_error` at 0;
  - an answer with no usage is `no_usage` at the maximum, with no tokens recorded;
  - a stopped stream is `stopped` and records no estimated tokens;
  - a swept row is `lost`;
  - a final guard refusal adds one `refused` (not a call), and a refusal followed by a successful renewal adds none.
- **Totals survive deletion:**
  - a request's ledger row older than a day goes at the next sweep;
  - the totals and the period's `ai_spend` are unchanged;
  - the guard still refuses at $50 after the rows are gone.
- **Rollups:**
  - each table equals the sum of what was settled;
  - a row inserted already settled counts once;
  - the month is the UTC month it settled in.
- **Pages:**
  - `/admin/usage` in each grouping, and the drill-down, render with the numbers stored;
  - a stored address with markup is escaped;
  - a bad `month` or `by` falls back to the defaults;
  - a signed-out request gets 401;
  - the login's `next` accepts only the fixed paths (absolute, scheme-relative, backslash and encoded forms go to `/admin`);
  - the CSP has no script.
- **Index use** (`EXPLAIN QUERY PLAN`): the page queries use keys or indexes, never a scan of `ai_usage`.
- **Mock:**
  - it loads twice into an empty database with the same counts;
  - `/admin/usage` shows twelve months;
  - every user's drill-down renders;
  - the grant's requests fall in the month's bucket (database assertions).
- **The review test for 62 days** becomes the 1-day rule above.

App side:

- `relay.test.ts` (`packages/ai`): the header is set when a feature is given, and absent otherwise.
- A core test: every `AI_JOBS` entry is in `RELAY_FEATURES`.
- An `ai-service` test: a managed job's request carries its job.

Screenshots of both pages, light and dark, from the demo.

## Out of scope

- A scheduled cleanup of an idle account's last day of ledger rows (bounded: a day's requests).
- Revenue from Creem's own numbers (fees, tax, refunds). The margin is against the $15 list price.
- Alerts.

## Revisions after the Codex review

Twelve points. The owner's change, which keeps totals only and no row per request, answers several of them.

1. **Idempotency keys stored as given:** taken. The request id is now a fixed-width hash of the key.
2. **Rollup deltas and legacy rows:** taken as NEW − OLD for cost. Tokens are set once per settlement, and observed only. A `released` row never settled, so it has no metrics to clear.
3. **Migration compatibility:** taken.
   - The month falls back to `created_at` when `settled_at` is null.
   - Legacy rows count as outcome `unknown` with no tokens.
   - Triggers are written one per line for the harness's splitter.
   - The backfill is small: no users yet.
4. **Estimates shown as usage:** taken. Tokens are observed only (`metered`), and cost is what was billed.
5. **Sweep racing a live stream:** taken. The cut gets a minute's margin past the provider timeout.
6. **Detail expiry refunding spend; idle accounts; row size:** taken. The delete trigger keeps settled spend, the ledger keeps a day, and the key is fixed-width.
7. **The upsert is on the response path:** partly. It runs inside the settle statement that was already awaited, with no new round trip. A trigger failure rolling back a settle is the same risk `ai_spend`'s trigger already carries, so it isn't moved out.
8. **Refusal boundary:** taken. Only the final refusal from `reserve` is counted, after the renewal retry, and it is kept out of per-call denominators.
9. **Cursor ties:** moot. There is no per-request list.
10. **Rows read per page:** taken.
    - The global totals table serves the tiles and the trend.
    - `ai_usage_users` serves the user view.
    - All-time is read by key for the users shown.
    - The overview, the account page and the lift action read `ai_spend`.
11. **`next` and SVG safety:** taken.
12. **Demo races and reseeding:** taken. The demo uses a per-port database, waits for HTTP readiness, stops only its own child, resets the totals on reseed, and tests with database assertions.

## Built

- **App:** `relayFetch` sends `x-terno-feature` when its config names a feature, and `managedTask` passes its job.
- **Migration 0004:** the ledger's metric columns; `ai_usage`, `ai_usage_users` and `ai_usage_totals`, fed through the `ai_usage_add` view by the ledger's triggers; `ai_usage_months` (users per month, counted when a user's month first appears); `ai_spend_delete` keeping settled spend; the `ai_spend_level` index; the backfill.
- **Relay:**
  - `featureOf` reads the feature header.
  - `requestIdFor` hashes the retry key.
  - `settle` takes a `Settlement` (billed cost, observed usage, outcome, first byte).
  - `countRefusal` runs after the answer.
  - `release` covers a request abandoned before its call.
  - `LEDGER_KEEP_MS` is 1 day and `LOST_AFTER_MS` is the provider deadline plus a minute.
- **Admin:**
  - `/admin/usage`, with month links and a switch for by user, by feature or by model;
  - `/admin/usage/account`;
  - a "Usage" link in the header and on each account;
  - the overview, the account page and the lift action read `ai_spend` or the totals, never the ledger;
  - charts in `charts.ts`, reads in `usage-read.ts`, pages in `usage-pages.ts`;
  - the login takes `next` (exactly one of the admin's pages).
- **Demo:** `pnpm admin:demo` (`scripts/admin-demo.mjs`) and `mock-usage.mjs`. `dev.mjs --mock` keeps one mock database per run.

**Feature names (the owner, 2026-11-28):** "i dont get what ask,filters,reply,writing mean lets make those more clear on what feature they are". Each job shows as the feature the owner sees in the app, with a line on what it does:

| Job | Shown as |
| --- | --- |
| `summary` | Summaries |
| `categorize` | Sorting into categories |
| `filter` | Filter from a description |
| `followup` | Follow-ups |
| `dated` | Dates and deadlines |
| `digest` | Newsletter digest |
| `replyCheck` | Reply ready: needs a reply? |
| `reply` | Reply ready: drafts |
| `writing` | Write with AI |
| `intent` | Write with AI: your note |
| `voice` | Your writing style |
| `ask` | Ask: answers |
| `askPlan` | Ask: searching |

**Screenshots (light, dark, phone):**

- On a desktop, six tiles sit in a row and the two trend charts side by side. A user's single chart takes half the width.
- On a phone, the tiles go two to a row, and the wide tables scroll inside their own box.

## Codex code review (2026-11-28)

Twelve points: nine taken, one taken in part, two declined.

1. **Anthropic's server-side fallbacks** could bill other models' attempts at rates the reservation didn't price, and the totals would name the requested model. **Declined here.** The guard's reservation is plan 298's and this plan didn't change it; it is raised with the owner as its own question.
2. **Raw retry keys in existing rows:** taken. Migration 0004 deletes the finished rows after the backfill; their cost stays in the totals and `ai_spend`. **Not taken:** the retry-across-deploy double charge, which would need a retry in flight at the deploy (there are no users yet).
3. **A day-old lost attempt settled and deleted in one sweep,** so its retry was sent again: taken. Expiry runs from `settled_at`.
4. **Reservation time** is now written when the row is written, not when the Worker began. No test: the window is a slow upload.
5. **An abort before the call** releases the reservation (no call counted, a retry may go), instead of settling a phantom call at zero. No Miniflare test: the window is between two awaits.
6. **Partial input and cache tokens of a stopped stream:** declined. Recording them as metered would mix partial counts into the per-call averages. The billed cost is recorded.
7. **Taken in part:** the user table's "Of the guard" column is gone. It set a calendar month's cost against a billing period's ceiling; the near-the-guard list does that properly. "Paid" stays as "has a Creem subscription" (given-only accounts show "given").
8. **Outcome table:** calls and refusals are separate columns, and ordering is by the sums.
9. **Reads at scale:** users per month come from `ai_usage_months` (twelve rows), and near-the-guard candidates come by the `ai_spend_level` index.
10. **The demo** finds its own server by the PID in the admin file.
11. **The mock database** is per run (`.wrangler/mock-<pid>`), not per port.
12. **Tests:** exact before-and-after deltas in everyone's totals for one request, and no refusal counted when the renewal answers it.

Tests added:

- a day-old dispatched row retried is `lost` and answered as already processed, never sent again;
- the migration on a populated ledger (Node's SQLite): settled rows go into the totals, finished rows are deleted, in-flight rows and `ai_spend` are kept, and users are counted;
- outcomes ordered by their sums, with refusals apart from calls;
- the query plans for `ai_spend_level` and `ai_usage_months`;
- exact deltas in everyone's totals;
- no refusal counted after a renewal.

The first and third fail without their fixes.
