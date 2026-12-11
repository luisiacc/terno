# Five homepage proposals

> can you go into our marketing site and make us a cool hero section, show me 5 proposals , its currently live in http://127.0.0.1:5191/
>
> its the app in [site](apps/site)
>
> show me 5 proposals for a hero section and for the rest of the page, i think it can be better, i want to give a premium feeling but also clean and simple. build them in a worktree to not disturb the changes i nmain

Letter (341, 377) stacks the downloads ahead of the Thread picture. Keep the live paths, production build and deployment unchanged. Add local-only previews in apps/site, with a shared header, localized copy, real product captures, pricing, FAQ and download controls. Explore a panoramic product view, a paper letter, a dark search demonstration, a typographic inbox comparison and a people-first layout. Give each its own feature sequence and composition.

Check the five pages in both languages on desktop and mobile, in light and dark environments. Test anchors and interactions, typecheck and lint. Use local assets and responsive images, no extra runtime or requests on public pages. No app screens, new product features or release changes.

## Revisions after the Codex review

Use the development server only, under /concepts/{en,es}/{name}/. Keep the concept and language on their respective switches. Isolate the CSS, art and catalog from production and verify dist. Reuse Shot, Lightbox, Letter pricing and download hooks including phone copy. English app captures keep localized alternatives. Run the local Playwright check against the dev port, including narrow screens, keyboard, axe and theme checks.

- Horizon places Inbox against blue ridges, then search, bulk archive and people.
- Postmark puts an example shortlist inside a paper envelope, then tells the promises, replies and search story as a letter.
- Signal opens in dark mode with a search result, then archive, Ask and follow-ups.
- Focus pairs the unread and waiting counts with Thread, then follows a request through reply, promise and archive.
- Circle frames People with demo portraits, then covers people, replies and search.

## Revisions after the Codex code review

The preview now has its own command, `pnpm --filter @terno/site concepts`. Open /concepts/en/horizon/ on its printed loopback port and use the five-way switcher. The ordinary dev command and the prerenderer do not register these routes. Explicit download clicks in the proposal server go to the public release Worker, retaining the language. Tests check the redirect without fetching an installer.

The first browser run exposed the axe context issue and a low-contrast footnote in Signal. Use a browser context per viewport and scheme, with Signal's own pricing colors. The check follows both switches, toggles pictures, opens and dismisses the lightbox with the keyboard, verifies the phone link with a stub clipboard and checks the desktop downloads. Run `pnpm --filter @terno/site exec tsx proposals/check.ts http://127.0.0.1:5299` with the running port. Set SHOTS to a scratch directory for full-page and hero captures.

Visual review also caught the missing serif variable and the phone heading over the ridges. Use the site's bundled Instrument Serif by name and move the mobile landscape below the text. These are marketing proposals only, outside the mail app screen rating set.
