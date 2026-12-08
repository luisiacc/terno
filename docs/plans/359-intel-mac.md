# Plan 359: Terno for Intel Macs

## Request (verbatim)

> what would it take to support mac build for intel macs, not silicon only

> ok start a worktree and start working on this build.
>
> on the marketing site, lets have a dropdown when they click on the button to download for both versions(make it clear for people who don't know what apple silicon is)
>
> lets also update the wording on that button.
>
> we don't promise anything. lets have a base model the mac users using intel use mostly if we can do it easily.

## What exists

- **Packaging** (`apps/desktop/scripts/package.mjs`) builds macOS arm64 only (plan 126's out of scope: "Intel or universal builds"): one zip target, `Arch.arm64`, from the host's own Electron (`electronDist`), then checks one app at `release/mac-arm64/Terno.app` (`lipo` must say `arm64`, fuses, icon, the agents' bridge, the Contacts reader, Alerts), then one DMG `Terno-<v>-arm64.dmg`.
- **Native helpers**: the agents' bridge (`native/terno-mcp.c`, plan 293) and the Contacts reader (`native/terno-contacts.swift`, plan 328) compile for `arm64` only; `bridgeCompiler` throws for any other Mac architecture, `assertMacExecutable` wants a thin arm64 executable. `MACOS_MIN` is `12.0`, but Electron 45's own `LSMinimumSystemVersion` is `13.0`.
- **Release** (`release-assets.mjs`, `release.mjs`, `release.yml`): the Mac files are the arm64 zip, its blockmap, the channel file and the arm64 DMG; `build-mac` checks `mac-arm64/Terno.app` and the one zip. Linux already ships x64 and arm64 side by side from one script (`LINUX_ARCHES`, plan 189): the pattern to follow.
- **Updates**: electron-updater 6.8.11's `MacUpdater.filterFilesForArch` takes the files with `arm64` in their name on an arm64 Mac and the others on an Intel Mac, so one channel file listing both zips updates each copy with its own. Our policy already refuses an x64 copy under Rosetta (`translated`, with a message telling the user to get the Apple silicon version).
- **Runtime**: no native Node modules (SQLite is `node:sqlite`); nothing else in the app depends on the architecture.
- **Site** (Letter is the live design; Lumen and Midnight are previews): `DownloadMac` is a link to the Worker's `/download/mac` (302 to the latest stable release's `-arm64.dmg`), with "Download for Mac / Apple silicon (M1 or later) · macOS 13+". Pricing's `GetButton` links there too (client.ts swaps it on Linux and phones). The FAQ and the hero note say "Apple silicon (M1 or later)". client.ts already closes any `details[data-menu]` on Esc and an outside click.

## Design

### The Intel build: a second build, not a universal one

A universal app doubles every download and every update for the Apple silicon majority (principle 5). Two builds cost nothing at runtime: the updater picks by name.

- `release-assets.mjs` gets `MAC_ARCHES`, as `LINUX_ARCHES`: `{ arch: "arm64", lipo: "arm64", clang: "arm64", dir: "mac-arm64" }` and `{ arch: "x64", lipo: "x86_64", clang: "x86_64", dir: "mac" }` (electron-builder's output folders). `releaseAssets` lists the zip, blockmap and DMG for each, and the one channel file.
- `package.mjs` builds the zip target for both architectures in one `build()` (one `latest-mac.yml` listing both zips). `electronDist` becomes a hook: the host's own Electron for the host's architecture, otherwise `null`, so electron-builder downloads (and checks) the other one, as Linux does. `TERNO_MAC_ARCH=arm64` (or `x64`) packages one, as `TERNO_LINUX_ARCH`; a test build (update smoke) packages only the host's.
- Every check after the build runs per app: designated requirement, `lipo` (the expected architecture, thin), icon, fuses, the bridge, the Contacts reader, Alerts. Then one DMG per architecture, `Terno-<v>-arm64.dmg` and `Terno-<v>-x64.dmg`, each mounted and checked.
- The bridge compiles with `-arch x86_64` for x64; the Contacts reader with `-target x86_64-apple-macos13.0`. Both cross-compile on Apple silicon with the stock toolchain. `assertMacExecutable`/`assertMacBridge`/`assertMacContacts` take the architecture.
- `release.mjs build-mac` checks both apps and both zips; the channel-file check wants both zips.
- `MACOS_MIN` becomes `13.0`, what the bundled Electron requires; a unit test reads Electron's `Info.plist` so the two can't drift.

### The oldest Mac ("a base model the mac users using intel use mostly")

Electron 45 needs macOS 13 Ventura, so that's the floor for both builds: Intel Macs from 2017 (MacBook Pro, iMac), 2018 (MacBook Air, Mac mini) and the 2019 Mac Pro. Going lower would mean an older Electron, which isn't easy and costs security fixes, so we don't. The site keeps "macOS 13+" and promises nothing about how long Intel lasts.

### The site: one button, a chooser under it

- `DownloadMac` becomes a `<details data-menu>`: the summary looks like today's button, with new words and a chevron; the panel holds two links and a hint:
  - **Download for Mac** · *Apple chip or Intel · macOS 13+* (the button)
  - **Mac with Apple chip** · *M1 or later; most Macs from 2021 on* → `/download/mac`
  - **Mac with Intel processor** · *Most Macs from before 2021* → `/download/mac-intel`
  - *Not sure? Choose Apple menu → About This Mac. A Mac with an Apple chip shows “Chip: Apple M…”; an Intel Mac shows “Processor … Intel”.*
  Apple's own words ("Mac with Apple chip", "Mac with Intel processor"; Spanish "Mac con chip de Apple", "Mac con procesador Intel"), so the people who don't know "Apple silicon" can tell from About This Mac.
- It works without the script (native `details`); client.ts's menu handling adds Esc and outside click. The summary is keyboard-reachable and announces expanded/collapsed natively; the links are plain links. The panel opens with a ≤ 100 ms fade (none when motion is reduced). Colors come from per-design `--menu-*` tokens (Letter light and dark, Lumen, Midnight).
- Pricing's `GetButton`: on a Mac the same chooser (its summary in the plan's button style and label); on Linux and phones client.ts shows the existing link instead (Linux packages / the closing's downloads), and "Also for Mac" leads to the downloads section's chooser.
- Worker: `/download/mac-intel` → `Terno-<v>-x64.dmg` (falls back to `/download/` like the others while no release has one).
- Copy: the hero note, the FAQ answer ("Macs with an Apple chip or an Intel processor, macOS 13 or later"), the button, the menu, the desktop's `updates.unsupported.translated` (in the same words), in `en` and `es`.

## Tests

- Unit (`release-ci.test.ts`): `releaseAssets` lists both architectures' files; `MAC_ARCHES` names.
- Unit (`mcp-bridge.test.ts`, `contacts-helper.test.ts`): each compiles for both architectures and `file` reports the right one; `bridgeCompiler` throws for an unknown one; `MACOS_MIN` equals Electron's `LSMinimumSystemVersion`.
- Unit (`worker.test.ts`): `/download/mac-intel` picks the x64 DMG, never the arm64 one, and `/download/mac` never the x64 one.
- Unit (`render.test.ts`): the chooser's two links on every home design and language, the copy.
- Site e2e (`site.spec.ts`): the chooser opens on click, Esc closes it and returns focus, an outside click closes it, its links go to the two paths; pricing's button opens it on a Mac UA and is a link on Linux; axe-clean with it open.
- Packaging: `pnpm dist:mac` builds both, its own checks pass for both; the x64 app launches under Rosetta (`packaged.smoke.ts` with `TERNO_SMOKE_APP`, its bridge check reading the app's architecture).
- Screenshots of the chooser, light and dark, Letter (and the previews).

## Perf and resources

Nothing at runtime. A release's Mac job builds, signs and notarizes two apps (about double the Mac time); `TERNO_MAC_ARCH` keeps a local smoke loop on one.

## Out of scope

- A universal build.
- A CI smoke on a real Intel runner (`macos-15-intel`): the x64 app is checked by package.mjs/release.mjs and run under Rosetta locally. A follow-up if Intel users report problems.
- Perf gates on Intel hardware.
- Telling the waitlist's "Mac Intel" sign-ups (an owner's call once a release has it).

## Revisions after the Codex review

Codex's critique of the plan (11 points); what changed:

1. **Running the Contacts reader on the wrong Mac.** `assertMacContacts` runs `status` only where this Mac can run the reader: its own architecture, or Intel's under Rosetta. An Intel Mac can't run the arm64 reader, so it checks that one without running it. An Apple silicon Mac without Rosetta throws, with the command to install it. The release workflow installs Rosetta before the build.
2. **The update's size.** `engine.check` took the first zip in the feed, which could be the other architecture's. `zipForArch` (policy.ts) picks this Mac's zip as MacUpdater does, and is tested in either order.
3. **The channel file.** `channelZips` reads the `files` list, never the old `path` key (which electron-builder sets to the *first* zip, the Intel one). release.mjs checks the exact version and that both zips are listed with the size and sha512 of the files on disk.
4. **The Intel launch smoke.** packaged.smoke.ts takes `TERNO_SMOKE_APP`, fails rather than skip when it's named and missing, and checks that main runs as the app's architecture (`x64` under Rosetta) and that the bridge matches it.
5. **The update smoke.** Each test's feed lists an Intel zip first. The arm64 copy must download its own zip and never request the Intel one. A native Intel run stays out of scope.
6. **The release's debugging probe.** It runs again on `release/mac/Terno.app`.
7. **The Worker's fallback.** `/download/mac-intel` falls back to `/download/` (never the Linux notice) and keeps `?lang=es`. This is tested with a release that has only the arm64 DMG, like every release before this one.
8. **Pricing with no script.** Pricing renders the Mac chooser, with the Linux link under it. A link in its place stays hidden until client.ts knows the computer is Linux or a phone. There are tests with no script at 1440 and 320 px.
9. **The keyboard gate.** It now reaches the chooser's button. Closed, the two downloads aren't in the Tab order. A new test opens it with Enter, Tabs Apple then Intel, and checks that Escape returns focus to the button.
10. **Midnight's closing card** no longer clips (`overflow-hidden` dropped; its gradient needs none). A test clicks the Intel link there and in pricing.
11. **Declined: renaming the button.** "Download for Mac" stays, because it says what the button leads to, and the chevron says it opens. The words that changed are the ones the owner meant: "Apple silicon (M1 or later)" is now "Apple chip or Intel".

Also, `MACOS_MIN` was 12.0, but the bundled Electron 45 requires 13.0. A unit test now reads Electron's `LSMinimumSystemVersion`.

## Codex code review

Seven findings. All were fixed, each with a test that fails without the fix:

1. **An Intel Mac could be offered an update it can't install** (an Apple-silicon-only feed): the copy would try a download MacUpdater refuses, and with a `minimumVersion` it would demand that update. `offerFor` (policy.ts) offers nothing and requires nothing when the feed lists no zip for this Mac (policy.test.ts).
2. **Tab past the pricing chooser's Intel link** focused "Also for Linux" under the still-open panel. client.ts now closes a menu when focus leaves it (site.spec.ts). With no script nothing would close it, so the panel opens in the page's flow (`html:not(.js)`).
3. **The smoke suite assumed `mac-arm64`.** `e2e/packaged-app.ts` (`PACKAGED_APP`) is the one default for every smoke and perf spec: `TERNO_SMOKE_APP`, else this Mac's own architecture's app.
4. **Midnight's hero window painted over the open panel's hint** (`.mn-hero > *` are sibling stacking contexts at z 1). The part with an open chooser goes up to z 2. The site test now checks that nothing covers the Intel link or the hint in every place a chooser opens.
5. **Copies from before this plan show the first zip's size.** electron-builder writes the Intel zip first, so `armFirst` puts the Apple silicon zip first and makes the old `path`/`sha512` name it. release.mjs refuses a feed that isn't in that order (release-ci.test.ts).
6. **Pricing buttons shrank to their label in Lumen and Midnight**, because the design's `inline-flex` beat the block rule. The chooser now holds the card margins, and its button takes the full width.
7. **The update smoke didn't check the size offered.** It now does: the arm64 zip's, with the one-byte Intel decoy listed first.

Under Rosetta, a fresh copy of the Intel app took 93 s to show its first mail on a loaded machine, because Rosetta translates Electron on first run. The packaged smoke waits longer when it runs translated (`translated`); the checks themselves are the same.

The plan 21 restart test closed the app before Chromium had written localStorage to disk, which took seconds under Rosetta. It now waits until the width is on disk, on both architectures. With that, the packaged smoke passes on the Intel app under Rosetta except for two tests that fail on Apple silicon too, from other plans on main: "Lumen by default" (plan 358 made Atelier the default) and the storage inventory (`terno:shortcut-nudges` isn't in its list).
