# Plan 465: Christmas themes (First Snow, Glass Bauble), the December group, the sidebar card and the switch

- **Status:** approved (2026-12-14), building. Where this plan and "Revisions after the Codex review" or "The owner's answers" differ, the later section holds.
- **Builds on:** plan 15 (designs, colours in palettes), plan 66 (sidebar hover), plan 138 (palettes per style), plan 158 (the UI rating), plan 222 (a scene drawn in tokens: `automated-clear.tsx`), plan 250 (the shell's ground is the sidebar's), plan 297/334 (the Pro box in the sidebar's footer stack), plan 358 (Atelier and its own colours by default).
- **Explorations:** `docs/design/desktop/explore/christmas/` (round 1 palettes, rejected; round 2 the nine tree themes; `celebrate/` the switch prototype). Round 2 gallery: https://claude.ai/artifact/4h747nwtvFUjS1vbkLuhn2. Switch prototype: https://claude.ai/artifact/2GH6g32xz67NghD7nGSvYE.

## The request

The owner, 2026-12-14, after round 2:

> lets do 2, astra first snow and astra glass bubble.
>
> they are both on light themes, and during december(of any year) they have their own section on the top called christmass with those 2.
>
> lets also have a suggestion on the bottom sidebar on the left, with 'you want to use christmass theme?' or something like that, clicking them activates first snow theme, and we need some kind of animation of the colors changing and the tree showing up slowly and maybe with a very cool animation, worthy oof posting in social media

Earlier in the same thread: "i want the christmass tree experience green and red, maybe even some kind of graphics with a small adorned christmass on the sidebar popping out".

## What exists

- **Palettes** are flat: core's `BUILTIN_THEMES` (`packages/core/src/themes.ts:135`, `{id, mode}`, 11 light then 13 dark), the registry's `THEMES` in the same order (`packages/ui/src/themes/registry.ts:420`, `registry.test.ts:7` checks the order, `:10` hard-codes 11 light). `themesFor(mode)` filters; nothing groups. `themeName()` translates only Terno, Graphite and Relief.
- **Generated CSS:** one `[data-theme=id]` block per palette (`generate.ts`), byte-checked and held to 11.6 KB gzipped (`generate.test.ts:24`). Applying a palette swaps `html[data-theme]` (`apps/web/src/lib/appearance.ts:179`) and sets `data-theme-switching` for two frames, which turns every transition off (`globals.css:665`).
- **The settings:** `lightTheme` / `darkTheme` (`core/src/rpc/contract.ts:254`), `"design"` or a built-in id or `custom:<id>`; set with `updateAppearance()` (`appearance.ts:326`), validated per mode in the backend (`settings.ts:885`).
- **Pickers:** Settings → Appearance (`settings/appearance-tab.tsx:261`, `grid(m, a)`: Style colors, the remembered previous palette, `themesFor(m)`, custom) and first run (`first-run.tsx:274`). Swatch: `ThemePreview` (`appearance-cards.tsx:12`).
- **The sidebar is drawn in the page's inks.** A sidebar's own tokens exist for the ground, the hover, the selection and its text (`sidebar-foreground`, `sidebar-glyph`, `sidebar-primary-ink`, `sidebar-ring`), but most quiet text on it is `text-muted-foreground`, counts are `text-unread-ink`, and some controls bring the page's fills (`Button variant="ghost"`'s `hover:bg-muted`, `Kbd`'s `bg-field`, the Pro box's link in `text-primary`). `CONTRAST_PAIRS` checks `foreground`, `muted-foreground`, `unread-ink` and `ring` on the sidebar, so a palette whose sidebar is a **different lightness from its page** (First Snow: a deep green sidebar beside a white page) cannot pass: one ink can't read on both.
- **The `shell`** (the ground between Atelier's cards) is the sidebar's colour in light (`registry.ts`, plan 250, asserted in `registry.test.ts:44`).
- **The footer stack** at the sidebar's bottom (`sidebar.tsx:1866`): sign-in notice, connection, first sync, update, then `ProOfferCard` / `ProUpgradePrompt`, then the Ask row and the gear. The Pro box is dismissed in `localStorage["terno:pro-offer"]`, kept in step across windows by the `storage` event (`lib/pro-offer.ts`).
- **Motion:** `--motion` capped at 100 ms (`apply.ts:6`); `no-hardcoded.test.ts` forbids literal durations and colours in app code. Named exceptions already exist, each scaled from `--motion` and off when motion is off: setup (`--motion-setup`, 240 ms), new mail sliding in (`flash.ts`, 300 ms), the countdown pill (its timer's length). Reduced motion is `matchMedia` plus Settings' motion (`motionOff`, `apply.ts:31`).

## Design

### 1. The refactor first: the sidebar's own inks (no visible change)

Two new tokens, each defaulting to today's ink, so every existing palette renders the same pixels:

| token | default | used for |
| --- | --- | --- |
| `sidebar-muted` | `muted-foreground` | every quiet text and glyph on the sidebar: section headings, counts, notes, the add rows, the pills' secondary text, the Pro box's body, the Ask shortcut |
| `sidebar-count` | `unread-ink` | unread counts on the sidebar |

Plus three existing tokens used where they belong: `sidebar-ring` for focus on the sidebar (today `ring`), `sidebar-primary-ink` for a link on the sidebar (the Pro box's "Get Pro"), and `sidebar-hover` for a ghost button's hover on the sidebar (the Ask row, the gear). A `Kbd` on the sidebar sits on `sidebar-accent` in `sidebar-muted` (a `tone="sidebar"` prop on `Kbd`/`Shortcut`, not a one-off class).

- Every class listed in the exploration's audit of `sidebar.tsx` and its children (`accounts-heading`, `connection-pill`, `first-sync-pill`, `sign-in-notice`, `update-pill`, `folder-rows`, `space-squares`, `accounts-fold-tip`, `pro-offer-card`, `close-button` on the sidebar) moves to these tokens. The update pill's error uses `destructive-ink` on the sidebar: it gets a pair, and a palette whose sidebar can't carry it overrides it.
- `CONTRAST_PAIRS`: on `sidebar`, `sidebar-accent` and `sidebar-hover`, the pairs become `sidebar-foreground`, `sidebar-muted`, `sidebar-count`, `sidebar-ring` (4.5 / 4.5 / 4.5 / 3), and the gaps found are closed: `sidebar-primary-ink` already, `field` → the Kbd pair above, `destructive-ink` on `sidebar`, category dots and account diamonds at 3:1 on `sidebar` (UI, not text; a palette that can't meet it gets a ring in `sidebar-foreground`, as the prototype draws).
- A source scan (in `no-hardcoded.test.ts`'s style) fails if a file under `components/sidebar*` and the footer components uses `text-muted-foreground`, `text-unread-ink`, `ring-ring`/`ring-primary`, or `hover:bg-muted`, so the next sidebar change can't slip back.
- `registry.test.ts`: for every existing palette `sidebar-muted === muted-foreground` and `sidebar-count === unread-ink` (the refactor changed nothing). Screenshots of the sidebar before and after in Atelier, Lumen and Graphite, light and dark, compared pixel for pixel.

This is the refactor the owner was told about with round 2; it lands as its own commit before any Christmas code.

### 2. Two light palettes

`first-snow-light` and `glass-bauble-light` (light only: the owner, "they are both on light themes"; someone in dark mode keeps their dark palette), Astra's round-2 light tokens and overrides with `sidebar-muted` / `sidebar-count` as real tokens. Both pass every pair in round 2's checks; here they go through `contrast.test.ts` like every palette. `vibrancy: false` (a translucent deep-green sidebar over the desktop would be another colour). Names through i18n: **First Snow** / *Primera nevada*, **Glass Bauble** / *Bola de cristal*.

- First Snow's sidebar is deep green, so Atelier's `shell` (the 3 px between its cards) is green too: that's the intended frame (round 2 shots).
- Generated CSS grows by about 900 bytes gzipped; the budget moves from 11.6 KB to 12.5 KB, said in the test.

### 3. The sidebar scene

A palette may name a **scene**: `scene?: "first-snow" | "glass-bauble"` on `ThemeInput`/`Theme`, plus the scene's own colours (snow, ice, grove, pine, shade, berry, glint), emitted as `--scene-*` **only in that palette's CSS block** (not in `THEME_TOKENS`: no cost to the other 24 palettes, and custom themes never carry one).

- `SidebarScene` (`apps/web/src/components/sidebar-scene/`, one file per scene, JSX like plan 222's `automated-clear.tsx`) draws the active palette's scene in a slot between the nav and the footer stack: `flex: 1; min-height: 0`, the drawing pinned to the bottom, `aria-hidden`, `pointer-events: none`, every part a `<g data-part>` (the switch moves them, §5). Colours only `var(--scene-*)` and sidebar tokens; no literal colour (the no-hardcoded scan covers it).
- **Never over a control:** the slot only takes space the nav doesn't use; under 120 px tall it draws nothing (a container query, no listener). The nav scrolls as today; the scene never scrolls with it.
- **No idle motion:** the scene is static. Its only motion is the switch (§5).
- The scene shows whenever its palette is active, in any month and any style.
- `ThemePreview` (the swatch) gets a tiny version of the scene's tree in its sidebar column for these two, so the cards say "tree" before they're picked.

### 4. December: a "Christmas" group at the top

`themeGroups(mode, now = Date.now())` next to `themesFor` returns `[{ id: "christmas", themes: [first-snow, glass-bauble] }, { id: "all", themes: rest }]` when the local month is December and mode is light; otherwise one group with the Christmas palettes at the end of the light list (after Relief). Settings → Appearance and first run both render groups: a small heading ("Christmas" / *Navidad*) above its cards inside the same radio group, so arrow keys run through every card as today. The date is read when the picker renders: no timer.

### 5. The card and the switch

**The card** (`ChristmasOfferCard`, beside `ProOfferCard`, same shape: rounded, a hairline, no fill, a ✕):

- **Picture:** First Snow's tree on its green, in the scene's colours (a `tip-picture`-style drawing, not an icon).
- **Copy:** **Make it Christmas** · "First Snow dresses Terno in evergreen and red for the season." · **Try First Snow**. Spanish: **Ponle Navidad** · "Primera nevada viste Terno de verde abeto y rojo para estas fiestas." · **Probar Primera nevada**.
- **When it shows:** December (local time), the window in light mode (the palettes are light), the light palette isn't already a Christmas one, not dismissed or used this year, setup closed, not the demo.
- **While it shows,** the Pro box waits: one card in the stack at a time. The card is gone after Dec 31.
- **Dismissal:** stored per year in `localStorage["terno:christmas-offer"] = "2026"`. Other windows follow through the `storage` event, like the Pro box. ✕ hides it for the year. Focus goes back to the footer (`focusFooter()`, plan 432).

**Clicking "Try First Snow"** sets `lightTheme: "first-snow-light"`, plays the switch, then shows a snack: "First Snow is on" · **Undo**. Undo restores the previous light palette exactly, with no animation.

**The switch** (`apps/web/src/lib/celebrate/`) is three things, each idle once done:

1. The colours change through a **View Transition** (`document.startViewTransition`; Electron's Chromium has it). The palette is applied inside the callback, synchronously: `flushSync` for the scene's mount. The new view is revealed by an animated `clip-path` on `::view-transition-new(root)` (composite-only). With `data-theme-switching`'s no-transition rule in force, nothing else animates underneath.
2. The tree is put up part by part with WAAPI on the scene's `data-part` groups, in this order: hills, firs, cabin, trunk, the four tiers bottom-up, garland, baubles, lights, the star with a burst of rays.
3. Overlay effects (snow, a light string or confetti, per the variant the owner picks) draw on one canvas or SVG. That layer has its own `view-transition-name`, so it isn't clipped. It is removed when it ends.

**Colours:** read from the scene's CSS variables at run time. No literals.

**Prototype variants** (the owner picks one):

- **A · First snowfall:** snow starts over the old colours, and the new ones spread out from the card like frost. The tree goes up as the snow thins. About 4.5 s.
- **B · Lights on:** the window dims and a string of bulbs is hung across the top. Each bulb that lights turns its stretch of the window Christmas, left to right. Then the tree's own lights come on and the room comes back up. About 5 s.
- **C · The gift:** the button becomes a present that lands mid-window and wiggles. The lid pops, the colours burst out of it with paper confetti, and the bow flies to the top of the tree to become its star. About 4.5 s.

**Never in the way:**

- The overlays take no pointer events. Typing and the keyboard keep working.
- During the reveal (≤ 1.3 s) the view transition holds hit-testing at the document.
- A second click, a palette change or Undo mid-switch skips straight to the end state (`finish()` on every animation, `skipTransition()`).
- With motion off or reduced: the palette applies at once and the scene is simply there.

### 6. The motion exception (needs the owner's OK)

AGENTS.md caps motion at 100 ms. The switch runs for about 4–5 s.

- It is a one-off: the user asked for it with a click, and it plays once per click. It is never idle and never repeats.
- It is listed as a named exception, like setup's 240 ms and new mail's 300 ms. The durations live in one timeline module as named constants. `no-hardcoded.test.ts` allows that module by name and nothing else.
- It is scaled by nothing. Off is off: reduced motion and Settings → Motion off both skip it.

## Tests

- **Unit:**
  - `registry.test.ts`: the light count goes to 13 and the order matches core; the sidebar-token defaults match for every existing palette; the scene variables are emitted only in the two palettes' blocks.
  - `contrast.test.ts`: the new and moved pairs, all palettes.
  - `generate.test.ts`: the budget.
  - `themeGroups` in December and November, in light and dark.
  - Card eligibility: month, mode, already on, dismissed this year or last year, setup, demo.
  - Undo restores the previous palette.
  - The celebrate module with motion off applies without animating.
  - The sidebar token scan.
- **e2e** (`page.clock.setFixedTime` in December; `E2E_NOW` is October):
  - One `scenario()`: the card shows; Try switches `data-theme` to `first-snow-light` (motion off); the scene is there and holds no focusable element; the snack's Undo restores; ✕ keeps it gone after reload.
  - The Settings Christmas group heading and its order.
  - axe on the sidebar in both new palettes.
  - `themes.spec.ts` already walks every built-in palette.
- **Visual:**
  - The sidebar refactor: before/after pixel diff.
  - Both palettes in Atelier, Lumen and Graphite.
  - The scene at a short window height (hidden) and a tall one.
  - The switch recorded frame by frame (memory: `motion-verify-by-frames`).
- **UI rating** (plan 158): Inbox in Atelier with First Snow, from Claude and Codex, 9 or better.

## Performance and resources

- Nothing runs unless the switch is clicked. The card's date check happens at render.
- The switch is about 5 s of one canvas (≤ 200 particles) and WAAPI on about 40 SVG groups, all composite-only. After it: no rAF, no timers, no listeners.
- The scene is a static SVG of about 120 nodes, mounted only while its palette is active.
- The generated CSS grows by about 0.9 KB gzipped.

## Out of scope

- Dark variants: the round-2 dark tokens are kept in the exploration in case the owner wants them later.
- The other seven round-2 proposals.
- A seasonal palette that switches itself on or off by date: the user picks, and Undo or the picker takes it back.
- Scenes in custom themes.
- The phone app.

## Revisions after the Codex review

Codex (read-only, 2026-12-14) made 12 points against the code. Each one is taken as follows:

1. **The CSS budget.**
   - Codex measured 11,851 B gzipped today and 13,206 B with both palettes, before the scene variables.
   - The budget is set from the finished output and said in the test. Expect about 13.6 KB.
   - The checked-in CSS is regenerated, and `globals.css` maps `--color-sidebar-muted` and `--color-sidebar-count`.
2. **Tests other than the pairs.**
   - Both palettes break `contrast.test.ts`'s control-edge, AI and selection-ceiling assertions. Glass Bauble's AI chroma is also under 0.1.
   - The inputs are adjusted to meet the existing rules rather than carving out exceptions:
     - the control edges and AI colour come from `derive()`;
     - the selection is lightened to the 1.22 ceiling.
   - Any rule that still can't be met is named here before building, with the owner's OK.
   - `core/themes.test.ts` (11 light, 24 total) and the pair count are updated.
3. **Not every pixel can stay the same.**
   - Some existing palettes already miss pairs that nothing checks today: Terno's ring on its sidebar selection, and Apple's amber dot on its sidebar.
   - So the refactor only **renames** today's checked pairs to the sidebar tokens. Their defaults equal today's inks, so this is pixel-identical.
   - New pairs (category marks, the error ink, the Kbd) are enforced through a `sidebarGround` set. It applies to palettes whose sidebar is a different lightness from the page (the two new ones). Existing palettes aren't changed by this plan.
   - Rings are derived against the composited sidebar surfaces.
4. **First Snow's footer.**
   - The palette overrides `sidebar-primary-foreground`, which today is white on gold at 1.24:1.
   - A third token, `sidebar-destructive-ink` (default `destructive-ink`), carries the update pill's and the folder rows' errors on the sidebar. In First Snow it is a light coral.
   - Both are checked at rest and on hover.
5. **Other green-sidebar surfaces.** Settings' own sidebar (its heading, search, sign-in dot) and the first-run preview's sidebar join the refactor and its axe checks.
6. **The guard.**
   - The scan is scoped to sidebar-ground elements: the nav, the footer stack and the pills. It skips cards, inputs and popovers drawn on their own surfaces.
   - `Button` gets a `surface="sidebar"` variant that covers hover, press, focus and expanded states.
   - `Progress` gets the same treatment where it sits on the sidebar.
   - The timeline module stays under the colour scan. Named duration constants already pass.
7. **Space for the scene.**
   - The nav keeps `flex: 0 1 auto` with its own scrolling. The scene takes only the remainder (`flex: 1 1 0`), drawing nothing under 120 px.
   - e2e covers a tall window with a long category list and an expanded account: the scene leaves no nav row unreachable.
8. **Custom themes and boot.**
   - The scene renders from the resolved `Theme.scene`. A custom theme extending First Snow gets none.
   - The scene variables are emitted under `[data-theme=first-snow-light]:not([data-custom])`, and the custom path sets `data-custom`.
   - The card's picture is wrapped in its own `data-theme="first-snow-light"` scope, so its colours exist before the switch.
   - A cached reload through `theme.js` is tested for both the built-in and the custom case.
9. **View transitions.** The celebration owns its `::view-transition-*` rules, scoped by a `data-celebrating` attribute on the root. They don't touch `lib/morph.ts`'s own transitions. Tested cases:
   - no `startViewTransition`;
   - a skipped transition;
   - a cancel mid-way;
   - motion turned off mid-way (the switch finishes at once).
10. **Undo.**
    - The raw previous `lightTheme` is captured, whether `"design"`, a built-in or `custom:`.
    - The snack with Undo shows only after the save resolves.
    - Undo is dropped if the light palette or the style changes in the meantime. It uses the shared undo token.
    - Tested cases: a failed save and a concurrent change.
11. **Sync.**
    - The palette choice already syncs like any `lightTheme`. A device without these ids falls back to its style's colours, as for any unknown id. The phone keeps its own palettes.
    - The card's dismissal stays device-local.
    - The celebration plays only from the click on the device that made it, never when a synced change arrives.
12. **The card's lifecycle.**
    - "Used" and "dismissed" are separate e2e scenarios. The page clock is set to December before mount.
    - Order in the stack: the paused-AI prompt keeps its place. The Christmas card takes the Pro box's turn only.
    - After Try, focus moves to the footer (`focusFooter()`).
    - Eligibility is re-read when the window becomes visible. That is an existing event; no timer is added.
    - Every mention uses `themeName()`, so Spanish reads *Primera nevada* everywhere.

## The owner's answers (2026-12-14)

> yes give the sidebar its own colors so this theme look good.
>
> 2. doesn't matter that's fine because this is a unique animation, go with A

- §1's refactor (the sidebar's own inks) is approved.
- §6's motion exception is approved, for this one animation only.
- The switch is **A · First snowfall**: B and C are not built.
