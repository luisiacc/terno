# Plan 367: Download for Windows on terno.app, from the Microsoft Store; the waitlist closes with it

- **Status:** built behind one constant, not deployed. Until the owner sets the Store's product ID, a deploy changes nothing on the pages; only `/download/windows` answers (with `/download/`) where it was a 404.
- **Changes:** plans 97 (the waitlist), 254 (the downloads and their fallbacks), 341 (the calm page's hero and closing), 359 (the Mac chooser) and 363 (download counts).

## The request

> remove the windows waitlist , add the windows download button to main page, deploy that

Then, from the coordinator, relaying the owner's decision about the route:

> The owner changed the Windows route: we won't pay for Azure signing. Windows ships through the Microsoft Store, which signs the package for free, and the site downloads the Store's **web installer**: a small Microsoft-signed .exe from get.microsoft.com, made with the badge tool at apps.microsoft.com/badge in Direct mode. […] No x64/Arm chooser. The Store picks the architecture, so it's one plain Windows button, styled like the Linux one, and Windows needs no GitHub release targets. The Worker keeps one path, `/download/windows`, so plan 363 can still count it. It 302s to the Store web-installer URL, which is built from a Store product ID kept in one constant. We don't have the ID yet; the owner hasn't registered. Make the button and the path depend on that ID being set: until it is, `/download/windows` falls back to the /download/ page and the button isn't rendered. […] plan 367 should keep the waitlist until the ID is set. Keep the removal code ready, gated on the same constant, so setting the ID makes the whole switch at once.

## What exists

- **The Windows app** (plans 365, 366) builds and runs, but no release carries it. The signing those plans assumed (Azure Trusted Signing) is dropped on cost.
- **The Worker** (`worker/download.ts`, plans 254, 359 and 363) handles each `/download/<target>` path:
  - It sends a 302 to that target's file in GitHub's latest stable release.
  - With no such file, the Mac's targets go to `/download/` and Linux's to `/download/linux/#unavailable`.
  - Each click is counted after the response (`download-counts.ts`), and `osOf` already knows `windows`.
- **The site.** Letter is the live design; Lumen and Midnight are previews.
  - Each Downloads row has the Mac chooser and the Linux link.
  - The hero note and the closing link to the Windows waitlist's own page, `/waitlist/`. Midnight's home also has a waitlist section.
  - `/api/waitlist` stores addresses in D1, and `pnpm waitlist:csv` reads them.
  - Pricing's `GetButton` is the Mac chooser. `client.ts` swaps in the Linux link on Linux, and a Windows visitor is treated as a Mac.
- **Words that name the systems** ("Mac and Linux"):
  - the meta description, the phone line, the hero note and pricing's "for Mac and Linux"
  - the FAQ ("Windows has a waitlist")
  - the JSON-LD `operatingSystem`, `/llms.txt` and the blog's closing lines
  - the privacy policy: the systems it covers, where secrets are kept, the connector, the folder to delete, and the waitlist
  - the terms: acceptable use names the waitlist
- **Icons:** the free Hugeicons set has `WindowsNewIcon`.

## Alternatives ruled out

- **Azure Trusted Signing** for our own installers (plan 365's route): dropped on cost by the owner.
- **Unsigned installers on GitHub:**
  - SmartScreen warns on every download until the file builds reputation, which reads as "this might be malware" on the first thing a Windows visitor sees.
  - electron-updater's Windows path can't verify an unsigned update, so the app couldn't update itself safely.
- **An x64/Arm chooser:** not needed. The Store's web installer picks the architecture.

## Design

### One constant: `src/windows.ts`

`WINDOWS_STORE: { productId, since } | null`. It is `null` until the owner has the Store's product ID, and setting it switches the Worker and every page at once:
- `productId` is Partner Center's Store ID. `isStoreId` checks its shape: `9` and 11 more, an MSIX package's. Only an MSIX package is signed by the Store; an `XP…` ID is a Win32 listing, whose installer the publisher signs.
- `since` (YYYY-MM-DD) is the day Windows went live. It dates the waitlist's end, and it becomes a policy's "Last updated" date only when it is later than that policy's own date (`POLICY_DATES`).

The constant sits apart from `site.ts` so the Worker reads it without bundling the pages. The web installer's address is `https://get.microsoft.com/installer/download/<productId>`. Microsoft documents the badge tool, not this address, so the owner checks it against the badge tool's Direct-mode link when setting the ID.

### The Worker

- **`/download/windows`** is a download path (`isTarget`), with the same `no-store` and counting as the others:
  - Set: a 302 to the web installer, counted as the file `microsoft-store`.
  - Unset: a 302 to `/download/` (or `/es/download/` with `?lang=es`), counted by its path, as a missing Mac file is. This is the one change visitors can reach before the ID is set: before this plan, the path fell through to a 404.
  - It never looks anything up on GitHub. `CACHE_KEY` is unchanged, because the release lookup is unchanged.
- **The waitlist, once set** (`closedWaitlist`, routed before `handleWaitlist`):
  - `/waitlist/`, `/waitlist` and `/es/waitlist/` give a 301 to `/#download` (or `/es/#download`).
  - A form posted without JS gets a 303 there, in the form's language. The body is read capped at 2 KB, as before; a bigger body lands in English.
  - The old page's script posts JSON and reads JSON, so it gets a 410 with `{ ok: false, error: "full" }`. That script already shows this as "The list is full for now"; a redirect would hand it a page it can't read.
  - The redirects carry `Cache-Control: no-store`, so no browser keeps skipping the waitlist's page if the ID is ever unset again.
  - Nothing is stored. Unset, the waitlist works exactly as before.
- **Kept:** the D1 table, its migration, `handleWaitlist` and `pnpm waitlist:csv`. The owner writes to the people who asked; the policy promises one email when Terno is ready.

### The pages

- **The button:**
  - `DownloadWindows` (`parts/download.tsx`) is one link with the Windows icon, "Download for Windows" and "Windows 10+ · Microsoft Store", styled like Linux's.
  - It renders nothing while unset.
  - Every Downloads row reads Mac, Windows, Linux: Letter's hero and closing, Lumen's, and Midnight's hero and closing.
  - Once set, Windows' and Linux's buttons sit in one wrapper (`OtherDownloads`), so they wrap as a pair. In Letter's 640 px column the Mac's button sits on the first line and the pair on the next, never Linux alone. Lumen's and Midnight's wide rows hold all three on one line. Unset, there is no wrapper, so the markup is exactly as before.
- **The waitlist, once set:**
  - The hero note's "Windows · Join the waitlist" link, the closing's waitlist line and Midnight's waitlist section don't render.
  - `routes()` skips the waitlist page, so it leaves the build and the sitemap. The Worker's 301 answers old links.
- **Pricing:**
  - Once set, `GetButton` adds Windows' link, hidden. `client.ts` shows it on a Windows user agent, after the phone check: a narrow window counts as a phone first. One function (`showGet`) sets every pricing control from the visitor's system. It runs on load and again whenever the window crosses the phone's width, restoring each control's original link and label.
  - The line under the button names the other two computers ("Also for Mac and Linux" on Windows, "Also for Mac and Windows" on Linux, "Also for Windows and Linux" on a Mac). It leads to `#download`, where each has its own button.
  - Without JS it reads "Also for Windows and Linux", the Mac's case, and still leads to the downloads.
- **Copy** (`copy/windows.ts`, `withWindows`), once set, both languages:
  - `COPY` is built with Windows wording. `set` replaces whole strings: the hero note, pricing's "for Mac, Windows and Linux", and the policies' "Last updated" (only when later). `swaps` replace a phrase inside one named field.
  - Every swap must match exactly once in its own field, or building `COPY` throws. A copy edit that breaks or moves a swap fails the tests instead of shipping stale words. Both languages must list the same fields.
  - The FAQ says "on Windows 10 and later (from the Microsoft Store)".
  - The terms drop the waitlist.
  - The privacy policy:
    - covers Mac, Windows and Linux
    - says secrets are protected by Windows' data protection for the account
    - says the connector is on every system
    - says Windows' copy is updated by the Microsoft Store
    - names Terno's Windows folder, `%LOCALAPPDATA%\Terno` (the path `profile.ts` picks), beside the Mac's and Linux's folders. It makes no promise about uninstalling: today's Windows installer keeps the profile.
    - replaces the waitlist paragraph: "Until <month> the site also had a waitlist … each address is used once, to tell that person Terno is ready for the platform they chose, then deleted." It keeps the sentence about using the IP address briefly to stop abuse (the download limiter still does), and says the Windows button leads to Microsoft's site, under Microsoft's privacy terms.
- **Elsewhere, once set:** the JSON-LD `operatingSystem` is "macOS, Windows, Linux", `/llms.txt` names Windows 10+ from the Store, and the blog's two closing lines name Windows, keeping the blog's Oxford comma. The blog posts' own text, which is dated writing, is left alone.
- **Icon:** `Windows: "WindowsNewIcon"` in `catalog.ts`, then `gen:icons`.

### The downloads report (plan 363)

- `microsoft-store` reads as "Windows (Microsoft Store)" in its own "Store" group, after the releases.
- Its GitHub column is "–", because the file isn't GitHub's.
- `/download/windows` with no file is listed under "No file to send" as "Windows".
- Windows gets its own breakdown.

## Tests

Two states. The committed one is unset. The "ID set" state is rendered by mocking `./windows` in tests, and by setting the constant locally for e2e and screenshots.

- **`worker/worker.test.ts`, the unset state and an injected store:**
  - `/download/windows` set and unset, in both languages, with what each counts and no GitHub lookup
  - `isTarget`
  - `isStoreId`, `storeInstallerUrl`, and the committed constant's validity once set
  - `closedWaitlist`: each path, form, oversize body and JSON case, plus null for anything else
  - the unset Worker end to end: counted by path, the waitlist page and form as before
  - the report's Store line, ordering, dash, fallback and breakdown
- **`worker/windows-ships.test.ts`, with `WINDOWS_STORE` mocked:** the Worker's 302 to the Store, the waitlist's 301s, the form's 303 and the JSON 410, with nothing stored.
- **`windows-ships.test.ts`, with `WINDOWS_STORE` mocked:**
  - `COPY` builds, so every swap matched once in both languages.
  - Every design and language has rows in the order Mac, Windows, Linux, with Windows' href, label, icon and Linux's class.
  - No waitlist form, link, section or word, and no waitlist route; the hero note keeps pricing.
  - Pricing's hidden Windows link and the other line's labels.
  - The meta description, FAQ, JSON-LD, llms.txt, blog closings and policies, with dates in both languages.
- **`render.test.ts`**: pinned to the unset state (`vi.mock` with `WINDOWS_STORE: null`), so setting the ID can't fail the deploy's test step. It also holds each policy's date to `POLICY_DATES` in both languages.
- **`e2e/site.spec.ts`:**
  - The suite's default user agent is now said: a Mac's Chrome, where before it was Playwright's Windows one.
  - In both states: the keyboard order Mac → Windows → Linux (set), the phone's hidden files (four when set), Linux's and no-JS pricing lines, and routing `/download/windows` to the Store or `/es/download/`.
  - The waitlist's tests skip once set.
  - A set-only test covers the button in every design and language (the pair on one line, Mac's first), pricing on Edge/Windows, the Store redirect, and `/es/waitlist/` → `/es/#download`.

## Performance and resources

- No new requests and no script on the page beyond two string checks in `client.ts`.
- The Worker's Windows path does no lookup.
- The icon is one inline SVG.

## Out of scope

- **The Store package itself:** MSIX packaging, Partner Center listing, Store updates in place of electron-updater, and the profile path under MSIX virtualization. That is app work for its own plan.
- Emailing the waitlist, and deleting its rows afterwards (the owner, with `pnpm waitlist:csv`).
- Old blog posts that say "Mac and Linux".

## When the owner sets the ID

1. Register Terno in Partner Center and publish it to the Store as an MSIX package. The Store build updates through the Store, not electron-updater.
2. In apps.microsoft.com/badge, make a Direct-mode badge, and check that its link is `https://get.microsoft.com/installer/download/<ID>`. If it isn't, change `storeInstallerUrl`.
3. Before you announce it, install from that Direct link on a clean Windows 10 or 11 PC (x64, and Arm if offered) and check:
   - Terno installs and opens.
   - The profile is where the policy says (`%LOCALAPPDATA%\Terno`). If MSIX keeps it elsewhere, change that swap in both languages.
   - Updates come from the Store.
4. Set `WINDOWS_STORE = { productId: "<ID>", since: "<today>" }` in `apps/site/src/windows.ts`. Run the site's unit tests and `pnpm --filter @terno/site test:site`, which in this state also runs the Windows tests. Then push and deploy.
5. Write to the waitlist's Windows sign-ups: `pnpm waitlist:csv --platform=windows` (without `--platform=` it exports every platform). Then delete the rows you wrote to, and the CSV.

## Revisions after the Codex review

Codex critiqued the plan (12 points) after the design changed to the Store, against code already written for it.

1. **Setting the ID would fail the deploy.** `pnpm deploy:site` runs the site's unit tests first, and `render.test.ts` required the waitlist from the real constant. Fixed: `render.test.ts` is pinned to the unset state. The whole site unit suite was run with the ID set: 237 passed, 1 skipped (the unset-only test).
2. **The owner's export command.** `pnpm waitlist:csv windows` ignores the positional argument and exports every platform. Fixed in the checklist (`--platform=windows`). The script itself is unchanged.
3. **Verify the Store package before announcing it.** Added to the checklist (step 3). `isStoreId` now accepts only an MSIX package's ID (`9…`).
4. **The policy missed two network facts.** Fixed in both languages: Windows' updates come from the Store; the Windows button goes to Microsoft's site; the abuse-prevention sentence stays.
5. **Policy dates frozen at launch.** Fixed: `POLICY_DATES` plus `isLater`, so Windows' day replaces a policy's date only when later. Tested both ways.
6. **The closing 301 could outlive a rollback.** Fixed: the closed waitlist's redirects are `no-store`. Tested.
7. **An already-open waitlist tab after the switch** shows "The list is full for now". Not changed. It needs a page opened before the switch and submitted after; the message is harmless, and fixing it would mean shipping a new client outcome first.
8. **Pricing decided once, at load.** Fixed: `showGet` runs again when the window crosses the phone's width. An e2e test crosses it in both directions on a Mac, a Linux PC and, when set, Windows.
9. **The unset build changed.** The pair wrapper now renders only once set, so the unset markup is as before. `/download/windows` going to `/download/` while unset is the one deliberate change; it is named above.
10. **Store counting untested end to end.** Fixed: `worker/windows-ships.test.ts` clicks through the Worker, waits for the counting, and checks the four `microsoft-store` tallies.
11. **A missing Spanish line would pass.** Fixed: swaps name their field, and a test requires both languages to list the same fields.
12. **Layout coverage.** The set-only e2e checks the live closing in both languages. Running the Windows e2e still means setting the constant by hand: a test-only switch in production code would be worse.

## Codex code review

Seven findings against the same diff. Six repeat the critique and are fixed as above: deploy test pinning (1), pricing on resize (3), `no-store` (4), policy dates (5), field-scoped swaps (6) and the Store count test (7).

The other one (2) was new: the privacy text promised that uninstalling removes Windows mail, but `package-win.mjs` keeps the profile on uninstall, and a profile can live elsewhere. Fixed: the policy names the folder to delete instead, and a test checks that the policy never says "uninstall".

## Results

- Site unit tests: 238 pass unset. With the ID set, 237 pass and 1 is skipped.
- Typecheck and `oxlint --deny-warnings` pass.
- e2e (`test:site`): 85 pass unset with 1 skipped (the set-only test); 83 pass set with 3 skipped (the waitlist's tests).
- `packages/ui/src/icons.test.tsx` passes.
- Already failing on the base: the i18n repo walk (English-only blog, `apps/cloud`) and `no-hardcoded` (`apps/web/src/lib/signatures.ts`). Neither file is part of this change.
- Screenshots of the set state: hero and closing in Letter (light, desktop, 700 px, and Spanish), Lumen (light and dark, desktop, 700 and 390 px), Midnight (dark, desktop, 390 and 320 px), and pricing on Windows.

## Shipped, and one main button (owner, 2026-12-11)

Terno Mail went live in the Microsoft Store on 2026-12-11. `WINDOWS_STORE` is `{ productId: "9NCTJ9CCJTF8", since: "2026-12-11" }`, the privacy policy names the Store copy's folder (`%USERPROFILE%\.terno`, plan 368), and the site is deployed. The waitlist held no one, so no launch email went out.

> for the buttons, since 3 buttons look very weird, lets have a main button with the one for their OS that they are currently on, and another buttons for the other 2 options

Asked to choose between a menu, text links and two small buttons, the owner picked **main + one "Other systems" button**. Every place to download (the hero's and the closing's, in all three designs) is now `PlatformDownloads` (`parts/download.tsx`):

- **The main button** is the visitor's computer's, in the design's main style: the Mac's choice (plan 359), Windows' Store link, or Linux's packages page. The page carries all three; client.ts shows the visitor's (`data-os`) and hides the rest. As rendered, without the script, and on a phone or tablet, the Mac's leads, as before.
- **"Other systems"** (es "Otros sistemas") sits beside it in the design's quiet style, as a `details[data-menu]` like the Mac's choice (the same panel, Esc and click-away). Its second line names what it holds ("Windows · Linux" on a Mac), so the two buttons match in height. The dot is the stylesheet's. Its entries are the other computers' downloads: Mac with Apple chip, Mac with Intel processor, Windows, Linux. client.ts hides the visitor's own (`data-other`).
- `OtherDownloads` (the pair wrapper) is gone, and `DownloadMac`, `DownloadWindows` and `DownloadLinux` are private to the module. Pricing (`showGet`) is unchanged.

Tests: `windows-ships.test.ts` checks each place's main buttons, their shared class, and the menu's names and entries as rendered. `render.test.ts` counts each computer twice per place. The e2e test runs as a Mac, a Windows PC and a Linux PC on every home page, in both languages and all designs. In each case it checks the one main button shown, the menu's button on the same line and at the same height, the names under it, and its entries when open. The keyboard test reaches the Mac's main button, then "Other systems", and none of the hidden downloads. Screenshots: Letter as each computer with the menu open, Lumen and Midnight dark as Windows, and a phone in Spanish.

### The Codex code review (one main button)

Five findings, all fixed. Each regression test was checked to fail with its fix undone.

1. **Letter's open menu ran off the screen.** At 640 px in Spanish, the 336 px panel started at the menu button's left edge and ran past the right side. Letter's menu now opens leftward from the button's right edge (`othersMenu="site-menu-end"`). The e2e test opens both of Letter's menus at 640 px, in both languages and as each computer, and checks the panel stays on the screen.
2. **An Android tablet in Chrome's desktop mode got Linux as its main button.** It sends a Linux PC's user agent. A touch-first screen (`pointer: coarse`) with that agent now counts as handheld, as an iPad does, so it keeps the Mac's button. Pricing treats it as a phone, as it does an iPad. e2e: a Linux agent with touch keeps the Mac's main button.
3. **Visitors on Windows and Linux lost the hint on telling Macs apart.** The menu now carries the Mac chooser's "Not sure? … About This Mac" hint, shown with the Mac's entries. Unit and e2e tests cover it.
4. **The platform test skipped the build without a Store ID.** It now runs in both states. Without the ID, a Windows visitor gets the Mac's main button and the menu holds only Linux. Only the Store's own assertions are gated. The suite was run once with `WINDOWS_STORE = null`, and all 90 tests passed.
5. **The menu tests didn't check dismissal.** The e2e test now opens both places' menus. It checks the button's accessible name ("Other systems Windows · Linux"), that Escape closes the menu and gives focus back, and that opening one menu closes the other. The no-script test opens "Other systems" in both places and checks the entries and the single main button.
