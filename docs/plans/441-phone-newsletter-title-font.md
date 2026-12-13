# Plan 441: the phone's newsletter title in Newsreader

## The request (verbatim)

> i think we need a better serif font for this thatlooks better, show me 5 proposals with examples of how it looks on our ui

Five were drawn on the Byline page (plan 440), in light and dark, with three more titles beside each: Newsreader, Fraunces, Instrument Serif, Source Serif 4 Display and Iowan Old Style (`scratchpad/serif-props/`). The owner:

> lets do newsreader and bundle it

## What exists

- Plan 440: a newsletter's one message opens with its subject as a title (`Subject`'s `serif` look, `ui/reader-subject.tsx`), in the system serif: `fontFamily: "ui-serif"` on iOS (New York), `"serif"` on Android (Noto Serif); 24/30, weight 500, letter spacing -0.3 on iOS.
- The phone bundles no fonts. Its native projects are generated (`apps/mobile/ios` is ignored; `expo prebuild`), so anything native goes through `app.json`'s config plugins.
- `expo-font` (58.0.12) is already in the app: `expo` depends on it and autolinks its native module. Its config plugin (`expo-font` in `plugins`, `fonts: [...]`) copies a font into the iOS target's resources and lists it in `UIAppFonts`, and into Android's `assets/fonts/`. That embeds the font in the build: nothing is loaded at run time (no `useFonts`, nothing lazy, no network).
- The desktop bundles its fonts from Fontsource packages as woff2 (plan 15). iOS doesn't read woff2, so those packages don't serve here.

## Design

### 1. The font file

`apps/mobile/assets/fonts/NewsreaderTitle.ttf`, cut from Production Type's Newsreader 1.003 (`Newsreader[opsz,wght].ttf` from google/fonts, SIL OFL 1.1, no Reserved Font Name):

- **One static face.** The variable font is pinned at `wght=500 opsz=25` (`fonttools varLib.instancer`). That is the weight and the optical size the owner saw at 25 pt. One face, not the variable font: React Native 0.88 could set the axes (`fontVariationSettings`), but the static cut is a quarter of the size and its shapes are fixed at the ones that were approved.
- **Renamed** "Newsreader Title" (PostScript `NewsreaderTitle`, weight class 500). The OFL lets a modified version keep the name when there's no Reserved Font Name. The new name says it's our cut and keeps it from clashing with a Newsreader the system might have.
- **Kept**: every character the font has (564: Latin, including Vietnamese, punctuation, currency), kerning and its features (`liga`, `case`, `tnum`, `sups`, `ordn`, `locl`). **Dropped**: the variation tables, `DSIG`, `STAT`, and every name record except copyright, family, style, unique id, full name, version, PostScript name, licence and licence URL. About 100 KB.
- **The licence.** The copyright and the short OFL notice stay in the font's own name records (0, 13, 14). The full licence ships in the app too: Settings → About Terno gets a **Fonts** row that opens a page with each bundled font's licence in full, offline and selectable (`lib/font-notices.ts`, word for word `OFL.txt`; a test compares them). The page reflows it (`noticeBlocks`): the file's 70-column line breaks would rag on a phone, so each block's lines join into a paragraph under its all-caps heading, and the rules of dashes go. A test checks every word is kept. The page's note says what the font is used for (en and es). `OFL.txt` sits beside the font in the repo, with a `README.md` giving the source, its SHA-256 and the exact commands to cut it again.
- **One family name on both platforms.** Android's family name is the file's name, and iOS takes the PostScript name. Naming both `NewsreaderTitle` means one string in the style.

### 2. Into the build

`app.json` adds `./plugins/fonts`, a local plugin that lists the fonts (`FONTS`) and hands them to `expo-font`'s own config plugin, required from `expo`'s install. `expo-font` comes with `expo`, which autolinks its native module. A direct dependency was tried: pnpm linked it as a second copy without its peers, and a bare `"expo-font"` plugin entry doesn't resolve from `apps/mobile`. No native code changes.

### 3. The title's style

- `fontFamily: "NewsreaderTitle"`, **25 pt on a 31 pt line**, letter spacing **-0.25** (the drawn proposal). No `fontWeight`, on the title or on the references inside it: the weight is in the file. iOS would find the one face anyway, and Android sends 400 and 500 to the same file, but a bold would make it look for a `_bold` file and fall back to a system face.
- **Letters the font doesn't draw.** A subject with a letter or mark the font doesn't draw keeps the system serif at plan 440's settings: Greek, Cyrillic, Arabic, Chinese, ĳ or ー. iOS would otherwise draw those letters in the system sans inside a serif title, so the title would show two fonts at once. The test is the font's own coverage, not a script: `LETTERS` lists the letters and marks its `cmap` maps (435 code points in 39 ranges; a test reads them from the file). It's checked on the subject composed (NFC), so a Vietnamese title written with combining marks reads as the precomposed one. Digits, punctuation, symbols and emoji don't decide (`١٢` in a Latin title stays Newsreader): one the font lacks falls back by itself. `titleFont(subject)` in `lib/title-font.ts` returns the style and whether it's the bundled face, worked out in a `useMemo` beside the fold. The set is built on the first title.
- The folded references inside the title keep their tabular figures (`tnum` is in the font). They ask no weight in Newsreader, and `400` in the system serif as before.

Nothing else changes: the byline, the summary card, the plan 436 header (non-newsletters), large text. The title still scales with the text size.

