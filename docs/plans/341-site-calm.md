# Plan 341: terno.app, the calm email app

- **Status:** building, on `t3/calm-marketing-site`. The owner reviews the look before anything lands.
- **Builds on:** plan 97 (terno.app), 224 (“What matters” on the site), 254 (Linux downloads), 288 (People on the site), 110 (the site's copy catalog), 330 (one-click agents), and the pricing section's owner decisions (2026-11-30 to 12-01, `git log -- apps/site`).

## The request (verbatim, from the owner's brief to this agent)

> Redo Terno's marketing site (apps/site) around one positioning idea: Terno is the calm email app.
>
> More and more rival email apps keep launching […]. They all sell the same long feature list (needs-reply, promises, MCP, AI choices), usually with busy, button-heavy screens, and they all charge or take a card for a trial. Features no longer set anyone apart. The owner loves that Terno is simple, built around the "What matters" view, and lets you change how it looks. The site's job is to make Terno own one word, **calm**, and one outcome: you open your mail, see what needs you, and close it.
>
> - **Hero:** the outcome, not a feature list. Working line: "See what needs you. Then close it." The brand sign-off stays "Your mail, made to measure." Never use "Nothing slips".
> - **Problem before proof:** right after the hero, name the reader's pain in a line or two […]. Then show "What matters" answering it, with a real capture.
> - **The reasons it works**, each tied back to the outcome, a few lines each, real UI captures only: "What matters", promises you made, follow-ups that come back on their own, people waiting on you, archive one and every email like it goes (future mail included, no AI), instant search (numbers only as docs/PERFORMANCE.md states them), a design that fits you. Fewer, finished well, beats covering everything.
> - **Trust you can check:** mail stays on your computer, the code is readable (BSL: "source-available" or "read the code", NEVER "open source"), and real measured numbers.
> - **Free, loudly:** "Free. Every feature. No card." Pro is $15/month and adds AI only. Keep the pricing section's existing owner decisions.
> - **Mac and Linux** both prominent.
> - **Agents:** a short mention that Claude Code, Codex and Claude Desktop connect in one click (Settings → Agents, plan 330). Never show the old `claude mcp add terno --` command.
> - **Calm voice:** no hype, no exclamation marks, few words, generous space. Never name, show or compare with a rival. No eyebrow labels.
>
> Build the new page in both Letter and Lumen, recommend one, and set `SITE_DESIGN` to it in its own commit. Midnight may stay as a preview. Real app captures only, through the shots pipeline, `PREVIEW_LINES=0` (no preview lines). One clear call to action. Phone width, light and dark, AA, axe-clean, en and es.

## What exists

- Three home designs (`src/designs`): **Midnight** is `/` and `/es/` (`SITE_DESIGN`), **Lumen** and **Letter** are noindexed previews at `/designs/<id>/`. All three render the same copy: a hero ("The last email client you’ll try.", a "New · What matters" link above it), a long feature list (unified inbox, local, search, speed, triage, codes, themes, snippets, ⌘K, agents with a terminal session showing `claude mcp add terno -- …`, keyboard, source), then Terno Pro (What matters, the drafted reply, Ask, Follow-ups, People, the digest, summaries), and in Midnight only a Pricing section.
- **Pricing** (Midnight only, `parts/pricing.tsx` holds the lists): Free and Pro side by side in BoardUI's pricing layout; features listed by name, Free's ten (the owner: snippets, ⌘K and shortcuts on their own lines; no designs, sign-in codes or source code); each plan's mark in a tile, Free's quiet, Pro's the app's Sun of “What matters” on blue; Pro's one accent is the button's blue (hairline, wash, the "Save 20% yearly" chip, its first check); both buttons go to `#download` (Pro is bought in the app); prices are core's `PRO_MONTHLY`/`PRO_YEARLY`; the 14-day guarantee links the terms' Refunds; no "Nothing slips." header.
- **Pictures** (`public/shots`, `src/shots.json`): the free app's from `shots/shots.ts` on the showcase mailbox (no keys), the AI ones from the AI demo (`shots/demo-shots.ts`: What matters, Follow-ups, People) and `shots/ai-shots.ts`. All are taken with preview lines on (the app's default of 2); the owner shows emails without them.
- **Measured numbers** (`docs/PERFORMANCE.md`, each enforced by a test): search while typing, backend end to end, ~0.7 ms typical (≤ 5 ms p95 target) over 50k+ messages in 8 accounts on an M-series Mac; keystroke → results rendered in the real renderer ~9 ms p50 / ~20 ms p95 (3,000 threads); packaged app about 0.5 s from a warm start to the first mail painted. Plan 338's memory figures are the engine's alone (one process of several), so they don't make a whole-app claim.
- **What runs on AI:** “What matters”, the promises in it, Follow-ups and People run on AI (Pro, the user's own key or a model on their computer; one gate, plans 147 and 150). Archiving everything similar is a rule by sender, domain or list (`packages/backend/src/similar.ts`), no AI. The Free plan includes AI on your own key or a local model, so "every feature" is free.
- **Agents (plan 330):** Settings → Agents has Add for Claude Code, Codex and Claude Desktop; agents start read only (plan 183).
- The plain pages (privacy, terms, download, Linux, waitlist, 404) are always dark.

## Design

### The page, in order (Letter and Lumen)

One content model for both designs, so they can't drift. The copy is a new top-level key, `calm`, in `copy/en.ts` and `es.ts`; the order and pictures are in a new shared part, `parts/calm.ts`. Midnight keeps the keys it uses today (`hero`, `features`, `pro`, `whatMatters`, `stats`, `keys`, `closing`), marked as Midnight's; it gets no new work beyond what the shared parts force (below).

1. **Hero:** "See what needs you. Then close it." A one-sentence subtitle that says what Terno is ("the calm email app") and names “What matters”. Download for Mac and Download for Linux side by side (the page's one call to action, both prominent), and one quiet line under them: "Free · Every feature · No card" and the Windows waitlist link. No picture in the hero: the next section is the picture.
2. **The problem, then “What matters”** (`#what-matters`): the title names the pain ("Someone is waiting on you. Somewhere in there."), one line says what a busy inbox hides, one says what “What matters” does about it, then its real capture large. Under it, **promises** (the capture is full of "You said you’d…" lines, so it is the promise reason's picture too), and one muted line saying what runs on AI and how (Pro, or free with your own key or a local model).
3. **It keeps track for you:** Follow-ups (its capture, peeking up into a stage, as Pro's tiles do today) and People (its wide capture, cropped to the person's page on a phone, as today).
4. **It stays out of your way:** archive one and every one like it (the real offer snackbars), instant search (its section capture), and a design that fits you (the six designs, small, two by three on a phone; the counts are the app's, tested).
5. **Trust you can check:** three short parts: your mail stays on your computer (links the privacy policy), read the code (source-available on GitHub; the word "open source" appears nowhere on the page), and measured numbers: "0 Terno servers storing your mail", "0.7 ms" a typical search keystroke across 50,000 messages, "0.5 s" from a warm start to your mail, with a link to how they're measured (docs/PERFORMANCE.md on GitHub).
6. **Agents:** one title and one line: Settings → Agents connects Claude Code, Codex or Claude Desktop in one click; they start read only. Text only: no command, no terminal.
7. **Pricing** (`#pricing`): "Free. Every feature. No card." and a line under it, then the two plans exactly as the owner decided them in Midnight, in each design's colors.
8. **Closing:** "Your mail, made to measure." with both downloads again.
9. **Windows waitlist** (`#waitlist`), small, then the footer (Privacy, Terms, Source, License, the other language, © Luisiacc LLC).

The header: the logo, Pricing, the other language, Download (to the hero's buttons).

Dropped from these two designs (Midnight keeps them): the "New" link above the hero (“What matters” is the next section), unified inbox, sign-in codes, snippets, ⌘K, the keyboard grid, speed, the agents' terminal session, the drafted reply, Ask, the digest and summaries as sections (Pro's card still lists them by name), the palettes strip.

### Shared parts

- `parts/calm.ts`: the reasons in order with their pictures (`CALM_TRACK`, `CALM_QUIET`), the trust numbers' keys, and the link to PERFORMANCE.md.
- `parts/pricing.tsx` gains `PricingPlans`: the two plan cards' structure (marks, price, per, yearly, chip, button, lists with icons, the test ids), with class slots each design fills (as `Waitlist` and `AgentSession` take theirs). Midnight keeps its own markup (no effort there), which the existing test holds to the same ids.
- `parts/agents.tsx`: the setup line with `claude mcp add terno --` goes from Midnight's session too, so no page shows it.

### Copy

`calm` in en and es together; Spanish keeps «Lo importante», "ordenador", the app's words. `meta.title` and `meta.description` say calm; `pricing.title` becomes "Free. Every feature. No card." (Midnight shows it too). `features.open.body` loses "fully open source" (Midnight). Hero alternatives go to the report, not the page.

### Pictures

`pictureSettings` (`shots/lib.ts`) gains `previewLines: 0`, and the free app's pictures are retaken with `pnpm --filter @terno/site shots` (all of them, so Midnight's match). The AI demo's three (What matters, Follow-ups, People) have no preview lines in them and stay; retaking them needs the owner's keys and the demo, which this plan doesn't run.

### Design choice

Both designs are built in full. The report recommends one; `SITE_DESIGN` changes in its own commit, so it's one line to flip. With Letter or Lumen live, `/` and `/es/` follow the system's light or dark; the plain pages stay dark (a follow-up for the owner).

## Tests

- `render.test.ts`:
  - The calm page, in Letter and Lumen, en and es: sections in order (hero h1, `#what-matters`, the two groups, trust, agents, `#pricing`, closing, `#waitlist`); each reason's title, body and its picture's light and dark with alt text; the hero's two downloads before anything else and again in the closing; the note says free; no "open source", "Nothing slips" or `claude mcp add` anywhere on any home page; no rival's name.
  - The numbers quoted are PERFORMANCE.md's (the test reads the doc and finds each figure in it).
  - Pricing in every design: the existing owner test, now for all three.
  - Midnight's Pro, People and “What matters” tests run on Midnight by name.
  - `/` and `/es/` render `SITE_DESIGN`.
- `e2e/site.spec.ts`: axe in light and dark at 1440 and 390 px for every design (exists); `/es/` at 1440, 390 and 320; the What matters, Follow-ups and People pictures switch modes in the new page; People's phone crop in the new designs; the home page follows the system's scheme and the plain pages stay dark; Midnight's tests point at `/designs/midnight/`.
- Typecheck (es must match en) and lint.

## Perf

Static HTML, fewer pictures than today (lazy, only the shown mode loads), no new script.

## Out of scope

- Retaking the AI pictures (needs the owner's keys and the AI demo); restyling the plain pages for light mode; Midnight's look; deploying.

## Revisions after the Codex review

Codex (read-only) raised twelve points; each changes the design above where it differs.

1. **"Free. Every feature. No card."** stays, as the owner's line: the Free plan does include every feature, the AI ones on your own key or a local model. Codex is right that `LICENSING.md` and the Terms still ask larger organizations for a Pro seat; the owner said on 2026-11-30 that the organization limit is gone, but those two documents weren't changed. Left for the owner (the report names it); the page doesn't add a qualifier the owner has dropped.
2. **Trust says what's true:** Terno keeps your mail on your computer and syncs it straight with your mail servers; "the app needs no account" (Pro's confirmation is an email-based account); with AI on, each feature sends only what it needs and Pro's relay keeps none of it. The code: "Terno's source is on GitHub, under the Business Source License", not "every line is public".
3. **Numbers with what they time:** "0.7 ms, a search while you type, in Terno's engine, across 50,000 messages" and "0.5 s, from a warm start to your first mail", under "both are typical times from Terno's own tests, on a Mac with Apple silicon". "0 Terno servers" moves to the privacy words. The test matches each figure to its own row in PERFORMANCE.md, not a substring. "With no wait" is gone from search.
4. **AI said at the first AI claim:** the line saying “What matters”, promises, follow-ups and People run on AI (Pro, or free with your own key or a local model) sits in “What matters”' section, before the picture, linked to the privacy page's AI section. The hero says "lists what needs you", not "the few emails" (the capture shows 96 items). Promises: "Terno reads your sent mail for what you said you'd do … and puts it on the list for its day."
5. **Archive:** "Terno offers to archive the rest from the same sender, and the ones still to come. It's a plain rule, not AI, and one undo takes it all back." The picture is the offer itself (it names "+ new mail").
6. **Agents:** "Settings → Agents sets up Claude Code, Codex or Claude Desktop in one click. Terno gives agents read-only access unless you allow more.", linked to the privacy page's agents section.
7. **Themes:** "Six designs and twenty-four color themes for light and dark"; the new copy's counts are tested against the app's registry.
8. **One pricing implementation:** Midnight moves onto `PricingPlans` too (its tokens and pill buttons), so all three share one markup and one set of test ids. Prices stay the copy's, held to core's by the existing test.
9. **Midnight's tests render Midnight by name in both languages** (`homeIn(lang, "midnight")`); the browser menu test stops at the language link (the preview is English only); the interaction and network tests name the picture they use.
10. **Phones:** the downloads stack as before in both designs; the axe matrix adds 320 px for every design. The “What matters” phone crop was stale (measured on the old picture): it now starts at the lines (x 300). It still shows the sentences and lets the when column run off, as plan 224 chose.
11. **Preview lines:** `demo-shots.ts` sets `previewLines: 0` for its next run. Kept as they are: the AI demo's three pictures; People's person page shows its conversations' first lines (a retake needs the AI demo).
12. **Process:** the Codex code review, screenshots of both designs light, dark and phone before the `SITE_DESIGN` commit, and no new controls (every control is an existing part).

## Built

- Follow-ups' picture is too short for a peek stage (it floated in an empty box): it's a section picture on the design's stage, as the archive offer is.
- Two Midnight e2e tests were already failing at HEAD on stale selectors (the drafted reply's `.site-pro-ai-reply`, gone since the reply became its reading pane; “What matters”' `h3` title, an `h2` since 2026-12-01). They now test what Midnight is.

## What the Codex code review changed

Codex reviewed `f4ddefe0f..f1b02404f` and raised twelve points. Eleven are fixed, each held by a test that fails without the fix (`render.test.ts`, `e2e/site.spec.ts`); one is the owner's.

1. **Not fixed, the owner's call:** "Free. Every feature. No card." against `LICENSE`, `LICENSING.md` and the Terms, which still ask a larger organization for a Pro seat. The owner lifted that limit on 2026-11-30, but the documents weren't changed; they need the owner's own edit before the page goes live.
2. **Archive:** the offer appears when there are more like it, and Undo "puts them back and stops the rule" (mail the rule archived meanwhile stays archived, so "takes it all back" said too much).
3. **Search:** "All the mail you've synced", not every message (the sync window can leave older mail on the server).
4. **Letter's contrast:** the yearly chip's blue is darkened in light (`#2449d8`), Pro's button hovers to an opaque darker blue, and the header's Download hovers to ink, not to a faded blue.
5. **The archive offer is whole on a phone** in both designs (its right end, "+ new mail", is what says future mail is covered), and its alt text says so too.
6. **The numbers name what was timed:** the search figure is the backend's, end to end; the start figure ends at the first mail on screen. The test holds both labels in both languages.
7. **The Windows link** is underlined in Lumen's hero; Letter's waitlist section clears the sticky header.
8. **“What matters”' words:** each line has its day "when it has one"; the description no longer says "the few emails"; the Spanish title is "Alguien te está esperando" (not only a reply), and "Entrada guarda todo lo demás".
9. **People:** longest waiting first "and for how long; what you put off for later waits below".
10. **Landmarks and language:** the skip link sits inside the header in both designs, and Letter's language links carry `lang`.
11. **Tests that could pass on a bug:** the system-scheme test checks which picture is visible and which hidden; the light/dark switch test covers Letter too; the render test holds the order pain → AI line → picture → promises.
12. **Midnight's source line** says "Terno's source is on GitHub, under the Business Source License", as the calm page does.

## The owner's second round (2026-12-06)

> Letter stays the live design. […] App screenshots in the Atelier style, not Lumen. The owner finds Atelier calmer. Retake every app capture the site uses […] with the app's Atelier design, through the existing shots pipeline, with PREVIEW_LINES=0 and the showcase mailbox only. […] The exception is the "A look that fits you" section, which should still show the range of designs; you may open or lead it with Atelier. Don't run the AI demo with real keys for this. […]
>
> Every public page in the Letter style. Privacy, Terms, Download, Linux, the waitlist and confirmation pages, 404, and every other public page should use Letter, following light and dark like the home page, in en and es. Midnight may remain only as a /designs/ preview. […]
>
> Also check one thing from your screenshots: in letter-light-1440.png a dark pill sits over the heading […]. If it's the design-preview bar caught in a full-page capture, confirm it never shows on the live `/` page.

### Pictures in Atelier

- `pictureSettings` (`shots/lib.ts`) takes `PICTURE_DESIGN`, Atelier, in its own colors (Lumen with the GitHub palettes before); a shot that names a design or palette keeps its own. `demo-shots.ts` takes the same on its next run.
- Every `shots.ts` picture and the OG image retaken on the showcase mailbox. Lumen gets a picture of its own (`inbox-lumen`), since `inbox` is now Atelier; "A look that fits you" leads with Atelier, then Lumen and the rest (`DESIGN_SHOTS`).
- Search's section picture was framed from the search button, which Atelier doesn't have (its field stays open): it's framed from the list's title now, which every design has.
- **Not retaken:** the AI demo's pictures, “What matters” (`ai-what-matters`), Follow-ups' card (`ai-followups`) and People (`ai-people`), which the calm page shows, and `shots:ai`'s (Midnight's only). They need the AI demo, which won't start without the owner's keys. They stay in Lumen until `pnpm --filter @terno/site shots:demo` runs on a demo.

### Every other page in Letter

- `PAGE_DESIGN = "letter"` (`site.ts`) and `designOf(route)`: the home page renders its own design, every other page Letter, whatever `SITE_DESIGN` is. `html[data-design]` and the head's color scheme follow it; only Midnight's own preview is still dark.
- `parts/pages.tsx`: Letter's sticky bar (the skip link inside it; Pricing and Download lead back to the home page's sections; the same page in the other language), its 40rem column and its footer. Titles and leads in Letter's type.
- The pages' `--plain-*` tokens come from Letter's (`letter.css`), in light and dark, with new ones for the Linux cards' shadow and the waitlist outcomes; the `.site-plain` dark defaults and `html[data-design="plain"]` are gone. Policy sections clear the sticky bar (`scroll-mt-20`).
- The dark pill in the earlier capture was the design-preview bar (fixed to the viewport, so a full-page capture puts it mid-page). It renders only on `/designs/`; render and e2e tests hold that it never shows on a live page.

### Tests

`render.test.ts`: every other page renders in Letter with "light dark", Letter's header (skip link first, the way back to pricing and the download, the other language with `lang`); only Midnight's preview is dark-only; the preview bar only on `/designs/`. `site.spec.ts`: every other page follows the system in light and dark; the legal pages, the Linux page, the download stand-in, the waitlist's outcomes and the 404 are axe-clean and fit at 1440 and 390 px in both schemes; a policy's section lands clear of the sticky bar.

### What the Codex code review of the second round changed

Codex reviewed `c5d7b6a5f..fe75f7a51` and raised eight points; all are fixed, each with a test that fails without it.

1. **Outcomes under the sticky bar:** the waitlist's outcomes and the Linux page's `#unavailable` notice keep a scroll margin (`.site-outcome`); e2e holds each clear of the bar.
2. **Linux commands at 320 px:** the longest file name ran under the copy button. Below 360 px a file's name may now break after one of its hyphens, as the browser breaks text (`.site-cmd-word`); from 360 px up it stays whole, on a line of its own if it must, as plan 254 had it. e2e holds every command left of its button at 320 px in both languages, and every name on one line at 390 px.
3. **The waitlist field's edge** reaches 3:1 in both schemes (Letter's field: the muted ink a quarter toward the page), and the plain page's field is Letter's, its placeholder in Letter's muted ink. The home page's field gets the same edge.
4. **A Spanish 404:** `/es/404.html`, which Cloudflare's "404-page" serves for any miss under `/es/` (the nearest 404.html up the path), its way home to `/es/`; the dev server does the same.
5. **Inline links are underlined in their own color** (policies, terms, the Linux notice, the releases link), so they stand out from the text at rest.
6. **The Copy check** uses the outcome's green for the scheme (dark green in light).
7. **The sticky bar is near-opaque** (94 %), so the blue Download link keeps AA with a blue button scrolling under it.
8. **`shots:ai`'s kept captures** are thrown away when the pictures' look changes (the design and palettes join the window in its cache identity), so a kept Lumen picture can't go out beside Atelier ones.

