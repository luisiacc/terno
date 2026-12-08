# Plan 363: count downloads on terno.app

- **Status:** built
- **Changes:** plan 97 (the site keeps only the waitlist), plan 254 (the download redirects)

## The request

After asking how many downloads each version had, and seeing GitHub's counts (a crawler fetches every file of every release once, nightlies included, so the Linux numbers are almost all a bot):

> who even dwnloads the linux ones/ can we see that?

> ok lets do that, where would ibe able to see this info?

> ok yes lets add those analytics data

> i mean no analytics on the app still, we are only tracking the app downloads here

> and its not on the app even, is on the site

## What exists

- terno.app is a Worker (`apps/site/src/worker`). Every download button is a path the Worker answers (`/download/mac`, `/download/mac-intel`, `/download/linux/{deb,deb-arm64,rpm,rpm-arm64}`): a 302 to that file in GitHub's latest stable release, or, with none, to the page that says where else (`download.ts`).
- GitHub counts each release file's downloads, and nothing else: no country, no referrer, no agent. Its counts include crawlers and links straight to GitHub.
- The site has one D1 database (`terno-site-waitlist`, binding `DB`) holding the waitlist, and `pnpm waitlist:csv` reads it through `wrangler d1 execute` with the owner's `wrangler login`. Workers observability is off.
- The privacy page's "This website" section says: "no cookies, no analytics", and stores only the waitlist.

## Design

**Only the site, only downloads.** The app gains nothing: no counting, no network, no setting. The site counts a click on one of its download paths and nothing else (no page views).

**What a download records: a daily tally, never an event.** One row per day and kind of download, and a count:

| column | value |
| --- | --- |
| `day` | the UTC date, `YYYY-MM-DD` |
| `file` | the release file it was sent to (`Terno-1.0.2-arm64.dmg`), or the path when there was none to send (`/download/mac-intel`) |
| `country` | Cloudflare's two-letter `request.cf.country`, `XX` when unknown |
| `referrer` | where the click came from: on terno.app its page (`terno.app/es/download/linux/`), elsewhere the host alone (`news.ycombinator.com`), `` for none |
| `os` | from the user agent: `mac`, `windows`, `linux`, `chromeos`, `android`, `ios`, `other` |
| `agent` | `bot` (no user agent, or one that names a crawler or a tool: bot, crawl, spider, curl, wget, python, Go's, Java's, headless…) or `browser` |
| `count` | how many |

No IP address, no full user agent, no query string, no time finer than the day: nothing that tells one person from another. Plan 267: descriptive columns, so no `CHECK` lists; the report reads a value it doesn't know as itself.

**One statement, after the response.** `INSERT … ON CONFLICT (day, file, country, referrer, os, agent) DO UPDATE SET count = count + 1`, handed to `ctx.waitUntil`, so the redirect never waits on D1 and a D1 failure never fails a download (it's caught and dropped).

**Separation.** `download.ts` keeps deciding where a path goes; it gains a `served(file)` callback in its deps, called with the file it redirected to (the URL's last segment) or `null` for the fallback. A new `download-counts.ts` owns the rest: `describe(req, target, file)` (pure: the row's key from the request) and `count(db, key)` (the upsert). `index.ts` wires them: `served: (file) => ctx.waitUntil(count(env.DB, describe(req, target, file)))`.

**What isn't counted.** A `HEAD`, a prefetch (`Sec-Purpose`/`Purpose: prefetch`), and clicks past a per-IP rate limit (a new `DOWNLOAD_LIMIT` binding, 10 a minute, keyed by IP in memory as the waitlist's is; the IP is never stored). The limit keeps one script from writing a row per random referrer, the only open-ended column; with referrers held to a host and 100 characters and own-site paths to 60, a day's rows stay small.

**Where to see it: `pnpm downloads`.** A script (`apps/site/scripts/downloads.mjs`, pure parts in `src/downloads-report.mjs`) reads the tallies with `wrangler d1 execute` (the same sign-in as `waitlist:csv`, no new token) and prints, for the last 30 days (`--days=N`, `--preview`, `--local` as `waitlist:csv`):

- per version and file: browser downloads, bot downloads, and GitHub's total for that file (through `gh api`, when `gh` is signed in; GitHub's is since the release, from anywhere);
- for browser downloads only: by country, by referrer, by system.

**Privacy page.** "This website" says it plainly, in `en` and `es`: the site counts downloads as a daily tally of the file, the country, the page or site the click came from, the kind of computer and whether it looks like a bot, and never stores the IP address or anything that identifies a person. "No cookies, no analytics" becomes "no cookies, no tracking"; the "updated" date moves.

## Tests

`worker.test.ts`, on the real migration in node:sqlite as the waitlist's are:

- `describe`: each system from real user agents (iPhone before Mac, Android before Linux, ChromeOS), bots and an empty agent, the referrer reduced to a host (or own page without query or hash), long or malformed referrers, a missing country.
- `count`: the first download makes a row, the same kind again adds one, another kind another row.
- the Worker: a download redirects and counts once through `waitUntil`; a `HEAD` and a prefetch redirect without counting; a rate-limited click redirects without counting; a D1 failure still redirects; the fallback counts the path; www and non-download paths count nothing.
- `downloads-report.mjs`: the query, grouping by version and file with GitHub's numbers beside, browsers only in the breakdowns, an unknown value shown as itself.
- deploy steps: unchanged (the migration step already applies every migration).

