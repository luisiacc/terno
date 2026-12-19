# Plan 361: `terno.app/blog/` for SEO and AI agents (first 10 articles)

- **Status:** planning.
- **Builds on:** plan 97 (`terno.app`), plan 341 (Letter light pages, honest Free vs. Pro copy, Atelier captures, FAQ JSON-LD), plan 359 (Apple chip / Intel Mac downloads).

## The request (verbatim)

> lets work on a SEO plan here, we need articles in a `/blog/` subpage, written for seo and for agents too, lets have authentic content, with simple words, and things people actually search for, only in english these blogs, launched along the marketing site.
>
> we could also do some programmatic seo and apply them for separate niches maybe.
>
> collect 100 articles we can build.
>
> no Terno vx X blogs.
>
> lets have valuable content generated, we have enough features to genreate a lot of content., lets first generate 100 articles titles and a small description of what it is about. some articles can have screenshots of our app.
>
> make sure to do your investigation, use google apis if needed to.
>
> [...]
>
> i like them.. approved all of them
>
> in main site, blog should appear only on footer
>
> lets launch the first 10 for now so i can see them and see the style of the blug
>
> do your recommended setup
>
> lets have a nice banner for the blogs, and if necessary, lets take screenshots of our app and use them, maybe even pointing arrows or signaling things.
>
> when finish, mount he server locally so i can see it

## What exists

- `apps/site` prerenders every route in `src/site.ts` to static HTML in `dist/` via `src/entry-server.tsx` and `scripts/prerender.mjs`, then deploys to Cloudflare Workers (`wrangler.jsonc`, `src/worker/index.ts`).
- Every live page uses the `letter` design pinned to `light` (`schemeOf(route) === "light"`, `color-scheme: only light`), with strict security headers in `src/worker/headers.ts` (`style-src 'self'`, `script-src 'self'`), enforced by `src/render.test.ts` (`doc.querySelectorAll("[style]")` must be empty).
- Secondary pages share `Plain` in `src/parts/pages.tsx` (sticky header, `max-w-[40rem]` column, footer). Home designs (`letter.tsx`, `lumen.tsx`, `midnight.tsx`) each render their own footer using `copy.footer`.
- Real Atelier screenshots (`apps/site/public/shots/*.webp`, indexed in `src/shots.json`) already exist for archive-similar, What matters, promises, follow-ups, People, Ask, search, find, 2FA verification codes, agents (`Settings → Agents`), local storage, snippets, shortcuts, and unified inbox.
- `scripts/prerender.mjs` writes `sitemap.xml` and `robots.txt`; `scripts/dev.ts` serves SSR routes live over Vite for local inspection.

## Design

### 1. Routes and navigation
- Extend `PageKind` in `apps/site/src/site.ts` with `"blog-index"` and `"blog-post"`, plus optional `slug?: string` on `Route`.
- `/blog/` and `/blog/<slug>/` are **English-only** (`lang: "en"`, `alternate: null`, `noindex: false`, `design: PAGE_DESIGN`, `scheme: "light"`).
- **Footer-only on the main site:** add `footer.blog: "Blog"` in `copy/en.ts` and `copy/es.ts`, and add `<a href="/blog/">` only in the `<footer>` of `letter.tsx`, `lumen.tsx`, `midnight.tsx`, and `pages.tsx` (with `hrefLang="en"` on Spanish pages). Never add Blog to the top navigation bar.
- Inside blog articles (`/blog/<slug>/`), render a clean `← Blog` breadcrumb link above the banner so readers can jump back to `/blog/`.