## The owner's third round (2026-12-06)

> 1. Remove the organization-size limit everywhere (the owner approved this). […] Update LICENSE (keep it the Business Source License; change only the Additional Use Grant, or whatever carries the limit, so that no organization size needs a Pro seat), LICENSING.md and the Terms page (en and es). Then grep the whole repo for any other place that states the limit […]. Don't change the Change Date, the Change License or anything else in the licence.
> 2. App pictures in Atelier's own colours. […] Retake them with the Atelier design AND Atelier's own palette: the one the app pairs with Atelier by default […]. In "A look that fits you", each design's picture should likewise use its own default palette. Still don't run the AI demo with keys.
> 3. Every page other than the home page is light only. […] Leave the home page's behaviour as it is now.

### No organization-size limit

- `LICENSE`: only the Additional Use Grant changes. It was three cases ((a) personal non-business use, (b) a Small Organization, (c) a Pro subscriber or Seat) with the definitions of Organization, Small Organization (fewer than 100 people and less than US$5 million) and Seat, and a 30-day evaluation. It is now: "You may make production use of the Licensed Work, for personal or business purposes, including use by or on behalf of an organization of any size." The ban on selling Terno (the "Sell" paragraph), the Change Date and the Change License are as they were. The wording is the owner's own of bcd85cc0 (2026-10-31), when the limit was first lifted.
- `LICENSING.md`: free for personal and work use, by anyone, at an organization of any size; Pro is a subscription for Terno AI that nobody needs to use Terno; the contact line is for permission to sell only.
- The Terms (en and es, dated December 6, 2026): "Using the app" says anyone may use it free, for personal or business purposes, at an organization of any size, and that the licence doesn't allow selling it; "Business use" says Pro isn't needed for work and adds Terno AI.
- Searched the repo (README, CONTRIBUTING, docs, the site's copy, the app's i18n in en and es, Settings and About, the cloud server): nothing else stated the limit. The plans keep their history.
- `render.test.ts` holds the grant, LICENSING.md and both Terms to "any size" with no trace of the limit, and the Change Date and Change License to their words.