## Perf and resources

One D1 write per real download, after the response. Nothing on the redirect's path but building the key. No timers, no page views, no new network.

## Out of scope

- Page views or any analytics of the site's pages.
- Anything in the app.
- A dashboard: the report is a command.
- Counting downloads that go straight to GitHub (only GitHub sees those).

## Revisions after the Codex review

1. **Referrers are labels, never addresses.** A hostname can be an IP address or a customer's own subdomain, and a forged same-site path can hold an email. Stored values are now a closed set: one of the site's fixed pages by its path (`src/paths.ts`), `/blog/` for the blog's index and every post, `terno.app` for any other own path, a known source (`google`, `bing`, `duckduckgo`, `github`, `hackernews`, `reddit`, `x`, `linkedin`, `chatgpt`…), `other`, or `none`.
2. **Separate tallies, never their combination.** A six-column row with a count of one kept a visitor's whole profile. The table is now `download_counts (day, file, dimension, value, count)`: per file and day, one tally of `agent` (browser or bot) and, for browsers only, one each of `country`, `from` and `os`. Linux questions still have answers (the file is in every tally); no row ties a country to a source to a system.
3. **Bounded by design.** Every column is a closed set (validated file names, Cloudflare's two-letter codes, the labels above), so a day holds at most files × (2 + countries + sources + systems) rows whatever anyone sends; no retention job is needed. The rate limit stays, to keep one script from spending the D1 writes the waitlist shares.
4. **What the report says it is.** "Sent to the file", not "downloaded"; "bots" are agents that name themselves. A redirect to the fallback page (no file) is counted under its path and shown on its own line, never in a release's totals or the breakdowns.
5. **GET only.** A `HEAD`, `POST` or `OPTIONS` is answered as today and never counted; a prefetch is found by `prefetch` anywhere in `Sec-Purpose`/`Purpose` (`prefetch;prerender`).
6. **All of the counting is one caught background task.** Eligibility, the limiter (never awaited on the response path), the tallies and the write run inside `countDownload`, handed to `ctx.waitUntil`; anything it throws is dropped. Counts are best effort.
7. **Its own limiter namespaces**, `9603` (production) and `9604` (preview), apart from the waitlist's; a test reads `wrangler.jsonc`.
8. **The validated name.** `pickAssets` now keeps the asset's matched `name` beside its URL; the cache key is versioned (`…/latest-2`) so a deploy never reads the old shape.
9. **The harness.** `fakeDb` applies every migration in order, and the Worker tests collect `waitUntil` work and await it before reading counts; the cold-cache rush test also counts.
10. **The report's edges.** `--days` is an integer from 1 to 3650 (1 = today, UTC); D1's rows print even when `gh` is missing or fails, and GitHub's column then says `?`, never 0. `pnpm downloads` is wired in both package manifests.
11. **The privacy test.** The "Last updated" check moves to its own test with the new date, which also checks both languages' `#site` section for the disclosure; the waitlist paragraph no longer says the site stores only that.

## What the Codex code review changed

1. **"Never combined" was too strong.** With one browser click on a file in a day, its separate tallies can be put back together, so the privacy page no longer says "never combined". It says which clicks add which counts (browsers and bots; the three breakdowns only for a browser sent to a file), and what is never stored. Nothing that tells one person from another is kept either way.
2. **Linux apart from Mac.** The report's country, source and system breakdowns are now per platform (Mac, Linux), which is the question that started this.
3. **GitHub-only files show.** Every installer of a version in the report, and of the newest release even with no clicks, gets a row, so a file only crawlers fetched is visible beside zero site clicks.
4. **`?`, never an invented 0**, for a file GitHub didn't list.
5. **Output limits.** `gh` prints one `name<TAB>count` line per file (`--jq`), and both commands get a 64 MB buffer.
6. **Link previewers are bots** (Facebook's, WhatsApp's, Embedly's, Iframely's).
7. **The report's window has an upper bound** (`BETWEEN since AND today`), so a click after midnight UTC stays out of a report begun before it.
8. (with 1) **The privacy copy names the bot classification.**
9. **The Worker test proves counting outlives the response**: with the limiter held, the redirect returns while exactly one background task (the count) is still open, and the write lands once it's released; removing `waitUntil` fails it (checked). The D1-outage case now reaches D1.
10. **An agent value the report doesn't know** is listed apart, never added to browsers.

The tests also caught a bug the review didn't: a nightly's file (`Terno-1.0.3-nightly.1-arm64.dmg`) read as stable 1.0.3. Versions now skip nightlies.

## Verification

`pnpm exec vitest run --project unit apps/site` (worker and render suites), the site's typecheck and `oxlint --deny-warnings apps/site` pass. End to end with `wrangler dev` and a local D1: a Firefox-on-Linux click from `/download/linux/` was sent to the 1.0.2 `.deb` and counted browser, country, `/download/linux/` and linux; `curl` counted only as a bot; a `HEAD` wasn't counted; `pnpm downloads --local` printed it.

## Landing after the blog (plan 361)

The blog landed first and took plan number 361, so this plan became 363. Its `routes()` lists every blog post, and reading it from the Worker would have bundled the posts' content and broken the Worker's typecheck (the blog's TSX). The fixed pages' paths moved to `src/paths.ts`, which `site.ts` and the Worker both read; the Worker stays 13.7 KiB. The blog counts as one source, `/blog/`, so the set stays closed whatever a referrer's path says (a test holds it).
