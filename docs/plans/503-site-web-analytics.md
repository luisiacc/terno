# Plan 503: Cloudflare Web Analytics on terno.app

- **Status:** live since 2026-12-19 (checked: the live pages load the script and Cloudflare accepts the report)
- **Changes:** plan 97 (the site ran only its own script), plan 363 (it counted downloads and no page views)

## The request

> i want to set some analytics on our page of marketing to see the details

Offered our own page counts, Cloudflare Web Analytics or PostHog, the owner chose **Cloudflare Web Analytics**, and added:

> the third party thing is for the app, not for the marketing page, the marketing site doesn't count onthat claim

## What exists

- terno.app is a Worker on a proxied Cloudflare zone; every response gets its headers in `src/worker/headers.ts`. The CSP allows scripts and connections from the site itself only.
- `download_counts` (plan 363) counts download clicks; `pnpm downloads` prints them. Nothing counts page views.
- The privacy page's "This website" section says the **site** has "no cookies, no tracking and no third-party scripts or fonts". The app's own promise ("no analytics and no tracking") is a separate section and stays true.

## Design

**Cloudflare's snippet, added by our own script, on the live site only.** `src/web-analytics.ts` makes the documented `<script type="module" src="…/beacon.min.js" data-cf-beacon='{"token": …}'>`, and `client.ts` calls it once. The beacon finds its tag by the attribute, so it doesn't matter that a script added it. Only on `terno.app`: previews, local builds and tests never load it.

The dashboard's automatic setup (Cloudflare adds the script at its edge) was the first design and was dropped: see the revisions.

**What the code changes:**

1. `src/csp.ts` (out of `headers.ts`): the policy by host. The live site also allows the one script and `https://cloudflareinsights.com`, where it reports; every other host keeps `'self'`.
2. The token is a constant: it names the site and is public in any page that uses it. A test refuses a placeholder, and the deploy runs the site's tests, so the site can't go out counting nothing.
3. The privacy page's "This website" section, `en` and `es`: which script, what it sends (the page, the page that led there, country, browser, system, kind of device, speed), and that it keeps nothing in the browser. "No tracking, no third-party scripts" goes. The app's promise is untouched.

**Where to see it:** Cloudflare dashboard → Web Analytics → terno.app: visits, page views, pages, referrers, countries, browsers, systems, devices, Core Web Vitals. Downloads stay in `pnpm downloads`.

## Tests

- `web-analytics.test.ts`: the snippet, the live site only (not `cloud.terno.app`, previews or local), a real token.
- `worker.test.ts`: the policy on the live site and on a preview, exactly.
- `render.test.ts`: the "This website" section in both languages; the app's section keeps its promise.
- `site.spec.ts`: this build served as terno.app under its real policy loads the script and reports with no console error; on another host nothing asks for it.
- After the deploy: the live page loads Cloudflare's own script and its report is accepted.

## Perf

One small deferred script after the page's own. Nothing in the Worker's path.

## Out of scope

- Anything in the app.
- Unique visitors, funnels, session recordings (Web Analytics has none).
- Joining page views to download clicks.

## Revisions after the Codex review

1. **No automatic setup.** It covers every host of the zone, `cloud.terno.app` (Pro's account and admin pages) included, and limiting it by hostname takes a paid plan's rules. Those pages' policy refuses every script, but a third party's tag has no place in them. Also, the docs say Free zones get it by default, and terno.app's live HTML has none, so it may not reach a Worker's pages at all. Our own snippet costs the `integrity` hash and one `connect-src` host.
2. **The downloads paragraph** says "nothing that tells one person from another is stored *with those counts*", so it doesn't speak for the page views.
3. **The waitlist paragraph is unchanged**, as Windows' copy replaces it by its exact words.
4. **"Things such as"** before what the script sends: the beacon also sends an id for the page load and timings.
5. **"You can check everything below" stays true**: with our own snippet, what the site loads is in the repo.
6. **The tests** check the site's and the app's sections apart, in both languages.

The code review then found: the policy didn't say how long Cloudflare keeps the reports (seven days, then a sample; now in both languages); the browser test couldn't tell a tag on another host from none, as that host's policy refuses the script first (it now looks for the tag); and the copy test passed without the disclosure's own words (now asserted).

Found on the way: `wrangler dev` now gives the Worker the route's host (`terno.app`), so every local page was redirected to https and the site's Playwright suite couldn't start. `--local-upstream` fixes it.
