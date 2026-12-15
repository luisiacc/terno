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

## What was built

On `t3/christmas-themes`, from `bf25d69cb`:

| Commit | What |
| --- | --- |
| `09c89a5cc` | this plan and the exploration kit |
| `e166f70aa`, `f70cb5481` | §1: the sidebar's own inks, their contrast pairs, sidebar surfaces on shared controls, and the scan |
| `9a692b029`, `198c0a0c4` | §2–§4: the two palettes, the scenes, `themeGroups` and the December heading |
| `2efd9522f` | First Snow's selection in Send's red |
| `0677f4dfd`, `4ad2fc222` | §5: the First snowfall and the card |
| `8378c932c`, `2ac7c14c4`, `2909bbc82`, `0382dfe3d` | Codex's code review |

Departures from the plan:

- **More sidebar tokens than §1 named.** Besides `sidebar-muted`, `sidebar-count` and `sidebar-destructive-ink` there are:
  - `sidebar-field`: a key or field on the sidebar, defaulting to `field`;
  - `sidebar-ghost`: a quiet button's hover, defaulting to `muted`;
  - `sidebar-unread`: the Ask row's waiting dot, defaulting to `unread`. It is gold in First Snow, where red on the green failed 3:1.

  Every built-in palette renders as before, which `registry.test.ts` holds. The new pairs that some existing palettes fail are `SIDEBAR_GROUND_PAIRS`, enforced only for the palettes with a scene.
- **The Pro box's "Get Pro" link** now uses `sidebar-primary-ink`. That is a visible change in 8 palettes, and it also fixes link contrast that was under AA (3.82–4.44:1) on four light sidebars.
- **First Snow's selection** is `#BE1B31`, Send's red, at the owner's request (2026-12-14: "a different red shade for the selected items, its almost not visible"). The old crimson stood 1.19:1 off the green. Plan 173's soft-selection ceiling now applies only to a light sidebar; a deep sidebar in a light palette is held as in dark mode (`contrast.test.ts`).
- **Palette values changed from Astra's round 2:**
  - Selections were stepped to plan 173's rules. This was before the owner's red above, and Glass Bauble still follows it.
  - The category colours were raised to hold 3:1 on both the page and the green.
  - AI and the control edges come from `derive()`.
  - First Snow gained overrides for `sidebar-primary-foreground`, `sidebar-destructive-ink`, `sidebar-ghost`, `sidebar-unread` and `sidebar-field`.
- **The card's Spanish** was a native-reading open point: "Primera nevada está puesta" and "Deshacer Primera nevada".

## What Codex's code review changed

Codex read `bf25d69cb..4ad2fc222` and made 12 points. Each was fixed with a test that fails without the fix, except 12.

1. **A palette chosen during the snow's lead was overwritten** (for example, synced from another device). Two guards now drop First Snow's change instead of painting over the newer choice:
   - Try checks that the light palette and the style are what they were at the click.
   - `firstSnowfall` drops its change when the window's palette moves before the change is made.

   Tests: `christmas-offer.test.ts` and `celebrate.test.ts`, "a palette painted during the lead".
2. **The new-category input inherited the sidebar's near-white ink on its white field.** It now sets `text-foreground` and `placeholder:text-placeholder`. The sidebar scan holds every line on its own surface (`bg-card` or `bg-background`) to set its own ink, so this can't recur. Test: `sidebar-inks.test.ts`.
3. **A delayed save could take z's Undo from a newer action.** Try remembers z's undo at the click. If another action registered one since (an archive during the snow), Try offers no Undo of its own and z stays with that action. Test: `christmas-offer.test.ts`.
4. **A second press replayed Try, and a click elsewhere left the switch running.**
   - Try is guarded while one is on its way or playing.
   - The switch listens for a press anywhere, in the capture phase, for the run alone. A press lands everything at once without taking the press, and the listener goes on every exit.

   Tests: `christmas-offer.test.ts` and `celebrate.test.ts`.
5. **Focus rings on the sidebar were the page's** (1.48:1 on First Snow's green). A `sidebar-ground` utility in `globals.css` scopes `--ring` to `sidebar-ring` on:
   - the app's sidebar;
   - Settings' own sidebar;
   - the setup preview's sidebar.

   That covers rows, the menu outline (`MENU_FOR`), Settings' tabs, `ring-ring` controls and the global outline. The connection pill's retry button also got the sidebar surface. Tests:
   - `sidebar-inks.test.ts`, which checks that each sidebar ground carries the utility;
   - the e2e "a sidebar row reached with Tab is ringed in the sidebar's ring", which fails without the utility.
