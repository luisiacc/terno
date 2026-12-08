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

## The owner's fourth round (2026-12-06): Atelier everywhere, a calm “What matters”

> Retake ALL pictures needed so that Atelier, with Atelier's own palette, is everywhere on the site. […] You're now authorized to run the AI demo capture […] with the repo's AI keys. […] Make “What matters” look calm. The current capture reads "5 missed and 9 to do today. 82 waiting on you", which contradicts the page. Capture it from a lighter state […]. Never fake or edit the UI. […] Extend the capture script's palette check to the AI captures so this can't drift again.

### What was retaken, and how

- **`shots:ai`** (the showcase mailbox, Sam Rivera, on real models through the owner's keys, read by the existing scripts and never printed): the summary, the drafted reply, ⌘J's two (generate, generated), Ask, the action, the rule, the digest, and now **“What matters”**, all in Atelier with `atelier-light`/`atelier-dark`, each capture checked against what the app painted (`checkLook`, also in `demo-shots.ts`).
- **“What matters” is the showcase's own list**: "3 waiting on you.", three lines (Priya, Isabella, Elena) and "7 newsletters · today's digest", with Earlier folded. Nothing is edited or marked done: it's the app's list for that mailbox on real models. The AI demo's written mailbox, prepared fresh for this round, showed 96 lines ("96 waiting on you"); left to one account it was still 9 or more, so the picture moved to `shots:ai`. It's taken at the width of the demo's earlier picture (960 CSS pixels, the app at 125 % of a 1200 window), so the site's frames and phone crop hold, and a little taller (740), so the sidebar's last account isn't cut. Its bar: 3 to 8 lines and a digest row that counts newsletters; the digest's model sometimes files every issue under "other" ("0 archived"), so the digest is re-prepared up to four times, and short of it the earlier capture stays.
- **People** (`shots:demo`, on a fresh AI demo prepared in a temp profile): Hamish Fairweather's page beside the list, in Atelier, with the sidebar's More folded as the app opens it.
- **The drafted reply follows plan 339**: where only Sam can decide (move the walkthrough or not), the card offers answers to choose from; the picture shows the card as the app gives it, its bar the answers' count and length. Its alt text and Midnight's Pro line say so (en and es).

### Not retaken: Follow-ups

Follow-ups' picture is still the earlier one (Lumen, GitHub light palette). Today's app found no unanswered question to picture in either mailbox: the fresh demo's sent-mail scan wrote three promises and no "awaiting" row (its `followups` table: `promise|open|3`), and the showcase's Follow-ups was empty ("Nothing to follow up") though it holds an unanswered request sent six days before its clock ("Raw files from the workshop shoot"). The owner's own demo profile, which the earlier picture came from, holds an earlier mailbox the demo refuses. Picturing a promise card under "No answer? It comes back." would misstate it, so the picture waits for a mailbox where the app finds one; the follow-up detection itself is worth a look in its own plan.

### Scripts

- `lib.ts`: Follow-ups' framing and its no-address check are shared (`openFollowup`, `followupHead`, `safeFollowupHead`), so `shots:ai` tries the showcase first and `shots:demo` takes it otherwise; `serveWeb` starts the renderer's preview in its own process group and stops the whole group (stopping pnpm alone had left vite servers running).
- `ai-shots.ts`: plan 324's list has no headings (it waited for one); the digest's bar reads its words whatever their line breaks; the reply's bar knows answers; “What matters” and Follow-ups are taken; the app's usage book is printed for a failed run too.
- `demo-shots.ts`: Follow-ups is reached under More when the sidebar folds it (plan 282); “What matters” is no longer taken there.

### Spend

The fresh ledger (`TERNO_AI_LEDGER`) stayed empty: neither pipeline writes it; both count in the app's own usage book. The demo's preparation: 139 requests, about US$0.15. `shots:ai`: ten runs (the first ones stopped on the old Reply ready, plan 324's headings and the digest's variance); the four that printed their book spent US$0.0173, US$0.0367, US$0.0306 and US$0.0230 (about 32 requests each), and the six before the book printed on failure about as much each at most, so `shots:ai` came to roughly US$0.25. In all, about US$0.40.

### What the Codex code review of the scripts changed

Eight points; six fixed, two left:

1. **Follow-ups' crop is checked again right before each capture** (`checkedFollowupHead`), not only when the conversation is chosen.
2. **A picture's light and dark are kept together or not at all**: `shots:ai` takes both aside (`.pending`) and keeps them only once both are taken.
3. **The renderer's preview** is signalled only while its group's leader, ours, still runs, and a Ctrl-C stops it too.
4. **The throwaway profile is removed** even when the key scan meets an unreadable file.
7. **“What matters” is never taken below its bar** with no earlier picture to keep, and its lines and digest row are counted in the window it's taken in.
8. **Follow-ups' card must be an unanswered question** (`data-kind="awaiting"`), never someone's promise to you, which shares the card.

Left: an earlier capture kept by a later run isn't checked against the mailbox it came from (the raw folder is keyed on the window and the look, and a mailbox change is rare), and the digest's re-preparation can read back the same empty result (one run in four got a digest with newsletters this way). Debug screenshots of the whole window stay in the run's own debug folder, never published.

## The owner's fifth round (2026-12-06): the home page is light only too

> The home page is light only too. `/` and `/es/` must always render in Letter's light look, whatever the visitor's system setting, like every other page now. The Midnight and Lumen previews under /designs/ may keep whatever they do.

- `schemeOf(route)` is `light` for every live page, the home page included; only the previews under `/designs/` keep their own (Midnight always dark, Letter's and Lumen's the system's).
- A light page shows its pictures' light captures whatever the system says (`styles.css` and the switch's state in `client.ts`), its picture frames and their tools in their light look; each picture's switch still shows the other mode on a click.
- Tests: `render.test.ts` holds `/` and `/es/` to `light` with `color-scheme: only light`, the previews to their own; `site.spec.ts` checks the home page in both languages light under a dark system (with every other page), axe-clean and fitting, its first picture the light capture with its switch saying so.

## The owner's sixth round (2026-12-06): honest about what's free and what's Pro

> we do charge for the pro plan with ai, we need to make that clear. we need to say the things that make the app really really good is the ai in the pro plan, and its costs because it uses ai.

"Free. Every feature. No card." said more than is true: the calm the page sells ("What matters", promises, follow-ups, People's waiting, drafted replies, summaries, Ask, the digest) runs on AI, and Terno's AI is Terno Pro, US$15 a month (US$144 a year; `PRO_MONTHLY`/`PRO_YEARLY` in `@terno/core`'s plan.ts, Pro's list `PRO_POINTS`).

### What the page says now (en; es the same in its words)

- **Description** (also what link previews show): "Terno is the calm email app for Mac and Linux. The email app is free and keeps your mailbox on your computer. Terno Pro, US$15 a month, adds the AI behind “What matters”: one calm list of what needs you."
- **Under the hero's buttons**, in place of "Free · Every feature · No card": "The email app is free. “What matters” and the AI behind it come with Terno Pro, US$15 a month." with See pricing, then the Windows waitlist on its own line.
- **“What matters”' section**, its AI line: "“What matters”, the promises in it, follow-ups and People run on AI, with Terno Pro." (was "… run on AI: Terno Pro, or free with your own key or a model on your computer.")
- **The group with Follow-ups and People**, a quiet line under its title: "Follow-ups and People run on AI, with Terno Pro."
- **Pricing's title**: "A free email app. Its AI is Terno Pro." (was "Free. Every feature. No card."; the tenth round makes it "Free to use. Unlock AI with Terno Pro."), and its body: "Accounts, one inbox for all of them, search, archiving, snippets, designs, shortcuts and the connector for your AI agents are free, with no account and no card. The AI that reads your mail for you, from “What matters” to drafted replies, is Terno Pro: every email it reads costs real money to run, so Pro is US$15 a month."
- **Free's card**: "The email app, on your computer, with no account and no sign-up." (was "The whole email app …"), "the email app, without AI" (was "everything but Terno AI"), "Keyboard shortcuts for your everyday mail" (was "… for everything": a shortcut to an AI view needs AI), and no "AI with your own key or a local model" point.
- **Pro's card**: "Everything in Free, plus the AI that makes Terno calm: no keys to set up and no usage bills."
- **Own keys, one quiet line under both plans**: "Rather use your own AI? Without Pro, you can set up your own Claude or OpenAI key, or a compatible model on your computer, in Settings → AI. A cloud provider bills you for what it reads, and the results depend on the model."
- **The closing**: "The email app is free for Mac and Linux, with no account and no card. Terno Pro adds the AI." (was "Free on Mac and Linux. No account, no card.")
- **Midnight's preview**: its hero note "The email app is free · macOS on Apple silicon and Linux", its closing "The email app is free. No account. No sign-up.", and its own-key note in the same honest words.

### Own keys in a release build, as checked in the code

A release build has no Dev mode (`devAi` is null), so the AI gate (`aiAllowed` in `apps/web/src/lib/ai.ts`) lets any user's own provider run; features turn on once a provider is ready (`aiFeaturesAvailable`). Settings → AI shows the provider picker (Claude, OpenAI, a local server) to anyone without Pro (`ai-tab.tsx`); under Pro, Terno AI is the only provider. So the own-key line stays, once, under Pro, without promising the same results: a local model may do less, and only a cloud provider bills.

### Tests

`render.test.ts`: no page, title, description or alt text in either language says every feature ("todas las funciones de IA", what Terno AI runs, aside); "no card" appears only about the free app; right under the hero, a line names Terno Pro at the app's price with a way to pricing; each section with an AI feature says it's Terno Pro's; pricing says why Pro costs money, gives own keys exactly one line, under the plans and never as a Free point; Free's list names no key or model; the review's corrections below hold.

### What the Codex review of the copy changed

Eight points against the app's behaviour; six taken: the description says the mailbox stays on the computer (with AI on, a feature sends what it needs); Midnight's hero note no longer puts "Free" under its AI pitch; the own-key line no longer promises "the same features" and says only a cloud provider bills; Midnight's own-key note says the same; "agents are free" became "the connector for your AI agents" (the agents are other apps); "Keyboard shortcuts for everything" became "for your everyday mail". Left: the Terms' Pro pause wording (accurate about the pause, not about this change) and Midnight's digest and summary lines (a preview's, unchanged here).

## The owner's seventh round (2026-12-06): no blank bands, the app in the hero

> shouldn't there be images here? showcasing the app and that feature.

Three blank bands on the live page (the owner's screenshots): under the hero, under "What you promised, kept in view.", and under "It keeps track, so you don't have to." with its note. No picture was broken: nothing was ever meant to be there. Each band was Letter's spacing with no picture beside it: a section's 176 px (`mt-44`) under the hero's waitlist line and under the promises' words (that reason had no picture: “What matters”' picture sat above it, after the section's own words), and a reason's 80 px under the group's one-line Pro note.

### What each spot shows now

- **The hero**: the app's window on “What matters” (`CALM_HERO`, the calm list from the showcase mailbox on real models, Atelier with its own light palette), under the words and the line that says it's Terno Pro's, wider than the column (Letter's `letter-wide`, Lumen's large window). It's the page's first picture and loads first (`fetchpriority=high`). “What matters”' section keeps its words (the pain, the answer, the Pro note) and no longer repeats the picture.
- **"What you promised, kept in view."**: a new real capture, `ai-promise`: the conversation where Sam told Daniel at Brooks Press "I'll call you tomorrow to go over the details" (showcase mailbox), opened from its line in What matters ("You said you'd call Daniel to go over the details. Was due yesterday"), with What matters' card under its subject: "Was due yesterday · You said you'd call Daniel to go over the details" with Done, Later, Change…, Hand to… and Remove (the reader's head, framed as Follow-ups' picture is: plan 342's `cardHead`, now shared as `HeadCard`). In the section that says “What matters”, the promises in it, follow-ups and People are Terno Pro's.
- **"It keeps track, so you don't have to."**: its picture was always Follow-ups' card under "No answer? It comes back."; the first reason under a section's title and note now sits closer (`first`: 48–56 px in Letter, 56–64 px in Lumen, from 64–80 and 80–112), so the note leads straight into it.

### The capture

`shots:ai` takes `ai-promise` after Follow-ups. The follow-ups reader reads a reply only once What matters' reader has read the conversation before it (plan 210), and on the showcase mailbox that reader works through some 300 messages first, about 20 minutes on real models: the step waits up to 30 minutes for the promise (`PROMISE_MS`), then opens it from its line in What matters, under Earlier, or from Sent, and frames it only when the head holds just the subject and a promise card with no address painted. `--only` now encodes only the pictures named, so a kept capture of another never overwrites a newer published one.

### Tests

`render.test.ts`: the hero's picture, light and dark, with its alt, after the Pro line and before the pain, once on the page and first to load; the promises' reason has its own picture with nothing between; the disclosure reads h2 → Pro note → promises → their picture. `site.spec.ts`: on `/`, `/es/` and Lumen's preview, at 1440 px and 390 px, every picture slot scrolled to shows one image that loaded (`complete`, `naturalWidth > 0`) at a real size, no picture request fails, and the first picture is the hero's.

### What the Codex code review changed

Nine points; eight taken, each with a test where a test can hold it:

- **Lumen's reasons lost their body type.** The new prop was named `lead`, like the class string it shadowed, so every reason's words printed `mt-4 true` (or `undefined`). Renamed `first` in both designs; `render.test.ts` now fails on any `true`, `false`, `undefined` or `null` in a class (it failed on the old file).
- **The load test scrolled a box that isn't one.** A picture's slot is `display: contents`; the test now scrolls the image it checks.
- **On a phone the promise lost its words.** A wide picture's 470 px phone frame leaves out its right quarter, and the promise's sentence runs to 83 % of the card. Its frame is now 112 % of the column (`site-snug`): only the card's right margin is left out, at about 0.72 of the app's size at 390 px. `site.spec.ts` checks 390 and 320 px in both calm designs (it failed without the rule: 74 % shown).
- **A rerun could picture another promise under Daniel's alt.** The wait is for Daniel's promise, the line opened is his, and the head must carry the conversation's subject (`HeadCard.subject`); a line that opens but can't be pictured falls back to Sent.
- **A finished promise, or a card with more on it, could pass.** The promise's line must still have its controls (`open`) and be alone on its card, with no "also" line (`alone`).
- **An unrelated `--only` run waited 30 minutes for the promise.** The step runs only when `ai-promise` is kept.
- **An encode could publish one mode beside an older run's other.** Every picture is written aside and put in place together once all are encoded; a failure removes what was written aside.
- **The dark picture and the 2× files went unchecked.** The test that fetches each AI picture's light and dark at 1× and 2× now includes the promise (on the calm designs; Midnight has none).
- **The alt text** names the conversation and the card's status in both languages ("vencía ayer"; "posponerla o cambiar la fecha" for Later and Change…).

Left: the hero's `loading="lazy"` with `fetchpriority="high"` is deliberate (an earlier Codex review, 2.3: a hidden lazy image is never fetched, so only the shown mode downloads).

## The owner's eighth round (2026-12-06): clean edges on the framed pictures

> In the promise picture … the bottom edge shows a faint, cut-off hairline below the card: the start of the next message's divider. Crop it cleaner so the picture ends just below the card with even padding. The space below the card should match the space above the subject line, and no partial line or element should show at any edge.

Fixed in the framing, so a rerun frames the same way:

- **The promise and Follow-ups' card** (`cardHead`, both share it): the frame ended 18 px under the card, and the next message's divider sits 16 px under it, so its top 2 px showed. The margin under the card is now the margin above the first line, measured (here the account line sits at the reader's top, which the frame never crosses: about 4.5 px each), and `safeCardHead` refuses a frame where anything else begins under the card inside it. Both retaken from the showcase mailbox on real models (`shots:ai --only=ai-followups,ai-promise`).
- **The archive offer** (`archive-detail`): its 16 px around the snack ran 4 px past its pane's bottom onto the window's background (Atelier's panes float on it), a band along the bottom. `around` takes `within`, the surface the element sits on (`surfaceUnder`: the first painted box under it), holds the frame on it and gives every side the tightest side's room (12 px).
- **Search** (`search-detail`): its frame began at the window's top, 4 px above the list pane, a band of the window's background along the top. It begins at the pane's top now.
- Each retaken in light and dark, 1× and 2× from the same capture; the site shows them as before (the promise at 112 % of the column on a phone).
- A promise-only run had failed on the digest's step after both captures, before anything was encoded: the digest's steps now run only when `--only` keeps What matters' or the digest's picture, and Follow-ups was encoded from that run's capture. The same run's promise came out as "You said you'd call Daniel tomorrow" beside "Was due yesterday": the promise now has a bar, no relative day ("today", "tonight", "tomorrow", "yesterday") in its own words; below it an earlier picture stays, or none is taken. That capture was set aside and the promise retaken.

### What the Codex review of the framing changed

Six points; five taken (the first was the promise still being retaken):

- The band under a card counts what paints there (a background, a border, an image, its own text), wherever its box starts: an element begun above may paint into it, and a bare wrapper there no longer refuses a clean frame.
- `surfaceUnder` looks under the element's middle and takes only a painted box that holds all of it (never a child or a smaller overlay); with none, the frame is refused rather than falling back to the window.
- A frame held `within` a surface is rounded inward, so it never takes a sliver past the edge.
- The promise's bar reads every part of its line but the card's own day ("Was due yesterday · …"), not only the last.
- A promise-only run no longer waits for the digest's row in What matters' step.

The archive offer and search were retaken after these, with the code as landed.

## The owner's ninth round (2026-12-07): picture, short text, picture

> 1. Remove the "Measured, not promised." block entirely … 2. Too much text in a row without pictures … no more than one short text block (a heading plus one or two sentences) between pictures, apart from the pricing section … cut copy hard … pair sections with real captures … merge or drop sections that don't earn a picture. 3. The first picture (under the hero) must be the normal app, not "What matters" … Move the "What matters" picture back into its own section.

The page ran six text blocks with no picture between the designs and pricing: "Calm you can check." (its title, mail on your computer, the code, the numbers) and the agents, then pricing, the closing and the waitlist.

### The page now (Letter; Lumen the same order)

1. The hero: title, one line, the downloads, the line that says “What matters” and its AI are Terno Pro, Windows' waitlist link → **the app**: the Inbox of every account with a conversation open (`inbox`, the showcase mailbox in Atelier, no preview lines; free, no Pro note). On a phone, its list.
2. “Someone is waiting on you.” and one sentence, the Pro line → **“What matters”** (`ai-what-matters`).
3. Promises → the promise's card. Follow-ups → the follow-up's card. People → People. (Parts of “What matters”: one Pro line above them covers the four.)
4. Archive one → the archive offer. Found as you type → search. A look that fits you → the six designs.
5. Your mail stays on your computer (with the privacy policy and the code on GitHub as links) → **Settings → Storage**: "8.0 MB used by Terno on this Mac" and its bar (`storage-detail`, new; framed on its pane, under its title, even all round; the rows under it list the showcase's empty Spam and Trash, so they're left out).
6. Bring your AI agents → **Settings → Agents**: Claude Code, Codex and Claude Desktop, each not set up yet, with Add (`agents-detail`, new; in the desktop app's narrowest window, 980 px, framed on their card down to the last app, never the "Other apps" copy block under them; on a phone it shows at about 0.6 of the app's size, and a tap opens it whole). The one-click rows need the desktop app's main, so the capture serves a render-probe build (test hooks, nothing drawn changes) and gives it the stand-in the plan 330 e2e uses.
7. Pricing (the one long text, with its plans).
8. The closing: one line and the downloads.

Gone: "Measured, not promised." (its numbers, its link and `PERFORMANCE_URL`), "Calm you can check." as a section ("Read the code" is a link under mail on your computer), the group titles "It keeps track…" and "And it stays out of your way." with their note, the pain's first sentence, and the home page's waitlist section (the hero's link goes to `/waitlist/`, the waitlist's own page).

### What was cut

- "Measured, not promised." with its two numbers (0.7 ms, 0.5 s), their sentence and "How they're measured" (`trust.numbers`, `PERFORMANCE_URL`, `.letter-stats`, `.lumen-tile`, the test that quoted docs/PERFORMANCE.md).
- "Calm you can check." (`trust.title`), "Read the code." as its own part (`trust.code`: its title and its sentence; the code is a link now), "It keeps track, so you don't have to." and "Follow-ups and People run on AI, with Terno Pro." (`track`: the Pro line above “What matters” names all four), "And it stays out of your way." (`quiet`).
- "A busy inbox hides the emails that matter: …" (the pain's first sentence), "… each with its day when it has one" and "Your Inbox keeps everything else." (`problem.answer`, folded into one shorter `problem.body`).
- Each part's words to a sentence or two: promises ("Terno reads your sent mail for …"), follow-ups ("even if you archived it"), People ("Choose someone to see …"), archive ("from the same sender", "Undo puts them back and stops the rule"), search ("The results change with each letter you type."), designs ("all checked for contrast. Change it whenever you like."), mail on your computer ("keeps your mail on your computer", "Pro's relay keeps none of it"), agents ("Terno gives agents read-only access" now "Agents only read, unless you allow more").
- The closing's "with no account and no card"; the home page's waitlist section (title, sentence and form: the hero's link goes to `/waitlist/`).
- On a phone, “What matters”' frame ends a little under its Earlier pill (it was half empty pane).

### Tests

`render.test.ts`: the order (hero, its picture, “What matters”, the five parts of the email app, pricing, the closing), and no waitlist section, the hero's link to `/waitlist/`; **the rhythm**: past the hero and before pricing, between two pictures one title at most and 48 words at most (the designs' grid one picture); each part's title, its words, then its own picture (light and dark, with its alt) and nothing between, “What matters”' parts as h3s in its section and the email app's as sections of their own; the Pro line before “What matters”' picture and its parts, naming each, and every AI picture in that section; the hero's picture is the Inbox, first to load, with no Pro note; the links under mail on your computer and agents, no command, nothing measured quoted. `site.spec.ts`: every picture slot loads at 1440 and 390 px with the Inbox first; the waitlist joins from the hero's link on its own page, with JS and without.

### What the Codex review changed

Ten points; nine taken:

- **The promise** is read from what you send, not guaranteed for whatever you type: "Terno reads what you send for promises like “I’ll send it Tuesday” and puts them on the list for their day."
- **The archive offer** says its scope: "when there are more from that sender".
- **Mail on your computer** says where AI's part goes: "With AI on, a feature sends only what it needs, and Pro’s relay keeps none of it." ("needs no account" left to pricing.)
- **Agents** read only *through Terno* (the apps and their providers decide the rest).
- **Spanish**: "una línea por asunto" (each, not one line in all).
- **Agents' picture** comes from the desktop app's narrowest window (980 px, `window-size.ts`), never the 640 px layout the app can't reach.
- **On a phone** the light/dark switch and the enlarge button don't sit over Storage's line or Agents' Add buttons (`site-tools-none`); a tap on the picture still opens it whole.
- **The rhythm test** counts paragraphs too (two at most: a part's words and one line of links or the Pro line) and checks the last gap, up to pricing.
- **The capture**: one interrupt handler stops both previews when a run serves the plain and the render-probe build.
- **The browser tests** start where readers do: the lazy-load test expects the Inbox's light picture first, and the no-JS waitlist follows the hero's link from `/es/`.

Left: “What matters”' phone crop still cuts its longest lines at the right (as it did before this round); it shows the list's shape and the Earlier pill, and a tap opens it whole.

## The owner's tenth round (2026-12-07): pricing's title

> "A free email app. Its AI is Terno Pro." needs to be better; "Unlock AI with Terno Pro."

Pricing's title is now "Free to use. Unlock AI with Terno Pro." (es: "Úsala gratis. Desbloquea la IA con Terno Pro.", the app being what you use: "Gratis para usar" read as a calque). The same split in the owner's words: the app is free, the AI is Pro's. The body under it still opens on what's free and then says why Pro costs money, so it follows the new title as it did the old. Letter and Lumen show it (Midnight's preview has its own pricing title); no meta or link-preview text repeats it, and nothing else on the page said "Its AI is Terno Pro". `render.test.ts` holds both titles.

## The owner's eleventh round (2026-12-07): pain first, the story in order, honest pictures

The owner approved eight changes from two outside reviews (a conversion copywriter's, `/tmp/terno-scratch/site-review-gemini.md`; seven simulated visitors, `/tmp/terno-scratch/site-visitors-7.md`): the page sold features more than pain. Every part now opens on the reader's problem and shows how Terno ends it, still a title and at most two short sentences between pictures.

### The page now (Letter; Lumen the same order)

| # | Title | Picture |
|---|---|---|
| 1 | See what needs you. Then close it. (with "Gmail, Outlook and IMAP · Mac and Linux · Windows coming" under the downloads, then the Pro line) | the Inbox (free) |
| 2 | Someone is waiting on you. Somewhere in there. (Runs on AI, with Terno Pro. What AI sends) | “What matters” beside the conversation its first line opens |
| 3 | Half of email is staring at a blank reply. (With Terno Pro.) | the drafted reply |
| 4 | You said you’d send it Tuesday. (With Terno Pro.) | the promise |
| 5 | You asked, and never heard back. (With Terno Pro.) | the follow-up |
| 6 | Stop piecing together what’s open with someone. (With Terno Pro.) | People |
| 7 | You know the answer is in there somewhere. (With Terno Pro.) | Ask your mail |
| 8 | You should know who can read your mail. (three rows: your mail, Terno Pro, agents; the privacy policy and the code on GitHub, Business Source License) | an account's AI switches, Settings → Accounts (`ai-account`, new) |
| 9 | A quiet email app, even with AI off. (everything from here on is free) | the six designs |
| 10 | Stop clearing the same store out of your inbox. | the archive offer |
| 11 | Finding one receipt shouldn’t mean checking every account. | search |
| 12 | Let your AI tools read your mail, and nothing more. | Settings → Agents, Claude Code set up (Read only) |
| 13 | Try it next to what you use now. | none (pricing follows) |
| 14 | Pricing, then the closing ("Your mail, made to measure.", the downloads, Windows' waitlist) | |

The trust block is the one place allowed more than a sentence or two: its three short rows (the owner asked for each of syncing, Pro's AI and agents). The rhythm test gives it 80 words; every other gap holds 48 and two paragraphs.

### Facts checked in the code (and what the copy says because of them)

- **Sending**: the AI never sends; Terno sends what you send or schedule, forwards you set up (a category's Forward to, even of mail the AI filed), or an agent allowed to send. So no "Terno never sends on its own": the drafted reply says "Nothing is sent until you send it."
- **Pro's AI**: the text a feature needs goes to the provider (Anthropic, OpenAI or TypeSafe AI, by task); Pro's server stores no content and logs only a request's id, kind, status and time. The copy says "Our server passes it on and keeps none of it" and promises nothing of the provider. "Relay" is gone from the page.
- **Agents**: on by default at Read only (not off), over a local socket on this computer, across every account (no per-account limit); Read and organize, and Read, organize and send, must be chosen. The copy: "only read, unless you allow more"; "Agents you connect on this computer can read it, and change nothing unless you allow it."
- **Removing an account** deletes Terno's copy on the computer (and, for Gmail, Terno's access), never mail on the server: "remove it any time".
- **Actions** (archive, trash, spam, read, star, folders and labels) reach the server; Terno's categories are local. "Your folders and labels stay on your server", "your phone's mail app stays in step".
- **Providers**: Gmail, Outlook (personal and Microsoft 365 work or school; not shared or delegated mailboxes, not on-premises Exchange), and IMAP (iCloud, Fastmail, Yahoo and others). "Gmail, Outlook and IMAP".
- **Phone**: no phone app; the provider's own app keeps working.
- **Search** is local, across accounts and the archive, over the synced mail (the last 180 days by default): "the mail it has synced", no "offline" claim.
- **Pro**: bought in the app (Creem's checkout), cancelled through "Manage subscription" (Creem's portal), 14-day money-back in the terms, one subscription for every account; US$144 a year is exactly US$12 a month.

### Softened or dropped

"Terno never sends on its own"; "off until you allow them" for agents; "only the message it needs … never kept" (the provider's keeping isn't Terno's to promise); "even offline"; "Pro's relay"; "every email it reads costs real money to run" (the owner, 2026-12-07: no line justifying the price); "Download Terno" kept as each plan's own button.

### Pictures

- **“What matters”** said "You and Elena agreed to put the journal first…" under "3 waiting on you": the line came from the conversation's AI summary, taken earlier in the run. The summary step now runs after What matters and People, so each line is the list's own ("Elena Sato wrote back about “Phase two…”"); Elena's message now asks first, too. The picture is the window with the first line's conversation open, so the list is a column whose lines wrap whole on a phone.
- **The showcase's older mail** said "Let me know what you think when you have a moment", which made Parcelpoint and Marta wait on you in What matters and People: the filler now asks nothing.
- **People** is the showcase's (4 with something open, What matters 3), Leo Martins first, taken by shots:ai; Midnight keeps its person-page crop.
- **Agents**: Claude Code set up (as after Add), Codex and Claude Desktop not yet, with Allow agents and Read only: the stand-in for the desktop app's main the plan 330 e2e uses (`__terno.agentAppsBridge`, a render-probe build).
- **The drafted reply** now starts above the conversation's line (its top cut it); **Ask** sits on the app's plain background (slivers of the dimmed list showed).
- **Storage's "8.0 MB"** is gone; trust's picture is an account's AI switches ("Use AI with this account. Off: its mail is never sent to the AI provider.").
- **On a phone**, no word is cut at a picture's edge: each part's picture shows whole, and the app's windows (the Inbox, “What matters”, People) show their list pane (`.site-app-shot`, its foot a class per picture: the CSP refuses inline styles).

### Pricing

The body says what's free and what's Pro, for every account, with no line justifying the price; the yearly price says its month ("or US$144 a year (US$12 a month)"); under Pro's button: "Subscribe in the app · Cancel anytime · 14-day money-back guarantee" (linked to the terms' Refunds), so "Buy in the app…" and the guarantee left Pro's list; Free's "Connect your AI agents (MCP)"; Pro's "Promises and follow-up reminders"; both buttons lead to the closing's downloads (`#get`), not back to the hero.

### What the Codex review of the copy changed

Twelve points against the code; all taken:

- **Drafted replies are off by default** (`replies.enabled: false`) and may offer nothing: "Turn it on, and when you open a message that waits on you, a reply can be ready…".
- **Promises**: read from what you *send*, each put on your list "on its day when it has one" (undated ones get a fallback reminder).
- **Follow-ups**: an archived question "shows up in Follow-ups", not back in the Inbox.
- **People** holds what you owe someone and the replies you're waiting on (their promises to you are Follow-ups'): it says so.
- **“What matters”** lists "what needs you" (no "only": the digest's row is there too); **pricing**: "one subscription for all your accounts" (an account can still have AI off).
- **Ask** links "the emails it cites".
- **Trust**: the Spanish "lo reenvía sin conservarlo" (the server keeps usage records, never the content); an agent reads "through Terno".
- **The free break**: "The next parts" (pricing follows) and "no Terno account"; the Spanish "quítala de Terno" and a plainer archive title.
- **Alt text**: the account's switches are on (the note says what off does), and “What matters”' and People's name no person or count a rerun could change.
- **Captures**: People has one publisher (shots:ai; shots:demo refuses it); “What matters”' line is opened only when its picture is wanted and has a line.
- **On a phone** the switch and enlarge buttons sit over no picture's words but the hero's; a tap still opens a picture whole (tested).

## The owner's twelfth round (2026-12-07): trust beside the doubt, a shorter page, stronger pictures

The owner approved fixes from two more reviews (`/tmp/terno-scratch/site-review-gemini-r2.md`, `/tmp/terno-scratch/site-visitors-7-r2.md`), with their own decisions over them: search works offline and may say so; Pro's providers' API terms don't train on your mail; no maker's name, the code readable on GitHub (Business Source License, never "open source"); the price only in pricing (gone from the hero's note and the description); no line justifying Pro's price, but a line on what Pro's AI is; pricing's title and the sign-off stay.

### The page now (Letter; Lumen the same order)

| # | Title | Picture |
|---|---|---|
| 1 | See what needs you. Then close it. Under the downloads: "Add one account and keep your current app; your phone's mail stays in step.", "Gmail, Outlook, iCloud and IMAP · Windows waitlist", "The email app is free, with no account and no card. The AI comes with Terno Pro. See pricing" | the Inbox (free), above the fold at 1440 × 800 and 900 |
| 2 | Someone is waiting on you. Somewhere in there. ("What matters" lists what needs you, you open one, mark it Done and it moves to Earlier; Runs on AI, with Terno Pro) | “What matters” as the read mailbox has it, its first line open with Done |
| 3 | You should know who can read your mail. (Your mail · Terno Pro, Anthropic and OpenAI named, their API terms · Local AI tools, only while Terno is running; privacy policy, the code on GitHub) | an account with "Use AI with this account" off (`ai-account`) |
| — | the quiet downloads (`#get-mid`) | |
| 4 | Half of email is staring at a blank reply. (With Terno Pro.) | the draft written in the composer (`ai-draft`, new) |
| 5 | You said Tuesday. They never wrote back. (promises and follow-ups, one part) | the promise, then the follow-up |
| 6 | Before you write back, know what’s still open. | People, Priya's page with two different asks open |
| 7 | You know the answer is in there somewhere. | Ask |
| 8 | A quiet email app, even with AI off. (six designs, twenty-four themes, snippets and shortcuts) | two looks, large: Graphite light, Lumen in Nord dark (the hero is Atelier) |
| 9 | Stop clearing the same store out of your inbox. | the archive offer |
| 10 | Finding one receipt shouldn’t mean checking every account. ("…even offline") | search for "payment" matching Studio and Outlook (`find-detail`, new) |
| 11 | Stop pasting emails into your AI tools. | Settings → Agents |
| 12 | Trying a new mail app shouldn’t mean switching. | none |
| 13 | Pricing, then the closing | |

Spacing is a third tighter (sections 128/96 px from 176/128, parts 64/56, the hero's top 80/48). "The next parts are all in the free app" is gone. On a phone every place to download leads with "Terno is for Mac and Linux. Open this page on your computer to download it." and "Copy download link" (the page's own address), the desktop buttons after it, quiet. The header's Download goes to the place to download nearest what's on screen (`data-nearest`, client.ts; the hero's without the script).

### Pricing

- Body: "The email app is free, with no account and no card. Terno Pro adds the AI: a set of models, each chosen for the work it does best, including the best models from OpenAI and Anthropic. One subscription covers all your accounts."
- Routing checked (`packages/core/src/ai-routing.ts`, managed runs): summaries, follow-ups, dated items, the digest, Reply ready's check and draft intents on OpenAI's gpt-6-luna; writing, voice, replies and Ask's answers on Claude Sonnet 5.5, Ask's plan on Haiku 5.5, filters on Opus 5.5; categorizing on TypeSafe AI's jev-latest. Hence "including", never "only" (the owner's rule).
- Free's label "the email app, without Terno AI"; its list: accounts, offline search, mail on your computer, archive similar mail together, six designs and twenty-four themes, categories and rules, snippets and shortcuts, agents (MCP). Pro's: everything in Free, “What matters” with an optional newsletter digest, replies drafted with AI in your style, promises and follow-ups, People, Ask.
- Each plan's button downloads: the Mac's without the script, the visitor's computer with it (Linux: the packages first, "Also for Mac" under it), on a phone the closing's downloads. "Subscribe in the app · Cancel anytime", then "14-day money-back guarantee" whole on its own line.

### Pictures

- **The drafted reply** is now the draft itself: Marta's "Dinner Saturday?" and the composer under it with "Yes, I'll bring the sourdough. Can my sister Alex come too?" written by Write with AI (⌘J), which every Pro user has; Reply ready stays off by default, so it isn't the picture.
- **“What matters”** is taken once its reader has read the whole showcase (about 14 minutes), not before: "5 waiting on you", of mixed kinds (an invitation at 2:00 PM, a comment due tomorrow, Priya, Marcus and Isabella waiting on answers, dinner Saturday at 7, a flight on Tuesday). The first line is open beside it with its Done and Later. The bar is now "what others ask beside another kind", with no cap on length (a shorter list would be a staged one); it opens your promise when the list has one, else the first line. One run listed the missed promise to call Daniel and one didn't (the model's reading varies); the picture is the later run's, encoded from that run's own screenshots, light and dark.
- **The showcase's older mail asks nothing in its subjects either**: Jonah's archived "Can you look at this before standup?", seeded several times, put seven near-identical "Answer Jonah…" asks in People and at the foot of “What matters”. It's "Notes from standup" now, and Elena's "Quick question about the logo files" is "Logo files, final".
- **People** picks the person whose open items are each a different ask (their first words differ): Priya Natarajan, two asks from one conversation.
- **Search**: "payment" across Studio and Outlook, in the list pane only, kept near its own size (440 px in Letter, 400 in Lumen), not blown up to the column.
- **The account**: "Use AI with this account" switched off, "Show in “What matters”" on.
- **The looks** reuse the free captures (`inbox-graphite`, `palette-nord`), the Nord one shown dark from the start (`Shot`'s `show`).

### Not captured honestly

- **The digest's row** in “What matters”: the digest is off by default, and with the read mailbox its row sits below the first screen of the list, so the picture doesn't show it.
- **Your promise in “What matters”** beside the others: the run whose list had one (1 missed, 9 waiting) still had the standup repeats; the clean run's reader didn't list it this time. People shows the promise (Daniel Brooks, "You promised", 2 days) in its list.

### What the Codex review of the copy changed

Twelve points against the code; eleven taken, one declined:

- **Trust**: the no-training terms are said of Anthropic and OpenAI by name (categorizing goes to TypeSafe AI, whose terms the owner didn't state); local AI tools work "only while Terno is running" (closing the last window leaves it running), and "each tool's own privacy terms apply".
- **Pricing's models** (declined): Codex asked to name TypeSafe AI; the owner's rule is "including the best models from OpenAI and Anthropic", which is true with a third provider.
- **Search** keeps the owner's line and says what it searches: "The mail Terno has synced is on your computer, so it's fast, even offline."
- **Done** moves an item to Earlier (struck through there), so "it moves to Earlier", not "it leaves the list".
- **Follow-ups** track a reply you're waiting on and remind you; **promises** go on "the day you gave, or with a reminder in a few days"; the Spanish title no longer reads as "you said it on Tuesday".
- **Your voice**: the style is learned, so "in your style once it has learned it"; pricing "Replies drafted with AI, in your style".
- **One click** sets a tool up, which then needs a restart: "then restart the tool".
- **The digest** is optional ("with an optional newsletter digest"); **archive** "similar mail together" (the offer is a choice, not one step); **People** "the longest open first" (items, not people).

### Tests

The order, the rhythm (places to download aren't words between pictures; trust's three rows 100 words), every part's pictures (promises has two), the looks, no price before pricing (and none in the description), the hero's lines, the three places to download with the phone's link first, the header's nearest Download, pricing's direct buttons, the guarantee whole on its line, the phone pictures (`ai-draft`, `find-detail`; “What matters”' phone foot now 512, at a gap between its rows), the hero above the fold at 1440 × 800 and 900, and pricing on a phone and on Linux.

## The owner's thirteenth round (2026-12-07): the last fixes, and “what matters” instead of “calm”

The owner's last round, from two more reviews (`/tmp/terno-scratch/site-review-gemini-r3.md`, `/tmp/terno-scratch/site-visitors-7-r3.md`): apply, check once, land, stop.

### The word

**Another app already uses “calm”** (the owner, 2026-12-07), so Terno moves off it: Terno owns “what matters”, the lead idea being that Terno shows what matters, so you see what needs you and then close it. No visible text on any page says calm, calma or tranquilo any more (the title, the description shared by every page, the hero's line, the free app's title, Pro's card, the Graphite picture's alt text). Nothing took its place as another mood word ("quiet inbox", "shouldn't feel loud" and "bandeja serena" went too); the plain thing is said instead:

- title: "Terno: email down to what matters" / "Terno: tu correo, reducido a lo importante"
- description: "Terno is an email app for Mac and Linux that shows what matters: see what needs you, then close it. The email app is free and keeps your mailbox on your computer. Terno Pro adds the AI behind “What matters”."
- hero: "All your accounts in one inbox on your computer, searchable as you type, even offline. Add Terno Pro, and it shows you what matters." (the line "See what needs you. Then close it." and the sign-off "Your mail, made to measure." stay; Codex's review: the free app alone doesn't show “What matters”, so the line gives it to Pro)
- the free app: "With AI off, it’s still a full email app." / "Make it look the way you like: six designs and twenty-four color themes, …"
- Pro's card: "Everything in Free, plus the AI behind “What matters”." (no keys-or-bills line)

The phrase leads in the title, the description, the hero and Pro's card; the view's own name stays where the view is (its section, pricing's list). Internal names (`parts/calm.ts`, `copy.calm`, `CALM_*`) stay. A unit test renders every page, in both languages, and finds no calm, calma or tranquil in a title, a description, the text or an alt text. "Replies go quiet" (the owner's own title) and the Midnight preview's design words aren't "calm" and stay.

### The page now (Letter; Lumen the same order)

| # | Title | Picture |
|---|---|---|
| 1 | See what needs you. Then close it. Two lines under the buttons: "Add Gmail, Outlook, iCloud or IMAP beside your current app; your phone’s mail stays in step." and "The email app is free; Terno Pro adds the AI. See pricing · Windows waitlist" | the Inbox |
| 2 | Finding one receipt shouldn’t mean checking every account. (free, the first win) | search across Studio and Outlook |
| 3 | Stop pasting emails into your AI tools. (free, for developers, near the top) | Settings → Agents |
| 4 | Someone is waiting on you. Somewhere in there. | “What matters” |
| 5 | You should know who can read your mail. (the licence link: "Business Source License, free for personal and work email") | an account with both AI switches off |
| 6 | Promises slip. Replies go quiet. (first of the AI: the strongest reason to pay) | the promise, then the follow-up |
| 7 | Half of email is staring at a blank reply. | a work reply written in the composer |
| 8 | Before you write back, know what’s still open. | People |
| 9 | You know the answer is in there somewhere. | Ask |
| 10 | With AI off, it’s still a full email app. | Graphite light, Lumen in Nord dark |
| 11 | Stop clearing the same store out of your inbox. | the archive offer |
| 12 | Pricing, then the closing | |

Gone: the download block halfway (it repeated the hero's) and "Trying a new mail app shouldn’t mean switching." (the hero says it). On a phone each place to download is the link to copy alone; the Mac and Linux buttons show only to a phone without the script that copies. The Mac button says "Apple silicon (M1 or later) · macOS 13+": the build is arm64 only (`apps/desktop/scripts/package.mjs` throws on any other architecture; the Worker serves only `-arm64.dmg`), and the bundled Electron's `LSMinimumSystemVersion` is 13.0. The phone's line names terno.app, so a failed copy still leaves the address to read.

### Pricing

- Body: "The email app is free. Terno Pro adds the AI: a set of models, each chosen for the work it does best, including the best models from OpenAI and Anthropic. One subscription covers all your accounts."
- Free's card: "The email app on your computer, with all your accounts in one inbox."; beside the price "the email app, without Terno AI · for Mac and Linux"; under its button, as Pro's terms are under Pro's, "No Terno account · No card" and "Free for personal and work email", and side by side the two cards share their rows (CSS subgrid), so each card's button and the lines under it start level whatever the words' lengths (an e2e test compares them); its blurb "All your accounts in one inbox, on your computer.". "No account" is now said once on the page.
- Own keys, plainly: "Without Pro, you can use your own Claude or OpenAI key, or a compatible model on your computer, in Settings → AI. A cloud provider bills you for its use, and results depend on the model."

### Pictures

- **Who can read your mail**: the account with both switches off, "Use AI with this account" and "Show in “What matters”" (the earlier one had the second on beside the first off).
- **The drafted reply** is a work email: Theo's "Q4 roadmap draft, comments by Friday", answered from "thank him, say I’ll add my comments in the doc by Thursday, and ask whether onboarding includes the new setup step" ("Hi Theo, Thanks for putting this together. I'll add my comments in the doc by Thursday. Does onboarding include the new setup step? Sam").
- **“What matters”**: "Flight to Lisbon." showed twice (Jonah's offsite and Skylark's check-in each gave one), and the lead counted 5 above 9 rows, because the lead counts what you have to act on (missed, to do today, waiting) and never plans (invites, trips, dinners). The showcase's bodies changed, their subjects (in the hero's Inbox) kept: Jonah's offsite no longer gives a landing time, Skylark's check-in no date, Marta asks whether you're free for dinner, Nadia asks for your screens before Thursday's review (no calendar invite), and Elena's message no longer adds a December deadline. The capture's bar now also checks, as the picture is taken, that every line is one the lead counts and none is said twice, and that a digest row is today's (a row an earlier step left "0 archived" turns the digest off, as it is by default). The picture: "6 waiting on you." over six lines (a comment on the Q4 roadmap due tomorrow, open with Done and Later; Priya, Marta, Marcus, Priya and Isabella waiting since when) and "7 newsletters · today’s digest". On a phone the crop shows every line and the digest row (`site-app-wm`, 650).
- The free pictures that open the changed conversations were retaken (`palette-*`, `code`, `search` and their details); the summary picture with Elena's old deadline is used on no page.

### Not done

- The run whose list held your promise (call Daniel, missed) also held the far deadline; the run that passed didn't list the promise, so the picture shows requests, deadlines and the digest, not a promise of yours. People still shows Daniel's promise.

### What the Codex review changed

Twelve points; all taken but one:

- **The hero** no longer says the free app shows what matters (it needs AI): the free inbox and search first, then "Add Terno Pro, and it shows you what matters."
- **On a phone** the line names terno.app (a refused copy leaves the address); pricing's buttons treat a narrow window as a phone too, as the places to download do; the e2e test checks the link to copy at both places.
- **The capture**: an "Automated mail" digest row is a live one; the digest switch is waited on.
- **Pricing**: the two cards share their grid rows, so the buttons and the lines under them start level (tested); "No Terno account" (an email app still needs your mail account); the own-key bill said of a cloud provider only.
- **The Mac button** adds macOS 13 (Electron's minimum).
- **Spanish**: "el texto que necesita cada función"; Graphite's alt text without "sobrio".
- Not taken: the summary picture (Elena's old deadline) is on no page.

## The owner's follow-ups to the thirteenth round (2026-12-07): the AI tools drawn, “What matters” with nothing open

Main moved first: the hero's subtitle is the owner's "…Add Terno Pro, and it filters out the noise and shows you what matters." (24ed2acdd).

### The AI tools' connector, drawn

The owner: "i think we should do a custom ui instead of a picture of the app, it would look better, maybe also with icons". "Stop pasting emails into your AI tools." now shows a drawing in real HTML and CSS (`parts/agents-art.tsx`) where the Settings → Agents capture was; every other part keeps its real picture.

- **What it shows**: Claude Code, Codex and Claude Desktop (the three Terno sets up in one click, plan 330), each with its own mark; "MCP" on the line to Terno's own icon, "On this computer", a "Read only" chip (the app's own level, `settings.agents.access.read`, the default) and "You can allow more" (the app offers Read and organize, and Read, organize and send); the accounts it reaches, the showcase's four with their diamonds in the app's colours; under it, "Only while Terno is running" (the app's own setting says "while Terno is open"; closing the last window leaves it running, so the site says running). Nothing says "all your mail": Spam and Trash are reached only on request (plan 184).
- **Marks**: Claude's (in its own orange) and OpenAI's (monochrome, the ink), the paths from simple-icons 13.21.0 (CC0), as the launch films use them, in `parts/agent-marks.tsx`: a company's mark isn't an icon (AGENTS.md, plan 276). Terno's is the site's `Logo`, the app icon. The glyphs (Laptop, ShieldCheck) come from `@terno/ui/icons`.
- **Look**: Letter's own: white cards with hairlines on a soft panel the size of a picture, as its neighbours are framed; no motion. Side by side when the drawing has room (a container query, `@min-[34rem]`), stacked on a phone and in Lumen's narrower half (where it sits in Lumen's own stage, with no panel of its own). No inline style (the CSP refuses them).
- **Accessible**: one picture to assistive technology, `role="img"` with its whole sentence: "Claude Code, Codex and Claude Desktop connect over MCP to Terno on this computer, which reaches your mail accounts. Agents can only read, unless you allow more, and only while Terno is running." (es: "…solo con Terno en marcha."). axe is clean in light and dark.
- **Tests**: the rhythm test counts the drawing as one picture and its few words as its own; the part test finds the drawing in the agents part and no picture; a test checks the marks (Claude, OpenAI, Claude), Terno's icon, the words, the label and no inline style; the picture-slot e2e test checks the drawn slot is shown, at a real size, within the screen, and on a phone that nothing passes the screen's edge.

### “What matters”, nothing open, zoomed out

The owner: "i think we need a bit more zoom out so there seems more white space, also wouldn't it look cleaner to just show the list without clicking an item here?"

- **Nothing open** (it overrides the thirteenth round's "first line open with Done"): with nothing open the app draws “What matters” as one centred column, the reader gone, so the picture is the list alone with room around it. The capture opens nothing and presses no key (Escape could close something else, Codex review), and checks, as the picture is taken, that no conversation, digest page or line is open.
- **Zoomed out**: taken in a 1440 × 900 window (the others are 1280 × 800), so the app reads smaller in a picture the page shows at the same size; its words still read at 1440 wide (about 10 px). A 1600 × 1000 window was tried and was too small to read comfortably. The hero's Inbox and People keep 1280 × 800: they have a conversation open, and beside a list alone a different zoom didn't look better.
- **The picture**: "1 missed. 5 waiting on you." over six lines, each once (your promise to call Daniel, was due yesterday; a comment on the Q4 roadmap draft by tomorrow; Marta's dinner by Sat; Priya, Marcus and Isabella waiting since when), then "7 newsletters · today's digest" and the closed Earlier pill.
- **The bar** now also refuses a promise of yours that quotes a relative day its own line contradicts (one run said "You said you'd call Daniel tomorrow…" beside "Was due yesterday"), and checks the whole bar again on the rows as taken. Runs that missed it: a "Thursday walkthrough" plan the lead doesn't count; "Saturday morning ride with Hopper", from the showcase's archived Hopper receipts titled "Your Saturday morning ride with Hopper", which read as a ride ahead (retitled "Receipt for your Saturday morning ride", the two search pictures that show them retaken); and a digest page reopened after the step switched the digest off (the step no longer switches it).
- **On a phone** the crop is the column (x 516–1157 of the 1440 window, `--frame`, `--pane-x`, `--pane-w` per picture in styles.css), down past its Earlier pill; the e2e test checks the picture's own width against the crop's.

### What the Codex review changed

Eight points, all taken: the capture window and the phone crop agree with the picture published (and the test checks the picture's width); no Escape, and "nothing open" covers the digest page and a line marked open; the whole bar again as taken, and no promise quoting a contradicted relative day; the drawing's sentence says "By default they only read" and the Spanish "Puedes darles más permisos"; the drawing's level checked against the app's own default (`DEFAULT_AGENTS`) and its catalogs; the phone test checks both edges, `/es/` too, and one column at 320 px; the Spanish alt text of “What matters”.

### The hero's Inbox, zoomed out and sharper

Main moved first: Pro's card lists Unlimited devices (e06f9b969). The owner, on the hero's picture: "lets zoom out a bit on this screenshot and take it again, so it looks less filled, make sure you have a big window, and maybe kind of zoomed in, so the actual app looks more crisp and higher quality."

- **A bigger window**: 1520 × 950 (`HERO_WINDOW`, the others' 1.6 shape), so the app reads smaller and roomier in a picture the page shows at the same size (1088 px wide at 1440). Its words read at about 9.5 px at 1× and sharply at 2×; 1600 was too small to read comfortably for “What matters”, so 1520 is the largest kept.
- **Sharper**: captures are already 2× device pixels, published as a 1× and a 2× WebP behind a width-based srcset. What makes a picture sharp on the page is its file's width against the width it's shown at: the hero's 2× file is now 3040 px for 1088 (about 2.8 device pixels to each of the page's, 2.35 before), so it stays sharp on Retina and at the browser's zoom, without a 3× file. “What matters” (1440 window, 2880 px, about 2.65) is already as sharp at its zoom, so it isn't retaken; People and the section pictures keep their windows (People has a conversation open beside its list, like the old hero, and beside the new one a different zoom didn't look better).
- **On a phone** the hero's crop is the same list pane (x 242–632) in a wider window (`site-app-hero`, `--frame: 1520`).
- **Weight** (the page's pictures, all loaded): a 1440 desktop at 2× 1,244 KB before, 1,195 KB after (the hero's 2× file 214 KB → 238 KB; the total moved with which lazy pictures the scroll reached); a phone at 3× 1,258 KB → 1,295 KB (it takes the hero's 2× file for its crop, as before).
- **Tests**: the hero's pictures are `HERO_WINDOW` in both modes, its 2× file has at least 2.5 device pixels to each of the page's at the widest it's shown, and the phone crop test reads the hero's window width.
- **What the Codex review changed** (five points, all taken): the Open Graph image is cropped from the window's top 79 % at the 1200:630 shape (the bigger window had put the reply row on its edge), rebuilt from the new capture; each window picture's phone `sizes` is its crop's real width (`parts/app-crop.ts`, the frame over the pane, checked against styles.css), so a 1× phone takes the 1× file where `400vw` sent it the 2× one; an e2e test checks the file a Retina desktop and a 1× phone actually pick (`currentSrc`); the crop test decodes the 1× file and checks its width; `unified-detail` (Midnight's) has a capture of its own in the others' window, so a retake never follows the hero's.

### A FAQ, and no language link in the header

Main moved first: the “What matters” line ends at "mark it Done." (3079d9d78). The owner: "lets not have the 'espanol' link on the top at all, have other links, also we need a faq, look in the competitors and what's common. a faq must be about apple intelligence and why not use it, the response is because its terrible and very inaccurate, and we can't use something that's that bad and hallucinates terribly".

**The header**, on every page and in every design: no language link (Midnight's language menu is gone too). The bar holds Pricing, FAQ (to the home page's questions), Privacy (from 640 px; on a phone it's in the footer) and Download, on one row at 320 px in both languages (es: Precios, Preguntas, Privacidad, Descargar). The footer keeps the same page in the other language, and the hreflang alternates stay.

**What other email apps' FAQs ask** (the owner asked; read 2026-12-07, eight sites, six with a FAQ: Bloop, bytemail, GotEmail, Glassmail, Tern, Scape; Sunflower has none, and no email app called Automail was found):

| topic | sites asking |
|---|---|
| does my mail go through your servers; can you or your staff read it | 6 |
| which accounts or providers work; several inboxes | 5 |
| the pricing model (one-time, subscription, which plan) | 4 |
| a free trial; try before buying | 4 |
| refunds and cancelling | 4 |
| how many devices; a new Mac | 4 |
| what it needs to run (macOS version, Intel) | 4 |
| an iPhone app | 4 |
| does the AI cost extra; what the AI needs | 3 |
| teams and company licences | 3 |
| does the AI read my mail or train on it | 2 |
| can Claude, Codex or Cursor use my mail | 2 |
| do I have to replace my current app | 2 |
| Windows, Linux or Android | 2 |
| Gmail's shortcuts; languages | 2 each |
| offline; encryption; deleting everything; analytics; tracking; feature checks; support | 1 each |

None asked whether the code can be seen or about bringing one's own AI key.

**Terno's ten** (after pricing, before the closing; each a native `details`, closed; FAQPage JSON-LD with the same words, a link left as its words): where mail is kept and offline; who can read it and whether the AI trains on it; which accounts; keeping the current app; Windows, iPhone or Android (with the Mac's requirements); what's free and what Pro adds (with devices); cancelling and refunds; an own key or a local model; the code; and Apple Intelligence. Left out: a trial (the app is free; Pro's 14-day refund is in the cancelling answer), teams (no team plan), languages, Gmail's shortcuts.

**Apple Intelligence**, from plan 336's measurements (branch `t3/benchmark-apple-intelligence`, not on main, so not linked), not adjectives: "We tested Apple’s on-device model on Terno’s own tasks (macOS 26, December 2026). In our tests, about half the summaries it wrote held a claim that could make you act wrongly, two in three of its drafts added a fact or a promise you never made, and it put mail in the right category about 3 times in 10. “What matters” didn’t fit in its 4,096-token window at all. A wrong summary is worse than none, so Terno uses the models that did best in our tests. We’ll test it again as it improves." (Summaries with a high-severity invented claim 50% / 53% by the two judges; drafts with any invention 73% / 67%; categories exactly right 31% / 26%; “What matters”' prompt alone about 7,250 tokens.) A unit test pins these to the plan's figures in its comment and refuses an adjective.

**Tests**: the header has no language link and the footer has it, on the home pages and every other page; the questions render after pricing, in both languages and both calm designs, closed, their words the copy's; the JSON-LD's questions and answers are the visible ones; Midnight has no FAQPage; the header stays one row at 390 and 320 px (two links on a phone in Lumen, three in Letter, four from 640 px); the questions open and close by keyboard.

**What the Codex review changed** (eleven points; ten taken in the FAQ):

- **Who can read my mail**: "never sends your mail to us" contradicted Pro's relay; now "Your mailbox stays on your computer. Once you have Terno Pro, the text an AI feature needs passes through our server to its provider (Anthropic, OpenAI, or TypeSafe AI for sorting), and we don’t keep it."
- **Offline**: what you send or archive "waits in a queue and is retried" (the outbox is durable and retries on reconnect; a send a server may have taken is marked unknown, never sent twice), not "goes out".
- **Accounts**: IMAP and SMTP with a password or an app password; Microsoft's own sign-in takes Outlook.com and Microsoft 365 mailboxes, not shared or delegated ones; the on-premises Exchange claim is gone (one offering IMAP can work).
- **Refunds**: how to ask, "email support@terno.app within 14 days of paying" (the Terms' words; their exception stays in the linked Terms).
- **The licence**: "selling it, or paid services built substantially on it, needs our permission".
- **Pro**: "gives you the AI with nothing to set up" (the features run on an own key too, so they aren't Pro's alone).
- **Apple**: "in our tests", "the summaries it wrote", "the models that did best in our tests".
- **Spanish**: "Puedes añadir a Terno una cuenta que ya usas…", "¿Se usa para entrenar modelos de IA?".
- **Lumen's phone bar** (a preview): Pricing stays off it below 640 px, as before; with it the page overflows at 320 px. Midnight, a preview, has no questions, so no FAQ link.
- Not in this change: the Privacy page's mention of Windows among the systems Terno runs on, and the Privacy and Terms wording on when Terno AI turns on (on with Pro, unless it was turned off): pages of their own, for another round.

### Two inaccuracies on the Privacy and Terms pages, fixed (the owner, after the FAQ's review)

Codex's review of the FAQ found two errors on the other pages; the owner asked for them fixed at once. Only these sentences changed; the legal text around them is as it was. One short Codex check of just these sentences against the code followed, and changed them again where noted below.

- **Windows**: Terno runs on Mac (Apple silicon) and Linux; Windows is a waitlist. Every place the Privacy page treated Windows as a system Terno runs on is gone: the systems the policy covers, the connector's "isn’t on Windows yet", where secrets are encrypted, and the Windows data folder.
- **When AI runs**: the pages said AI is off until you turn it on. The app's behaviour (plans 211, 297, 343, 344; `packages/backend/src/cloud/pro.ts`, the purchase and the restore): AI runs once it has a provider, one set up in Settings → AI or Terno AI, which turns on by default when Pro starts on that computer (buying Pro says so first); its background features (“What matters”, follow-ups) then read new mail and some recent mail already there (up to 14–30 days back) on their own, wherever those features are on, in every account whose "Use AI with this account" is on (the default). The Codex check found the app has no switch that turns Terno AI off in Settings → AI (the only screen that calls it turns it on), so the sentences point to the per-account switch instead, and they drop "unless you turned it off before", which no screen can record.

| page | before | after |
|---|---|---|
| Privacy, Who we are (en) | This policy covers the Terno app on every system it runs on (Mac, Windows and Linux) and this website, terno.app. | This policy covers the Terno app on every system it runs on (Mac and Linux) and this website, terno.app. |
| Privacy, AI tools on your computer (en) | On a Mac and on Linux, Terno includes a connector (MCP) that AI tools on your computer, such as Claude, can use to reach your mail; it isn’t on Windows yet. | On a Mac and on Linux, Terno includes a connector (MCP) that AI tools on your computer, such as Claude, can use to reach your mail. |
| Privacy, Deleting your data (en) | `~/Library/Application Support/Terno` on a Mac, `%APPDATA%\\Terno` on Windows, `~/.config/Terno` on Linux | `~/Library/Application Support/Terno` on a Mac, `~/.config/Terno` on Linux |
| Terms, AI features (en) | are optional and off until you turn them on. | are optional. They run once Terno has AI to use: a provider or a local model you set up in Settings → AI, or Terno AI, which turns on by default when Terno Pro starts on this computer. From then on, the ones that work in the background (such as “What matters” and follow-ups) read new mail, and some recent mail already in your mailbox, on their own, wherever those features are on; you can keep any account from AI in Settings → Accounts. |
| Privacy, AI providers (en) | AI is off until you choose a provider in Settings → AI, or turn on Terno AI with Pro ([below](#pro)). | AI runs once it has a provider: one you set up in Settings → AI, or Terno AI, which turns on by default when Terno Pro starts on this computer ([below](#pro)). Its background features (such as “What matters” and follow-ups) then read new mail, and some recent mail already in your mailbox, on their own, wherever those features are on, in every account where “Use AI with this account” (Settings → Accounts) is on, as it is from the start. |
| Privacy, Terno Pro (en) | **Terno AI.** Nothing runs until you turn it on; Terno asks first, and shows which provider does what. | **Terno AI.** It turns on by default when Terno Pro starts on this computer, after you buy Pro or restore it; buying Pro says so first. You can keep any account from it with “Use AI with this account” in Settings → Accounts. |
| Midnight preview, Pro's privacy line (en) | privacy: "AI is off until you turn it on. With Pro, | privacy: "Terno AI turns on by default when Pro starts, and you can keep any account from it in Settings → Accounts. With Pro, |
| Privacidad, Quiénes somos (es) | Esta política cubre la app Terno en todos los sistemas donde funciona (Mac, Windows y Linux) y este sitio web, terno.app. | Esta política cubre la app Terno en todos los sistemas donde funciona (Mac y Linux) y este sitio web, terno.app. |
| Privacidad, Herramientas de IA (es) | pueden usar para llegar a tu correo; aún no está en Windows. | pueden usar para llegar a tu correo. |
| Privacidad, Borrar tus datos (es) | `~/Library/Application Support/Terno` en un Mac, `%APPDATA%\\Terno` en Windows, `~/.config/Terno` en Linux | `~/Library/Application Support/Terno` en un Mac, `~/.config/Terno` en Linux |
| Términos, Funciones de IA (es) | son opcionales y están desactivadas hasta que las activas. | son opcionales. Funcionan cuando Terno tiene IA que usar: un proveedor o un modelo local que configuras en Ajustes → IA, o Terno AI, que se activa de forma predeterminada cuando empieza Terno Pro en este ordenador. Desde entonces, las que trabajan en segundo plano (como «Lo importante» y los seguimientos) leen por su cuenta el correo nuevo, y parte del correo reciente que ya tienes, allí donde esas funciones están activadas; puedes dejar cualquier cuenta fuera de la IA en Ajustes → Cuentas. |
| Privacidad, Proveedores de IA (es) | La IA está desactivada hasta que eliges un proveedor en Ajustes → IA o activas Terno AI con Pro ([más abajo](#pro)). | La IA funciona cuando tiene un proveedor: uno que configuras en Ajustes → IA, o Terno AI, que se activa de forma predeterminada cuando empieza Terno Pro en este ordenador ([más abajo](#pro)). Desde entonces, sus funciones en segundo plano (como «Lo importante» y los seguimientos) leen por su cuenta el correo nuevo, y parte del correo reciente que ya tienes, allí donde esas funciones están activadas, en cada cuenta con «Usar IA con esta cuenta» (Ajustes → Cuentas) activado, como viene de inicio. |
| Privacidad, Terno Pro (es) | **Terno AI.** No funciona nada hasta que lo activas; Terno pregunta antes y muestra qué proveedor hace qué. | **Terno AI.** Se activa de forma predeterminada cuando empieza Terno Pro en este ordenador, al comprar Pro o al restaurarlo; al comprar Pro, Terno lo dice antes. Puedes dejar cualquier cuenta fuera con «Usar IA con esta cuenta» en Ajustes → Cuentas. |
| Vista previa Midnight, privacidad de Pro (es) | privacy: "La IA está desactivada hasta que la activas. Con Pro, | privacy: "Terno AI se activa de forma predeterminada cuando empieza Pro, y puedes dejar cualquier cuenta fuera en Ajustes → Cuentas. Con Pro, |
| Privacy, Where your data lives (en) | in the Keychain on a Mac, with Windows’ own data protection for your user account on Windows, and in your keyring | in the Keychain on a Mac, and in your keyring |
| Privacidad, Dónde están tus datos (es) | en el Llavero en un Mac, con la protección de datos propia de Windows para tu cuenta de usuario en Windows, y en tu llavero | en el Llavero en un Mac, y en tu llavero |

**Tests**: the Privacy and Terms pages, in both languages, never name Windows or its data folder, and name the systems as Mac and Linux; no page says AI is off until you turn it on; the Privacy and Terms say Terno AI turns on by default when Terno Pro starts, never that it can be turned off in Settings → AI, and name the per-account switch by the app's own words (`account.ai`); the connector is a Mac and Linux one.

## No phone crops (the owner, 2026-12-07)

> for the marketing site, because we have no mobile version, lets not show mobile versions of the screenshots, show the images in their origina laspect ratio

Terno has no phone app, so a phone sees the same pictures as a desk, only smaller: every screenshot whole, at its own aspect ratio. Gone: the app windows' list-pane crops (`.site-app-shot` frames and `parts/app-crop.ts`, which sized them), Midnight's People crop to the person's page (`.site-pro-lead`), and the wide section pictures held at 470 px and run off the column (`.site-wide`, `-end`, `-snug`). A window keeps its title bar on a phone. Each picture's phone `sizes` is now a share of the screen, so a phone fetches the 1× file. Midnight's peeks (a stage hiding a window's foot) stay: they look the same at every width, so they aren't a phone version.

**Tests**: render.test.ts checks every part picture's phone `sizes` is a share of the screen; the e2e checks every shown picture on `/`, `/es/` and each design at 390 and 320 px is drawn at its file's proportions, with no frame or screen edge cutting it (peeks excepted). The Midnight People phone-crop test and the crop-number test are gone.

**What Codex's review changed**: Midnight's People picture still asked a phone for `200vw` (its old crop's width), now `90vw`, and the unit check accepts no phone width over the screen; the leftover `site-app-window` hook and a stale "list pane" comment are gone, as is a unit assertion on the removed `.site-wide`; the e2e checks peeks too, exempting only a stage's bottom edge and Ask's panel frame. Not taken: the `90vw`/`92vw` hints run a little over the column on some phones, as they did before.