### 2. SEO and AI-agent (GEO) architecture
- **Zero-JS static HTML** for every `/blog/` and `/blog/<slug>/` route, using semantic `<article>`, `<header>`, `<section>`, `<figure>`, native HTML `<table>`s, and native `<details>` FAQ disclosures.
- **Plain Markdown mirrors + `llms.txt`:** `src/blog/markdown.ts` generates:
  - `/blog/<slug>.md` for every article (clean Markdown, no HTML chrome, linked via `<link rel="alternate" type="text/markdown" href="/blog/<slug>.md" />` in `<head>`).
  - `/llms.txt` (concise site overview, real measured numbers, pricing/privacy facts, and links to every `/blog/<slug>.md` and key page).
  - `/llms-full.txt` (full concatenated plain-text reference of Terno's core facts and all published blog articles).
- **Structured data (`src/parts/head.tsx`):**
  - On `/blog/`: `Blog` JSON-LD listing published posts.
  - On `/blog/<slug>/`: `BlogPosting` JSON-LD (headline, description, datePublished, dateModified, author, publisher, mainEntityOfPage, image), `BreadcrumbList` JSON-LD, and `FAQPage` JSON-LD when the article has FAQ items.
  - OpenGraph `og:type="article"`, `article:published_time`, `article:modified_time`, and canonical URL.
- **Sitemap and `robots.txt` (`scripts/prerender.mjs`):**
  - Include `/blog/` and every `/blog/<slug>/` in `sitemap.xml` with `<lastmod>`.
  - `robots.txt` explicitly allows standard and AI search crawlers (`Googlebot`, `OAI-SearchBot`, `PerplexityBot`, `Claude-SearchBot`, `Google-Extended`), disallows `/api/`, and links `Sitemap: https://terno.app/sitemap.xml`.
- **`scripts/dev.ts`:** also serves `/blog/<slug>.md`, `/llms.txt`, `/llms-full.txt`, `/robots.txt`, and `/sitemap.xml` directly so local preview matches production output.

### 3. Editorial blog banner and annotated screenshots (100% CSP-safe)
- **Zero inline `style=` attributes** anywhere (strict `style-src 'self'`).
- **`BlogBanner` (`src/blog/banner.tsx`):**
  - A calm-free, minimal, Apple/editorial-inspired header banner in Letter's palette (`--l-key` paper tint, `--l-line` hairline border, `#2f5bff` brand blue rationed for one accent, crisp Instrument Serif / SF typography) with bespoke cluster-specific geometric/UI SVG artwork (e.g., archive rules, priority list lines, search lens, 2FA code chip, MCP bridge nodes, local storage layers, keycap/snippet card, IMAP server badge).
  - Also used in a distinct masthead variant at the top of `/blog/`.
- **`AnnotatedShot` (`src/blog/annotated-shot.tsx`):**
  - Renders a real Atelier screenshot from `apps/site/public/shots/` inside Letter's lifted frame, overlaid with a pure-SVG annotation layer (`viewBox="0 0 W H"`, presentation attributes only — no inline `style=`).
  - Supports rounded highlight boxes (`rect`), curved pointing arrows (`path` + arrowhead `polygon`), and circled numbered pins (`1`, `2`, `3`) aligned to exact pixel coordinates of the underlying screenshot.
  - Pairs every annotated shot with a crisp, readable numbered legend underneath the figure so callouts never become unreadable on narrow phones.
  - Clicking an annotated screenshot opens the existing `Lightbox` for full-resolution inspection.

### 4. First 10 launch articles (from the approved 100-article plan)
All written in simple, direct English with answer-first openings, real measured facts from `docs/PERFORMANCE.md`, zero rival names, zero "calm" or "open source" slips, and honest Free vs. Terno Pro ($15/month) / own-key clarity:

1. `/blog/archive-all-emails-from-one-sender/` — *How to Archive All Emails From One Sender (and Keep Future Ones Out)* (Cluster: Triage & Rules · Free · annotated `archive-detail`)
2. `/blog/stop-forgetting-to-reply-to-emails/` — *How to Stop Forgetting to Reply to Important Emails* (Cluster: What Needs You · Pro AI · annotated `ai-what-matters`, `ai-promise`)
3. `/blog/track-emails-waiting-for-reply/` — *How to Keep Track of Emails Waiting for a Reply* (Cluster: What Needs You · Pro AI · annotated `ai-followups`, `ai-people`)
4. `/blog/ask-questions-about-your-emails/` — *How to Ask Questions About Your Own Emails in Plain English* (Cluster: What Needs You · Pro AI · annotated `ai-ask`)
5. `/blog/search-emails-by-date-sender-attachment/` — *How to Search Emails by Date, Sender, and Attachment Across Every Account* (Cluster: Search & Speed · Free · annotated `search-detail`, `find-detail`)
6. `/blog/copy-2fa-verification-codes-from-email/` — *How to Copy 2FA and Verification Codes From Email in One Click* (Cluster: Search & Speed · Free · annotated `code-detail`, `unified-detail`)
7. `/blog/connect-claude-code-to-email-mcp/` — *How to Connect Claude Code to All Your Email Accounts Using MCP* (Cluster: AI Agents & MCP · Free · annotated `agents-detail` + `AgentsArt`)
8. `/blog/what-is-local-first-email/` — *What Does "Local-First Email" Actually Mean?* (Cluster: Privacy · Free · annotated `storage-detail`)
9. `/blog/email-snippets-and-templates-guide/` — *How to Use Email Snippets and Templates for Replies You Write Every Week* (Cluster: Writing & Shortcuts · Free · annotated `snippets-detail`, `shortcuts-detail`)
10. `/blog/icloud-mail-imap-smtp-setup/` — *iCloud Mail IMAP and SMTP Settings: Complete Setup Guide (Plus App-Specific Passwords)* (Programmatic Track P1 · Provider Setup · verified IMAP/SMTP table + app-password steps)

## Tests

- `apps/site/src/render.test.ts`:
  - Update existing `hreflang` assertion to apply to bilingual routes (`route.alternate !== null`) and update the indexable route list to cover `/blog/` and all published posts.
  - Add blog suite verifying: footer-only placement on main site (absent from `<header>`), 1 `h1`, zero `[style]` attributes, valid `BlogPosting`/`FAQPage`/`BreadcrumbList` JSON-LD, valid `shots.json` references, valid SVG annotation coordinates within each shot's bounds, valid internal links, clean Markdown mirrors + `/llms.txt`, and zero banned words (rival names, "open source", "Nothing slips", `claude mcp add`, "calm").
- `apps/site/e2e/site.spec.ts`:
  - Axe-clean light rendering on `/blog/` and representative articles at 1440 px and 390 px (including under dark system preference), zero horizontal overflow, all images loaded (`naturalWidth > 0`), and footer Blog link navigation from `/`.
- Typecheck (`pnpm --filter @terno/site typecheck`), unit tests (`vitest`), site build (`pnpm --filter @terno/site build`), and Playwright e2e + visual screenshot inspection.

## Perf

Static prerendered HTML, lazy responsive WebP screenshots with explicit dimensions (zero CLS), lightweight inline SVG overlays, zero new client JavaScript dependencies.

## Out of scope

- Publishing articles #11–#100 (planned for Waves 2 and 3 after reviewing the first 10).
- Spanish translations of `/blog/` (explicitly English-only).
- Deploying to production Cloudflare Workers (local preview server only for review).

## Revisions after the Codex review

All 10 points from Codex's read-only critique are incorporated:

1. **Single post lookup:** `entry-server.tsx` resolves `postBySlug(route.slug)` once per blog post route and passes it to both `<Head>` and `<BlogPostPage>`. Unknown `/blog/<missing>/` and `/blog/<missing>.md` return HTTP 404.
2. **Readable with JS disabled & preserving annotations:** `AnnotatedShot` renders full-resolution responsive WebP with crisp inline SVG callouts directly in the reading column (no lightbox stripping annotations), plus a direct link to the full-size image that works without JS.
3. **Shared machine-readable generator:** One shared module (`src/blog/feeds.ts`) produces `/blog/<slug>.md`, `/llms.txt`, `/llms-full.txt`, `sitemap.xml`, and `robots.txt` for both `scripts/prerender.mjs` and `scripts/dev.ts`, serving exact `Content-Type` headers and 404s for missing `.md` slugs.
4. **Keep `robots.txt` wildcard intact:** Retain `User-agent: *` / `Allow: /` / `Disallow: /api/` without weakening `/api/` restrictions via per-bot overrides.
5. **Exact archive-similar scope (Article #1):** State clearly that the sweep covers eligible Inbox conversations, skips starred or replied-to threads unless selected, and creates the future-mail rule by default (`+ new mail`), with one-step Undo.
6. **Accurate AI availability & privacy copy (Articles #2–#4, #8, `llms.txt`):** Label AI-dependent guides clearly as requiring AI (Terno Pro, or your own Claude/OpenAI key or local model in Settings → AI) and align every data-flow statement with `apps/site/src/copy/en.ts`'s published privacy policy.
7. **Worked multi-operator search query (Article #5):** Include concrete examples combining `from:`, `has:attachment`, `after:`, `before:`, comma any-of (`from:ana,bob`), and `-is:bulk`, noting that `after:` is inclusive and `before:` is exclusive in your local time zone.
8. **Exact 2FA code rules (Article #6):** State that Terno detects 6-digit codes near verification wording and keeps the one-click copy pill visible for up to 2 hours (`CODE_MAX_AGE`).
9. **Accurate `agents-detail` caption & callouts (Article #7):** Caption `agents-detail` as `Settings → Agents → Connect` confirming Claude Code is connected (**Remove**), with **Add** ready for Codex and Claude Desktop and access set to **Read only**.
10. **Exact measured benchmarks:** Always pair numbers with what was measured (`~0.7 ms` typical backend search RPC across 50,000+ messages in 8 accounts; `~9 ms` p50 / `~20 ms` p95 keystroke-to-results in the renderer; `~0.5 s` warm start to first mail painted) in both HTML and `.md` mirrors.

## What the Codex code review changed

Codex reviewed the full implementation and raised 8 concrete findings; all 8 are fixed, with regression tests for the behavioral and SEO fixes:

1. **Ask your mail data flow (Article #4):** Updated prose and FAQ (which also drives `FAQPage` JSON-LD) to match the published privacy policy (`en.ts`): Ask sends your question and recent questions, today's date/time zone, account names/addresses, category names, and passages from up to 30 matching messages, routed to Anthropic under Terno Pro.
2. **2FA code chip selection (Article #6):** Clarified that clicking the code pill preserves your existing selection on purpose, so readers select the verification row first (or use its row menu) before archiving with `E`.
3. **Search bar Spam/Trash default (Article #5):** Corrected the operator table and FAQ to match `/` search (`packages/core/src/search/parse.test.ts`): plain search includes Spam and Trash by default, while `in:all` excludes them.
4. **Local-first outbound connections & local AI note (Article #8):** Added direct website-icon lookups, update checks, and Pro pricing checks per the published privacy policy, and noted that local AI avoids cloud AI traffic unless TypeSafe AI categorization is enabled separately.
5. **Credential storage on Linux (Article #8):** Aligned with the published privacy policy: encrypted in your profile with the OS holding the encryption key, and Electron's weaker built-in fallback on Linux when no keyring is running.
6. **iCloud+ custom domain setup (Article #10):** Instructed readers to enter the custom domain address as the account email during setup and the primary `@icloud.com` address in the separate server username field.
7. **Shortcut chords vs. alternatives (`types.ts`, `views.tsx`, `feeds.ts`, `posts-2.ts`):** Added explicit `join: "chord" | "or"` so screen readers and Markdown mirrors render `J or K` (alternatives) and `⌘ + K` / `⌘ + ;` (chords) accurately (`render.test.ts` regression test).
8. **Canonical HTTP `Link` header on `.md` mirrors (`worker/headers.ts`, `scripts/dev.ts`):** Every `/blog/<slug>.md` 200 response emits `Link: <https://terno.app/blog/<slug>/>; rel="canonical"` so Markdown mirrors never compete with HTML articles in search (`e2e/site.spec.ts` regression test).

## Owner visual review: Concept A · Editorial Paper & FOUC fix

- **Eliminated dev FOUC (`index.html`, `client.ts`):** Moved `/src/styles.css` from a deferred JS import in `client.ts` to a render-blocking `<link rel="stylesheet" href="/src/styles.css" />` in `index.html`, stopping the brief unstyled flash on back/link navigation while keeping the exact same single bundled CSS output in production.
- **Adopted Concept A · Editorial Paper (`banner.tsx`, `views.tsx`, `pages.tsx`, `styles.css`, `posts-*.ts`):**
  - Tightened top padding on blog pages (`Plain` `tight` mode: `pt-6 sm:pt-8`) so content starts right beneath the sticky header.
  - Replaced rounded badge pills, grey washed banner cards, boxed "SHORT ANSWER" cards, and mock SVG UI sketches with pure Letter typography (SF Pro `font-system` semibold headlines, plain metadata separated by dots, crisp `1px` hairlines, a `2px` left accent rule for the Short answer, underlined topic links, a featured article row, and hairline editorial lists).
  - Promoted each article's real Atelier capture, `AgentsArt` diagram, or verified IMAP/SMTP spec card into a wide `.blog-stage` hero directly below the title, avoiding any duplicate screenshot in the body.

## Full 100-article rollout & second Codex review

Expanded from the initial 10 posts to all **100 approved English articles** across 9 clusters (`triage`: 14, `what-matters`: 12, `search`: 10, `agents`: 12, `privacy`: 10, `writing`: 12, `providers`: 12, `workflows`: 12, `platforms`: 6), split cleanly into `posts-1.ts`, `posts-2.ts`, and `posts-batch-{1..5}.ts`.

Codex audited all 90 newly added articles and raised 10 concrete findings; all 10 are fixed:

1. **Ollama / LM Studio local-only note:** Clarified that Terno Pro's **Terno AI** switch takes precedence over a local provider when active, so Pro subscribers wanting strictly local AI should turn it off.
2. **Lawyers' guide encryption-at-rest wording:** Distinguished OS keychain/keyring protection (passwords, OAuth tokens, AI keys) from local profile SQLite storage (protected by OS permissions and full-disk encryption).
3. **MCP send guardrail:** Clarified that **Read, organize and send** queues `send_email` immediately once the agent quotes the user instruction; users requiring human confirmation before sending should stay on **Read and organize**.
4. **Mailbox.org 2FA password:** Updated troubleshooting and FAQ to instruct 2FA users to generate a dedicated Mailbox.org email app password with IMAP and SMTP enabled.
5. **IMAP form username alignment (`posts-2.ts`, `posts-batch-4.ts`):** Aligned iCloud+, Fastmail, Proton Bridge, and self-hosted guides with `add-account-dialog.tsx`, which submits the account email field as both the IMAP/SMTP login username and sender address.
6. **Proton Bridge self-signed certificate:** Added certificate-trust troubleshooting for `127.0.0.1:1143` TLS verification errors.
7. **Zoho regional endpoints:** Listed `.com`, `.eu`, `.in`, `.com.au`, `.jp`, `.com.cn`, and `imappro`/`smtppro` and directed readers to confirm their account's exact hostnames in Zoho Mail settings.
8. **Agent-created drafts stay local:** Corrected the FAQ to state that agent drafts are saved to Terno's local store rather than synced to the server's Drafts folder.
9. **Remote workers Send Later:** Clarified that Send Later runs locally on the computer, so Terno should stay running when exact morning delivery matters (quitting sends due messages on the next launch).
10. **Multiline code blocks (`views.tsx`):** Added `whitespace-pre-wrap` on `.site-cmd code` so TOML/JSON/multi-line snippets preserve line breaks visibly (`render.test.ts` regression test).

## Plain-English & anti-AI-slop editorial pass

Reviewed all 100 articles across `posts-1.ts`, `posts-2.ts`, `posts-batch-{1..5}.ts`, and shared blog chrome (`views.tsx`, `types.ts`):

- **Zero prose em-dashes:** Cut em-dashes (`—`) from 355 down to **0** across all 100 rendered articles, replacing them with periods, commas, colons, or two shorter sentences.
- **Zero AI clichés & simpler vocabulary:** Removed all AI-slop and heavy corporate terms (`leverage`, `unlocks`, `effortless`, `actionable`, `curated`, `tailored`, `high-signal`, `drowning in`, `first-class`, `under the hood`, `ensure`, `intermediary`, `correspondence`, `friction`, `architecture` in prose, `workflow` spam, and filler `actually`/`just`/`simply`/`truly`).
- **Shorter, direct sentences:** Split long multi-clause sentences (>32 words dropped from 206 to 6, mostly quoted examples), bringing the 100-article average down to **16.7 words per sentence** (median 16, p90 25).
- **Varied titles & openings:** Rewrote all 12 identical `"An Email Workflow for ..."` titles in `posts-batch-5.ts` and varied openings across the 11 provider guides in `posts-batch-4.ts`, also fixing residual `"separate username field"` references in provider guides, a `"Four"` vs. three snippets heading mismatch in `posts-2.ts`, and an `Apple Mail` mention.
- **Automated regression guard (`render.test.ts`):** Added assertions verifying every rendered blog `<article>` contains zero banned AI clichés, zero prose em-dashes, and zero rival names (including `Apple Mail`).

## Added 2026-12-18: the Raycast Agents guide

The owner, on the day Raycast Agents came out:

> i want to share how to use terno with raycast agents, that way they can read alltheir emails from raycast, lets add a blogpost with steps on how to do this and what they gain by it, so that i can put it on twitter

`connect-raycast-agents-to-email-mcp` (`posts-2.ts`, cluster `agents`), the 101st guide.

- **What can be prefilled:** Raycast documents no link that opens a filled-in connector form, and Terno isn't in its directory. Its form takes a pasted JSON configuration (manual.raycast.com/agents/connectors), and Terno's **Other apps** block in Settings → Agents is one: the name, the transport, the command and the environment fill in from it. The guide also carries a block without `TERNO_USER_DATA`, the same for everyone on the default profile.
- **Pictures:** `agents-other-detail` is taken by `shots.ts` like the rest. `raycast-connector-light` is Raycast's own dialog, cropped from the owner's screenshot, so no script retakes it, and it has no dark version (the blog shows light only).
- **Left out:** Raycast's scheduled automations. Its manual doesn't say whether saved approvals apply to a scheduled run, and a run that needs approval is denied.
- **Codex's review** (6 findings, all fixed): an access level already raised for another agent applies to Raycast too; the levels table names Trash, Spam and forwarding categories; a local model also fills the needs-you list; links come with conversations the agent reads, not every result; an attachment is a file saved for the agent to open; the launcher's steps mention a second profile. Looking at the page also found a link inside bold text shown as raw Markdown (now held by `render.test.ts`) and a command too long for the phone's card.