6. **A failed Undo was used up.** Undo now throws when its save fails ("the palette wasn't saved", en and es). The shared token goes back to ready, so the same Undo is offered again with Retry. Test: `christmas-offer.test.ts`.
7. **The view transition's rules outlived the reveal.** They now hang on `data-celebrating-reveal`, which goes when the transition finishes, so a layout morph during the remaining snow is a plain one. A `ready` that rejects (no picture to reveal) ends the run at once. The deadline test now lets the run end on its own instead of ending it itself. Test: `celebrate.test.ts`.
8. **Eligibility kept a moment.** The date is now read each time eligibility is (`christmasOfferShownToday`). A return to the window only asks for that read again. Test: `christmas-offer.test.ts`, Dec 31 23:59 shown and Jan 1 00:01 not, with no reload.
9. **The update pill's error hovered on the selection,** where its ink isn't checked (3.64:1 in First Snow). The error state now hovers on `sidebar-hover`, which carries the checked pair. This is a small visible change for that state in every palette. Test: `sidebar-inks.test.ts`.
10. **`sidebar-field` was derived on its own,** so a custom palette lost its own field on the sidebar. It now defaults to `field`, and the two Christmas palettes set their own value. The generated CSS is unchanged. Test: `registry.test.ts`, which checks that a custom palette's field is its sidebar's.
11. **"Probar Primera nevada" overflowed the 200 px sidebar.** The action now wraps. Checked by screenshots in Spanish at 200 px in Graphite, Relief and Atelier.
12. **Skipped: custom palettes built on First Snow inherit its `--scene-*` variables.** Nothing draws with them there, because the scene renders only from the resolved theme's `scene`, which a custom theme never has. The variables have no visible effect, and excluding them would need a marker for custom themes through `theme.js` and the generator.

## Dev Stuff → Show Christmas Offer (the owner, 2026-12-15)

> i need a button on the dev stuff menu that shows the christmas notice on the sidebar so i can test it when i want it

- **The menu item:** Dev Stuff, a local build's menu only, gains **Show Christmas Offer** / *Mostrar oferta de Navidad* (`dev.showChristmasOffer`, whitelisted with the other Dev commands).
- **What it does:** it shows the card in any month, even after it was used or hidden this year. The card stays until it is used or hidden again.
- **When the light palette is already First Snow or Glass Bauble,** it goes back to the style's colours first, so Try has something to switch from.
- **The demo:** its own December card stays off, so a recording's sidebar is as recorded, like the Pro box (plan 347). Show Christmas Offer brings it up there too (the owner, 2026-12-15: "why can't i see it on the demo?").
- **What still holds:** every other rule. The window must be light (in dark a snack says the card is light-only), setup must be closed, and a Try still saving is left to finish.
- **Codex's review** made it leave an open dialog alone, since closing it could lose an edit, and stop it showing a card that Try couldn't use.

## The owner, 2026-12-15: in dark mode and in the demo too

> make it seeable even on dark mode

> also on demo i had the light mode, but i don't see it, it should show right away, as it should show right away on new updates becaue we are in december

- **Dark mode:** the card is offered in dark windows too. The palettes are light ones, so Try brings the light with it (`theme: "light"`), and Undo puts the mode back as it was set, whether dark or the system's. A mode changed in the meantime drops the Undo offer, like a palette or a style does.
- **The demo:** it gets the card in December like everywhere else. The Pro box's recorded-sidebar rule (plan 347) no longer applies to it.
- **Dev Stuff → Show Christmas Offer:** it now overrides only the month and the year.

## The owner, 2026-12-15: the card's words, and apart from Pro

> instead of 'try first now' say 'try chirstmas theme'

> yeah this christmass box should not be related to the pro box offerings, this is just a nicety

- **Try's label:** it is now **Try Christmas theme** / *Probar tema de Navidad*.
- **The Pro box:** it no longer waits while the card shows. Both may show, with the card above it.

## The owner, 2026-12-15: the scenes answer a hover