## Copy (en and es)

- `mobile.settings.fonts`: "Fonts" / "Tipos de letra"
- `mobile.settings.fontsNewsreader`: "Newsletter titles are set in Newsreader, under the license above." / "Los títulos de los boletines usan Newsreader, con la licencia de arriba."

## Tests

- `lib/title-font.test.ts`, `titleFont`: Newsreader for English, Spanish (á ñ ¿ « »), Vietnamese precomposed and decomposed, digits (Arabic-Indic too) and currency, emoji and an empty subject. The system serif for Greek, Cyrillic, Chinese, Arabic, an English subject with one Cyrillic word, ĳ and ー.
- The same file, the bundled face (a small reader of the `sfnt` table directory, `name`, `OS/2` and `cmap` formats 4 and 12, counting only glyphs other than `.notdef`):
  - `plugins/fonts.js` lists the file, named for the family (Android's lookup); `app.json` names the plugin; and the plugin adds iOS and Android steps.
  - The file is static TrueType with no `fvar`. Its PostScript name is the family (iOS's lookup), its name record 1 is "Newsreader Title", its copyright and OFL records are there, and its weight class is 500.
  - The `cmap` covers printable ASCII, Latin-1 and Latin Extended-A (less Ĳ ĳ ŉ), and its letters and marks are exactly `LETTERS`.
  - `FONT_NOTICES` is `OFL.txt`, word for word.
- `ui/reader-subject.test.tsx`: the serif look carries Newsreader's style for a Latin subject, its references with no weight and tabular figures. For a Greek one, the system serif and the references at 400.
- `ui/reader-top.test.tsx`: the title's type is mocked, so the order test doesn't depend on font names.
- Visual: a Release simulator build with the font in the app bundle and `UIAppFonts`. The Compile Weekly newsletter in light and dark at the default text size and at accessibility-large text, with the title's left edge against the byline's face and the gap under it. A non-newsletter (unchanged), and About → Fonts in light and dark.

## Performance and resources

About 100 KB more in the app. iOS registers `UIAppFonts` at launch, once (the system caches the face). Android reads it from assets on the first newsletter and keeps the typeface. One regex test on the subject, memoized with the fold. No run-time loading, no network, no timers.

## Out of scope

- The desktop and the web.
- Newsreader anywhere else on the phone (plain subjects stay in the system sans).
- Italic, or a second weight.
- Other scripts in a serif of their own beyond the system's.

## Revisions after the Codex review

Codex read the plan against the code (12 points). Changes:

1. The plugin entry: a local `plugins/fonts.js` resolving `expo-font`'s plugin through `expo`, not a direct dependency (pnpm linked a peerless second copy). A test runs the plugin and checks it adds both platforms' steps.
2. The names: the test checks the PostScript name and the file's name against the style's family, and the family record (1) on its own.
3. The weight: no weight on the references inside Newsreader either. The system serif keeps its 400 references.
4. The plan no longer says React Native can't set `opsz`; the static cut stays for its size and fixed shapes.
5, 6. The fallback is decided by the font's own letters and marks (`LETTERS`, checked against the file), on the NFC subject, not by script. Arabic-Indic digits no longer send a Latin title to the system serif; ĳ and ー do.
7. The test's `cmap` reader applies `idDelta` to glyph-array entries, skips glyph 0 in format 12, and reads only Windows Unicode subtables.
8. The full licence ships in the app: About → Fonts.
9. The tests live in `src/lib/title-font.test.ts`, inside the unit project's globs.
10. The visual pass checks the built app's bundle for the font and `UIAppFonts`. Android isn't built in this round: the same plugin writes `assets/fonts/NewsreaderTitle.ttf`, and the file name is the family Android looks up. Checking an APK waits for the next Android build.
11. The top test mocks the title's type rather than matching font names.
12. The visual pass looks at the title's left edge against the byline's face and the gap below a wrapped title, at the default and accessibility sizes.

## Revisions after Astra's code review

Astra (gpt-6.3-astra) reviewed the code: four findings, all fixed.

1. Emoji with a variation selector or a keycap (❤️ ✈️ 1️⃣) sent a Latin title to the system serif, since U+FE0F and U+20E3 are marks. Variation selectors and the keycap no longer decide. Tested with those three.
2. The coverage tests didn't fail without NFC or without the mark check. Added `e` + macron + grave (composes to ḕ, which the font lacks) and `x` + overline (a mark it lacks); ー is tested on its own ("Issue ー").
3. The plugin test only saw that both platforms had steps. It now runs the iOS plist step and the Android copy step (into a temporary folder) and checks `UIAppFonts` and `assets/fonts/NewsreaderTitle.ttf`.
4. The README's recipe couldn't reproduce the file's SHA-256: fontTools stamps the save time. It now pins fontTools 4.65.0 and the font's modification time. Rerun from scratch, it gives the same bytes.

## Verified

- Unit tests: `title-font`, `reader-subject`, `reader-top`, `reader-byline` and `read-time`. Mobile typecheck and lint are clean.
- Release simulator build on a separate iPhone 17 Pro simulator (the shared one was held by another thread). The app bundle has `NewsreaderTitle.ttf` and its `UIAppFonts` entry.
- Compile Weekly is in Newsreader, light and dark. The title's left edge lines up with the byline's face, and there's 12 pt below it. At accessibility-large text the title scales and the reading time and date stack under the name.
- About → Fonts in light and dark: the reflowed licence.