### Each picture in its design's own palette

- `pictureLook` names each picture's design and palettes outright from the design's definition (`@terno/ui` designs' `palette`: Atelier's is `atelier-light` and `atelier-dark`; Lumen's `lumen-light`/`lumen-dark`, and so on), and `shots.ts` checks, before every capture, that the app painted that design and palette (`<html data-design data-theme>`), failing the run otherwise.
- Every picture retaken: all 42 captures painted their own. The Atelier pictures came out the same bytes as the previous run, which had used the "design's own colors" setting: they were already in Atelier's palette. In dark, Atelier's own palette is Graphite's dark (the owner's choice in ed1426d0e).
- Still not Atelier: the AI demo's three (“What matters”, Follow-ups, People), in Lumen with the GitHub palettes, until a `shots:demo` run on a demo with the owner's keys (it takes the same names now).

### Every other page always light

- `schemeOf(route)` (`site.ts`): every other page `light`, a home page the system's, Midnight `dark`; it reaches `<html data-scheme>` through the template, the prerender and the dev server. Letter's dark rules skip `data-scheme="light"`; the head says `color-scheme: light` and a white bar; the waitlist's outcomes take their light colors. The pages' dark tokens, unreachable now, are gone.
- Tests: `render.test.ts` holds every other page to `light`, its head to `color-scheme: light`; `site.spec.ts` checks every other page (both languages, the Linux commands, the waitlist outcome, the Copy check) light under a dark system, axe-clean and fitting, and that the home page still follows the system.

### What the Codex code review of the third round changed

Codex reviewed `11ab7765f..cb834556c` and raised five points; all are fixed, each with a test that fails without it.

1. **The licence's contact sentence still named the limit** ("including subscriptions for Organizations that are not Small Organizations and permission to Sell"). It now reads "including permission to Sell", as bcd85cc0 had it. The test scans the whole licence, whatever its line breaks.
2. **The summaries narrowed the ban on selling** ("mainly"): LICENSING.md and the Terms in both languages now use the licence's own threshold, a product or service whose value comes "entirely or substantially" from Terno («total o sustancialmente»).
3. **The AI pictures' runners** check the painted design and palette before each capture too (`ai-shots.ts`, `demo-shots.ts`), so a failed appearance call stops the run instead of publishing a picture in another look.
4. **A browser's automatic dark theme** (Chrome's Auto Dark) could still darken a light-only page: those pages say `color-scheme: only light`, in the head and in CSS; e2e turns Chrome's automatic dark theme on and checks the page stays white.
5. **The waitlist's in-place outcome on /waitlist/** under a dark system is held to light's green and red by an e2e test (the theme test only saw the no-JS outcome).