> make it so when i hover near the moon, it tilts to the left, and when hovering the tree the lights shake a and move a bit, it must be nice

> when hovering the tree, the start at the top has to shine as well a bit more

> also add effects to the graph of the tree in the other christmass palette

- **First Snow:**
  - A hover near the moon tips it 24° to the left with an overshoot. It rocks back more slowly when the pointer leaves. The hover target is the moon's glow, a little wider than the moon itself.
  - On the tree, each bauble swings once on its hook, from the top down. The lights stay as they are (the owner's correction below).
  - The star grows a touch, its glow opens out and warms, and the point lights its own halo while the pointer stays.
- **Glass Bauble:** a hover over the globe wakes its tree. The baubles swing and the star shines the same way. The globe's snow lifts, drifts and settles, each flake its own way, as if the globe had been shaken.
- **Where it lives:**
  - `sidebar-scene/hover.ts` holds `SCENE_HOVER` (every time), `wakeTree` (the WAAPI swing and swirl) and `hoverTimes` (the custom properties for the CSS).
  - `sidebar-scene/scene.css` holds the tilt and the shine as transitions.
  - The scene still takes no pointer, except over the moon and the tree or globe. Those sit in the room the nav leaves, never over a control.
- **Motion rules:**
  - **Owner's exception to the 100 ms cap:** this is the scene's own motion, like the snowfall's.
  - **Motion off or reduced:** nothing moves (tested in e2e).
  - **During the First snowfall:** nothing moves.
  - **Hover cut short:** a swing that has started plays to its end, so a light never snaps back.
  - **Repeated hovers:** a hover again while a piece is still moving doesn't restart it.
- **The star's grey ring:** an earlier cut showed a grey ring on the star partway through its shine. A drop shadow missing at rest eases in from black, so its rest state is now a gold shadow of size 0.
- **Tests:**
  - Unit (`hover.test.ts`): `wakeTree`'s gates, its order and its once-only rule.
  - e2e with motion on (`christmas-offer.spec`): the moon's tilt and return, the 13 baubles swinging and then at rest, and the star's scale.
  - e2e with motion off (`themes.spec`): a hover moves nothing.
  - Frames were checked at 2× and at playback rate 0.1, for both palettes.

### What Codex's review of the hover changed

1. **Saved Motion off at startup.** The page can wear a saved Motion off before the app has read its settings. `wakeTree` now also reads the root's `data-motion` and `motion-paused` markers, as setup-motion does (unit test).
2. **Motion turned off mid-swing.** The global CSS that stills everything else can't reach a script's animations. The started swings now listen to the appearance and cancel when motion goes off. The listener ends once they've finished (unit test).
3. **Light order.** The lights now swing top down. The drawings list them in that order (the snowfall sorts them itself). An e2e test checks the swing delays against each light's height.
4. **Star glow and the hover area.** The star's glow takes no pointer, so opening out doesn't widen the place a hover finds.
5. **Motion-off e2e, checked while hovering.** The test now reads the moon while the pointer is still on it.
6. **Motion-off e2e, the app's own setting.** The test uses the app's Motion off with the system not asking for reduced motion. Server-side settings reach an open page only on a reload. Without one the test had been running with motion on.
7. **Glass Bauble in e2e.** Its globe now has a real hover in e2e: 9 baubles swing top down, 15 flakes swirl, the star shines and everything settles.

### The owner, 2026-12-15: the baubles, not the lights

> sry i didn't mean the lights, i mean the adornments , the red circles, they can jiggle around a bit, not the lights

- **What swings now:** the baubles, in both scenes. Each one swings on a hook a little above it, out, back past rest, and settles, top down a moment apart (`SCENE_HOVER.jiggle`).
- **The lights:** they don't move.
- **The drawings:** the baubles in both drawings are now a list, ordered top down.
- **Tests:** e2e checks that 13 baubles (First Snow) and 9 (Glass Bauble) swing top down, and that no light moves.

## The owner, 2026-12-15: performance

> ok looks fine, lets make sure these animations are performant now

**How it was measured:** frames (rAF intervals and long animation frames) and Chromium trace work. The trace covered paint, Layerize, commit, raster and each process's busy time. Runs were at 1× and 2×, unthrottled and with the CPU throttled 4×.

**The hovers:** they hold the frame rate even at 4× throttle (p95 17–18 ms, no long frames).
- **Their remaining cost is Layerize,** about 1 ms a frame at 4×. That's page-wide compositing work that any repaint pays, because SVG pieces can't move on the GPU.
- **Two isolation attempts made no difference:** `contain: strict` on the scene, and its own layer (`will-change`). Neither was kept.

**The snowfall:** it carried the cost. At 2× and 4× throttle the commit took 774 ms and the GPU compositor was busy about 3 s over the run.
- **Canvas at 1×:** the snow is drawn on a canvas of one pixel to a CSS pixel on any screen (`FLAKE.scale`). This halved the commit time (774 → 327 ms) and took about 37% off the GPU compositor's time. The flakes are soft dots and look the same, because the shadow's blur is scaled to match. A unit test holds the canvas at the window's CSS size on a 2× screen.
- **Flake sprites:** each flake size is drawn once with its shade (`flakeSprites`), so a frame stamps images instead of blurring a shadow on every fill. Headless Chromium draws the GPU in software and showed no measurable difference from this one. Kept, because a per-fill blur is GPU work on a real screen.
- **What's left in the long frames:** the click (setting up the snow) and the palette change itself. The palette change is the whole window restyled, the same as any palette switch.

**The gate:** `perf.spec.ts`, "the Christmas animations keep frames smooth", runs over the 3,000-thread demo.
- **Snowfall:** frame p95 ≤ 20 ms. Its longest frame, the palette change at 51–67 ms, is reported, not gated.
- **Hovers:** First Snow's moon and tree, and Glass Bauble's globe. Each holds frame p95 ≤ 20 ms and no frame over 50 ms (17–18 and 19–21 ms measured). Nothing is left running after them.
- **Stability:** it passed 3 out of 3 repeats.

**What Codex's review of the performance work changed:**
1. **The gate measured synthetic frames.** `page.clock.setFixedTime` installs Playwright's clock, which drives rAF from its own timers. That's why every frame read exactly 16 or 17 ms. The gate now moves only the date to December (an init script) and reads real frames.
   - This affects the earlier measurements above: their frame numbers were synthetic too. Their trace work (commit, raster, the GPU compositor's time) was real, so the comparisons hold.
   - With real frames, the snowfall's p95 is 16.7–16.8 ms and its longest frame 33–50 ms. Each hover's p95 is 16.7–16.8 ms and its longest 16.8 ms. There were no long animation frames, and 3 out of 3 repeats passed.
2. **The shared frame recorder** (`startFrames`) gives each run its own state and cancels its frame loop when stopped. A stopped recorder no longer records into the next one; this helps every gate that uses it.
3. **Mailbox load:** the gate waits for the mailbox's first rows after each reload, so startup work isn't measured.
4. **Flake opacity:** it's capped at 1. The three largest sizes went over 1, which canvas ignores, so those flakes kept the previous flake's opacity. This bug predated the change.
5. **Hovers through their end:** each hover is measured until it is back at rest, the star's return included.
6. **Each hover seen to start:** the gate checks the moon's tilt, the tree's 13 baubles and the globe's 15 flakes are moving.
7. **Separate gates:** the moon and the tree each have their own.

## The owner, 2026-12-15: none in setup

> when people sign up for the app for the first time, do not show the christmass themes on that onboarding screen at all, so they get the animation

- **Setup's list:** the look step's palettes leave the Christmas ones out, in any month. There's no heading or group, and the palettes aren't at the end of the list either. The list is `everydayThemes(mode)` in the registry. Settings still groups them at the top in December and lists them the rest of the year.
- **Why any month (my call):** the palettes are a December offer. A new user meets them through the sidebar's card and its First snowfall, which shows once setup is done.
- **Tests:**
  - Unit (registry): setup's list has neither palette and keeps every other.
  - e2e (`first-run.spec`), in December: no Christmas card or heading in setup's palettes, and no card during setup. Once setup is done, the card shows.
- **Codex's review:**
  - **A Christmas palette already chosen:** if one was picked in Settings while setup was waiting, setup keeps it in the list, last and checked. The list still shows what's set (e2e).
  - **Outside December:** the setup test now covers November too.
  - **Left open:** if the account finishes connecting while Settings has setup closed, setup's `open` can stay set until a reload. That keeps both this card and Pro's box hidden. The bug predates this change and is rare.
